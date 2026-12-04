import { isolateHistory, redo, undo } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { KeymapShortcutDef } from "../editor/keymaps";
import { t } from "../i18n";
import { shortcutLabel } from "../platform";
import {
  classifyDropGap,
  computeSectionMove,
  type DropGapStatus,
  findSiblingMoveGap,
  getSectionEndHeadingIndex,
} from "./outline-reorder";

export {
  classifyDropGap,
  computeSectionMove,
  type DropGapStatus,
  findSiblingMoveGap,
  getFrontMatterEnd,
  getSectionEndHeadingIndex,
  getSectionRange,
  type SectionMovePlan,
  type SectionRange,
} from "./outline-reorder";

export const OUTLINE_DEBOUNCE_MS = 150;

const OUTLINE_DRAG_TYPE = "application/x-kalamos-outline-heading";

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface OutlineHeading {
  level: HeadingLevel;
  text: string;
  from: number;
  to: number;
  isSetext?: boolean;
}

/**
 * Keyboard shortcuts active while an outline heading item has focus (#181).
 * Exported for the keyboard shortcuts cheatsheet (`src/shortcuts/shortcuts-data.ts`).
 */
export const OUTLINE_EXTRA_SHORTCUTS: readonly KeymapShortcutDef[] = [
  {
    id: "outline.moveSectionUp",
    key: "Alt-ArrowUp",
    labelKey: "shortcuts.item.outlineMoveUp",
    category: "view",
  },
  {
    id: "outline.moveSectionDown",
    key: "Alt-ArrowDown",
    labelKey: "shortcuts.item.outlineMoveDown",
    category: "view",
  },
];

const HEADING_LEVEL_BY_NODE_NAME: Record<string, HeadingLevel> = {
  ATXHeading1: 1,
  ATXHeading2: 2,
  ATXHeading3: 3,
  ATXHeading4: 4,
  ATXHeading5: 5,
  ATXHeading6: 6,
  SetextHeading1: 1,
  SetextHeading2: 2,
};

/**
 * Extracts ATX (#..######) and Setext (=== / ---) headings from the CodeMirror
 * Lezer Markdown syntax tree without regex scanning the document string.
 * `#` inside fenced/indented code blocks are not heading nodes in the tree and are ignored.
 */
export function extractOutlineHeadings(state: EditorState): OutlineHeading[] {
  const tree =
    ensureSyntaxTree(state, state.doc.length, 5000) ?? syntaxTree(state);
  const headings: OutlineHeading[] = [];

  tree.iterate({
    enter: (nodeRef) => {
      const { name, from, to } = nodeRef;
      if (
        name === "FencedCode" ||
        name === "CodeBlock" ||
        name === "HTMLBlock" ||
        name === "CommentBlock" ||
        name === "FrontMatter"
      ) {
        return false;
      }

      const level = HEADING_LEVEL_BY_NODE_NAME[name];
      if (level === undefined) {
        return;
      }

      const syntaxNode = nodeRef.node;
      const marks = syntaxNode.getChildren("HeaderMark");
      const isAtx = name.startsWith("ATXHeading");
      let text = "";

      if (isAtx) {
        const textFrom = marks.length > 0 ? marks[0].to : from;
        const textTo = marks.length > 1 ? marks[marks.length - 1].from : to;
        text = state.sliceDoc(textFrom, Math.max(textFrom, textTo)).trim();
      } else {
        // SetextHeading1 / SetextHeading2: text precedes the underline HeaderMark
        const textTo = marks.length > 0 ? marks[0].from : to;
        text = state
          .sliceDoc(from, Math.max(from, textTo))
          .replace(/\r?\n/g, " ")
          .trim();
      }

      headings.push({
        level,
        text,
        from,
        to,
        isSetext: !isAtx,
      });

      return false;
    },
  });

  return headings;
}

export function findActiveHeadingIndex(
  headings: readonly OutlineHeading[],
  cursorPos: number,
): number {
  let activeIdx = -1;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].from <= cursorPos) {
      activeIdx = i;
    } else {
      break;
    }
  }
  return activeIdx;
}

export interface CreateOutlineOptions {
  container: HTMLElement;
  view?: EditorView | null;
}

export interface OutlineView {
  attachView: (view: EditorView) => void;
  render: () => void;
  refreshNow: () => OutlineHeading[];
  updateActiveHighlight: () => void;
  getHeadings: () => OutlineHeading[];
  getActiveIndex: () => number;
  setActiveMount: (mounted: boolean) => void;
  moveSection: (sourceIndex: number, targetGap: number) => boolean;
  destroy: () => void;
}

interface OutlineDragState {
  sourceIndex: number;
  endHeadingIndex: number;
  targetGap: number | null;
  status: DropGapStatus;
}

function createDragHandleIcon(): HTMLSpanElement {
  const handle = document.createElement("span");
  handle.className = "k-outline-drag-handle";
  handle.setAttribute("aria-hidden", "true");
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("class", "k-icon");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "M2 4h8M2 8h8");
  svg.appendChild(path);
  handle.appendChild(svg);
  return handle;
}

export function createOutline(options: CreateOutlineOptions): OutlineView {
  const { container } = options;
  let editorView: EditorView | null = options.view ?? null;
  let headings: OutlineHeading[] = [];
  let activeIndex = -1;
  let itemElements: HTMLElement[] = [];
  let listEl: HTMLElement | null = null;
  let indicatorEl: HTMLElement | null = null;
  let dragState: OutlineDragState | null = null;
  let pendingRefreshAfterDrag = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let isMounted = false;
  let isDestroyed = false;

  const liveRegionEl = document.createElement("div");
  liveRegionEl.className = "k-sr-only";
  liveRegionEl.setAttribute("role", "status");
  liveRegionEl.setAttribute("aria-live", "polite");
  liveRegionEl.dataset.testid = "outline-live-region";

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function announce(message: string): void {
    liveRegionEl.textContent = "";
    liveRegionEl.textContent = message;
  }

  function hideIndicator(): void {
    if (!indicatorEl) return;
    indicatorEl.dataset.visible = "false";
    delete indicatorEl.dataset.dropGap;
  }

  function showIndicatorAt(gap: number): void {
    if (!indicatorEl || itemElements.length === 0) return;
    let top: number;
    if (gap < itemElements.length) {
      top = itemElements[gap].offsetTop - 1;
    } else {
      const last = itemElements[itemElements.length - 1];
      top = last.offsetTop + last.offsetHeight - 1;
    }
    indicatorEl.style.top = `${top}px`;
    indicatorEl.dataset.dropGap = String(gap);
    indicatorEl.dataset.visible = "true";
  }

  function clearDragVisuals(): void {
    for (const el of itemElements) {
      delete el.dataset.dragging;
      delete el.dataset.draggingDescendant;
    }
    if (listEl) {
      delete listEl.dataset.dragging;
      delete listEl.dataset.dropInvalid;
    }
    hideIndicator();
  }

  function endDrag(): void {
    if (!dragState) return;
    dragState = null;
    clearDragVisuals();
    if (pendingRefreshAfterDrag) {
      pendingRefreshAfterDrag = false;
      if (!isDestroyed && isMounted) {
        refreshNow();
      }
    }
  }

  function computeDropGap(event: DragEvent, sourceIndex: number): number {
    let hasLayout = false;
    for (let i = 0; i < itemElements.length; i++) {
      const rect = itemElements[i].getBoundingClientRect();
      if (rect.height > 0) {
        hasLayout = true;
        const mid = rect.top + rect.height / 2;
        if (event.clientY < mid - 0.5) {
          return i;
        }
        if (event.clientY <= mid + 0.5) {
          return sourceIndex > i ? i : i + 1;
        }
      }
    }
    if (hasLayout) {
      return itemElements.length;
    }
    // Fallback for layoutless test environments (jsdom) where rects are 0x0.
    const targetItem = (event.target as Element | null)?.closest<HTMLElement>(
      ".k-outline-item",
    );
    if (targetItem && targetItem.dataset.index !== undefined) {
      const idx = Number(targetItem.dataset.index);
      if (!Number.isNaN(idx)) {
        return idx;
      }
    }
    return itemElements.length;
  }

  function jumpToHeading(pos: number): void {
    if (!editorView) return;
    const clamped = Math.max(0, Math.min(pos, editorView.state.doc.length));
    editorView.dispatch({
      selection: { anchor: clamped, head: clamped },
      effects: EditorView.scrollIntoView(clamped, { y: "start", yMargin: 24 }),
    });
    editorView.focus();
    updateActiveHighlight();
  }

  function moveSectionInternal(
    sourceIndex: number,
    targetGap: number,
    moveOptions: { focusEditor?: boolean; focusOutlineAfter?: boolean } = {},
  ): boolean {
    if (!editorView) return false;
    const freshHeadings = extractOutlineHeadings(editorView.state);
    const movedTitle = freshHeadings[sourceIndex]?.text ?? "";
    const plan = computeSectionMove(
      editorView.state,
      freshHeadings,
      sourceIndex,
      targetGap,
    );
    if (!plan) return false;

    editorView.dispatch({
      changes: plan.changes,
      selection: { anchor: plan.newHeadingPos, head: plan.newHeadingPos },
      effects: EditorView.scrollIntoView(plan.newHeadingPos, {
        y: "start",
        yMargin: 24,
      }),
      annotations: isolateHistory.of("full"),
      userEvent: "move.outline",
    });

    refreshNow();
    announce(t("sidebar.outline.moved", { title: movedTitle }));

    if (moveOptions.focusOutlineAfter) {
      const movedItem = itemElements[plan.newHeadingIndex];
      movedItem?.focus();
      movedItem?.scrollIntoView?.({ block: "nearest" });
    } else if (moveOptions.focusEditor) {
      editorView.focus();
    }
    return true;
  }

  function moveSection(sourceIndex: number, targetGap: number): boolean {
    return moveSectionInternal(sourceIndex, targetGap, { focusEditor: true });
  }

  function handleItemKeyDown(event: KeyboardEvent, index: number): void {
    const h = headings[index];
    if (!h) return;

    const noMods =
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      event.preventDefault();
      event.stopPropagation();
      const direction = event.key === "ArrowUp" ? "up" : "down";
      const targetGap = findSiblingMoveGap(headings, index, direction);
      if (targetGap !== null) {
        moveSectionInternal(index, targetGap, { focusOutlineAfter: true });
      }
      return;
    }

    if (noMods) {
      if (event.key === "ArrowUp") {
        event.preventDefault();
        itemElements[Math.max(0, index - 1)]?.focus();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        itemElements[Math.min(itemElements.length - 1, index + 1)]?.focus();
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        itemElements[0]?.focus();
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        itemElements[itemElements.length - 1]?.focus();
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        jumpToHeading(h.from);
        return;
      }
    }

    // Allow Cmd+Z / Ctrl+Z (and Redo) directly while focus remains on an outline item.
    const singleMod =
      (event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey);
    const keyLower = event.key.toLowerCase();
    if (singleMod && !event.altKey && keyLower === "z" && editorView) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        redo(editorView);
      } else {
        undo(editorView);
      }
      refreshNow();
      const focusIdx =
        activeIndex >= 0
          ? activeIndex
          : Math.min(index, itemElements.length - 1);
      itemElements[focusIdx]?.focus();
      return;
    }
    if (
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      keyLower === "y" &&
      editorView
    ) {
      event.preventDefault();
      event.stopPropagation();
      redo(editorView);
      refreshNow();
      const focusIdx =
        activeIndex >= 0
          ? activeIndex
          : Math.min(index, itemElements.length - 1);
      itemElements[focusIdx]?.focus();
    }
  }

  function render(): void {
    if (!isMounted) return;
    if (dragState) {
      pendingRefreshAfterDrag = true;
      return;
    }
    container.innerHTML = "";
    itemElements = [];
    listEl = null;
    indicatorEl = null;

    if (headings.length === 0) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "k-sidebar-empty";
      emptyEl.textContent = t("sidebar.outline.empty");
      container.append(emptyEl, liveRegionEl);
      return;
    }

    const list = document.createElement("div");
    list.className = "k-outline-list";
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", t("sidebar.outline.listLabel"));
    listEl = list;

    const indicator = document.createElement("div");
    indicator.className = "k-outline-drop-indicator";
    indicator.dataset.testid = "outline-drop-indicator";
    indicator.dataset.visible = "false";
    indicator.setAttribute("aria-hidden", "true");
    indicatorEl = indicator;

    const itemHint = t("sidebar.outline.itemHint", {
      up: shortcutLabel("⌥↑"),
      down: shortcutLabel("⌥↓"),
    });

    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      const itemEl = document.createElement("div");
      itemEl.className = "k-outline-item";
      itemEl.dataset.testid = "outline-item";
      itemEl.dataset.index = String(i);
      itemEl.dataset.pos = String(h.from);
      itemEl.dataset.level = String(h.level);
      itemEl.dataset.active = i === activeIndex ? "true" : "false";
      itemEl.setAttribute("role", "listitem");
      itemEl.tabIndex = 0;
      itemEl.draggable = true;
      itemEl.title = itemHint;
      itemEl.style.paddingLeft = `${12 + (h.level - 1) * 14}px`;

      const labelEl = document.createElement("span");
      labelEl.className = "k-outline-label";
      labelEl.textContent = h.text;
      itemEl.append(labelEl, createDragHandleIcon());

      itemEl.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToHeading(h.from);
      });

      itemEl.addEventListener("keydown", (e) => {
        handleItemKeyDown(e, i);
      });

      itemEl.addEventListener("dragstart", (e) => {
        clearDebounce();
        const endHeadingIndex = getSectionEndHeadingIndex(headings, i);
        dragState = {
          sourceIndex: i,
          endHeadingIndex,
          targetGap: null,
          status: "noop",
        };
        list.dataset.dragging = "true";
        itemEl.dataset.dragging = "true";
        for (let j = i + 1; j < endHeadingIndex; j++) {
          itemElements[j].dataset.draggingDescendant = "true";
        }
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(OUTLINE_DRAG_TYPE, String(i));
          e.dataTransfer.setData("text/plain", h.text);
        }
      });

      itemEl.addEventListener("dragend", () => {
        endDrag();
      });

      list.appendChild(itemEl);
      itemElements.push(itemEl);
    }

    list.addEventListener("dragover", (e) => {
      if (!dragState) return;
      const gap = computeDropGap(e, dragState.sourceIndex);
      const status = classifyDropGap(headings, dragState.sourceIndex, gap);

      if (status === "valid") {
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "move";
        }
        if (dragState.targetGap !== gap || dragState.status !== "valid") {
          showIndicatorAt(gap);
          list.dataset.dropInvalid = "false";
        }
      } else {
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "none";
        }
        if (dragState.status !== status || dragState.targetGap !== gap) {
          hideIndicator();
          list.dataset.dropInvalid = status === "invalid" ? "true" : "false";
        }
      }

      dragState.targetGap = gap;
      dragState.status = status;
    });

    list.addEventListener("dragleave", (e) => {
      if (!dragState) return;
      const related = e.relatedTarget as Node | null;
      if (related && list.contains(related)) return;
      hideIndicator();
      dragState.targetGap = null;
      dragState.status = "noop";
      list.dataset.dropInvalid = "false";
    });

    list.addEventListener("drop", (e) => {
      if (!dragState) return;
      e.preventDefault();
      e.stopPropagation();
      const sourceIndex = dragState.sourceIndex;
      const gap =
        dragState.targetGap !== null
          ? dragState.targetGap
          : computeDropGap(e, sourceIndex);
      const isValid = classifyDropGap(headings, sourceIndex, gap) === "valid";
      endDrag();
      if (isValid) {
        moveSectionInternal(sourceIndex, gap, { focusEditor: true });
      }
    });

    list.appendChild(indicator);
    container.append(list, liveRegionEl);
  }

  function updateActiveHighlight(): void {
    if (!editorView) return;
    const cursorPos = editorView.state.selection.main.head;
    const nextIdx = findActiveHeadingIndex(headings, cursorPos);
    if (nextIdx === activeIndex && itemElements.length === headings.length) {
      return;
    }
    activeIndex = nextIdx;
    if (!isMounted) return;
    for (let i = 0; i < itemElements.length; i++) {
      itemElements[i].dataset.active = i === activeIndex ? "true" : "false";
    }
  }

  function refreshNow(): OutlineHeading[] {
    clearDebounce();
    if (dragState) {
      pendingRefreshAfterDrag = true;
      return headings;
    }
    if (!editorView) {
      headings = [];
      activeIndex = -1;
      render();
      return headings;
    }
    headings = extractOutlineHeadings(editorView.state);
    activeIndex = findActiveHeadingIndex(
      headings,
      editorView.state.selection.main.head,
    );
    render();
    return headings;
  }

  function scheduleDebouncedRefresh(): void {
    if (dragState) {
      pendingRefreshAfterDrag = true;
      return;
    }
    clearDebounce();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!isDestroyed) {
        refreshNow();
      }
    }, OUTLINE_DEBOUNCE_MS);
  }

  function attachView(view: EditorView): void {
    editorView = view;
    refreshNow();

    const listener = EditorView.updateListener.of((update) => {
      if (isDestroyed || editorView !== update.view) return;
      if (update.docChanged) {
        scheduleDebouncedRefresh();
      } else if (update.selectionSet) {
        updateActiveHighlight();
      }
    });

    view.dispatch({
      effects: StateEffect.appendConfig.of(listener),
    });
  }

  function setActiveMount(mounted: boolean): void {
    isMounted = mounted;
    if (mounted) {
      refreshNow();
    } else {
      endDrag();
      itemElements = [];
      listEl = null;
      indicatorEl = null;
    }
  }

  function destroy(): void {
    isDestroyed = true;
    clearDebounce();
    endDrag();
    itemElements = [];
    listEl = null;
    indicatorEl = null;
  }

  if (editorView) {
    attachView(editorView);
  }

  return {
    attachView,
    render,
    refreshNow,
    updateActiveHighlight,
    getHeadings: () => [...headings],
    getActiveIndex: () => activeIndex,
    setActiveMount,
    moveSection,
    destroy,
  };
}
