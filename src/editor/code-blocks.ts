import "./code-blocks.css";

import {
  ensureSyntaxTree,
  HighlightStyle,
  LanguageDescription,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateEffect,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { t } from "../i18n";
import {
  contentLineCount,
  copyCodeBlock,
  findCodeBlock,
  toggleHighlightSpec,
} from "./code-block-ops";
import {
  findDiffMarker,
  isDiffLanguage,
  lineDiffKind,
  parseInfo,
  rangesContain,
} from "./code-info";
import type { SnippetStatus } from "./code-snippet";
import {
  snippetRefreshEffect,
  snippetStateOf,
  snippetStatusText,
} from "./code-snippet-status";
import { isSelectionTouchingRange } from "./live-preview";

export const codeLineNumbersFacet = Facet.define<boolean, boolean>({
  combine: (values) => values[0] ?? false,
});

/**
 * Low-saturation HighlightStyle for Papyros (light) derived exclusively
 * from Kalamos theme CSS variables.
 */
export const papyrosHighlightStyle = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
    ],
    color: "var(--k-syntax-keyword)",
    fontWeight: "600",
    class: "k-tok-keyword",
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp],
    color: "var(--k-syntax-string)",
    class: "k-tok-string",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: "var(--k-syntax-comment)",
    fontStyle: "italic",
    class: "k-tok-comment",
  },
  {
    tag: [
      tags.number,
      tags.integer,
      tags.float,
      tags.bool,
      tags.atom,
      tags.null,
    ],
    color: "var(--k-syntax-number)",
    class: "k-tok-number",
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.macroName,
    ],
    color: "var(--k-syntax-function)",
    class: "k-tok-function",
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.tagName],
    color: "var(--k-syntax-type)",
    class: "k-tok-type",
  },
  {
    tag: [tags.operator, tags.punctuation],
    color: "var(--k-syntax-operator)",
    class: "k-tok-operator",
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: "var(--k-syntax-property)",
    class: "k-tok-property",
  },
]);

/**
 * Low-saturation HighlightStyle for Melan (dark) derived exclusively
 * from Kalamos theme CSS variables.
 */
export const melanHighlightStyle = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
    ],
    color: "var(--k-syntax-keyword)",
    fontWeight: "600",
    class: "k-tok-keyword",
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp],
    color: "var(--k-syntax-string)",
    class: "k-tok-string",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: "var(--k-syntax-comment)",
    fontStyle: "italic",
    class: "k-tok-comment",
  },
  {
    tag: [
      tags.number,
      tags.integer,
      tags.float,
      tags.bool,
      tags.atom,
      tags.null,
    ],
    color: "var(--k-syntax-number)",
    class: "k-tok-number",
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.macroName,
    ],
    color: "var(--k-syntax-function)",
    class: "k-tok-function",
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.tagName],
    color: "var(--k-syntax-type)",
    class: "k-tok-type",
  },
  {
    tag: [tags.operator, tags.punctuation],
    color: "var(--k-syntax-operator)",
    class: "k-tok-operator",
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: "var(--k-syntax-property)",
    class: "k-tok-property",
  },
]);

export function resolveCodeLanguage(
  infoString: string,
): LanguageDescription | null {
  const token = parseInfo(infoString).lang;
  if (!token) return null;
  return LanguageDescription.matchLanguageName(languages, token, true);
}

export class CodeLangBadgeWidget extends WidgetType {
  constructor(
    readonly rawInfo: string,
    readonly displayLang: string,
  ) {
    super();
  }

  eq(other: CodeLangBadgeWidget): boolean {
    return (
      this.rawInfo === other.rawInfo && this.displayLang === other.displayLang
    );
  }

  toDOM(): HTMLElement {
    const badge = document.createElement("span");
    badge.className = "k-code-lang-badge";
    badge.dataset.testid = "code-lang-badge";
    badge.dataset.lang = this.rawInfo;
    badge.textContent = this.displayLang;
    badge.setAttribute("aria-hidden", "true");
    return badge;
  }
}

/** #224: the file name bar above a code block (`title="main.go"`). */
export class CodeTitleWidget extends WidgetType {
  constructor(readonly title: string) {
    super();
  }

  eq(other: CodeTitleWidget): boolean {
    return this.title === other.title;
  }

  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "k-code-title";
    el.dataset.testid = "code-title";
    el.textContent = this.title;
    return el;
  }
}

/** #225: "原始檔已變更" and friends, shown in the file name bar when a snippet's source moved on. */
export class CodeSnippetHintWidget extends WidgetType {
  constructor(
    readonly status: SnippetStatus,
    readonly text: string,
  ) {
    super();
  }

  eq(other: CodeSnippetHintWidget): boolean {
    return this.status === other.status && this.text === other.text;
  }

  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "k-code-snippet-hint";
    el.dataset.testid = "snippet-hint";
    el.dataset.snippetStatus = this.status;
    el.setAttribute("role", "status");
    el.textContent = this.text;
    return el;
  }
}

const COPY_ICON_PATHS = [
  "M5 5V3.5A1.5 1.5 0 0 1 6.5 2H12.5A1.5 1.5 0 0 1 14 3.5V9.5A1.5 1.5 0 0 1 12.5 11H11",
  "M3.5 5H9.5A1.5 1.5 0 0 1 11 6.5V12.5A1.5 1.5 0 0 1 9.5 14H3.5A1.5 1.5 0 0 1 2 12.5V6.5A1.5 1.5 0 0 1 3.5 5Z",
];

/** #224: the copy button, shown while the pointer is over the block. */
export class CodeCopyWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "k-code-copy";
    btn.dataset.testid = "code-copy";
    btn.tabIndex = -1;
    btn.title = t("editor.codeBlock.copy");
    btn.setAttribute("aria-label", t("editor.codeBlock.copy"));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    for (const d of COPY_ICON_PATHS) {
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("d", d);
      svg.append(path);
    }
    btn.append(svg);
    // Keep the caret where it is; copying must not move into the block.
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      let pos: number;
      try {
        pos = view.posAtDOM(btn);
      } catch {
        return;
      }
      void copyCodeBlock(view, pos);
    });
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export interface FencedCodeBlockInfo {
  from: number;
  to: number;
  startLineNumber: number;
  endLineNumber: number;
  hasClosingFence: boolean;
  infoString: string;
  languageName: string | null;
  active: boolean;
  /** Columns the opening fence is indented by (list items). */
  indent: number;
}

export function collectFencedCodeBlocks(
  state: EditorState,
  ranges?: readonly { from: number; to: number }[],
): FencedCodeBlockInfo[] {
  const tree =
    ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  const targetRanges = ranges ?? [{ from: 0, to: state.doc.length }];
  const blocks: FencedCodeBlockInfo[] = [];
  const seen = new Set<string>();

  for (const r of targetRanges) {
    if (r.from >= r.to) continue;
    tree.iterate({
      from: r.from,
      to: r.to,
      enter: (nodeRef) => {
        if (nodeRef.name !== "FencedCode") return;
        const key = `${nodeRef.from}:${nodeRef.to}`;
        if (seen.has(key)) return false;
        seen.add(key);

        const syntaxNode = nodeRef.node;
        const codeMarks = syntaxNode.getChildren("CodeMark");
        const codeInfoNode = syntaxNode.getChild("CodeInfo");
        const infoString = codeInfoNode
          ? state.sliceDoc(codeInfoNode.from, codeInfoNode.to).trim()
          : "";
        const matched = resolveCodeLanguage(infoString);

        const startLine = state.doc.lineAt(nodeRef.from);
        const endLine = state.doc.lineAt(nodeRef.to);
        const hasClosingFence =
          codeMarks.length >= 2 &&
          state.doc.lineAt(codeMarks[codeMarks.length - 1].from).number ===
            endLine.number &&
          endLine.number > startLine.number;

        const active = isSelectionTouchingRange(
          state.selection,
          startLine.from,
          endLine.to,
        );

        blocks.push({
          from: nodeRef.from,
          to: nodeRef.to,
          startLineNumber: startLine.number,
          endLineNumber: endLine.number,
          hasClosingFence,
          infoString,
          languageName: matched?.name ?? null,
          active,
          indent: codeMarks[0] ? codeMarks[0].from - startLine.from : 0,
        });
        return false;
      },
    });
  }

  return blocks;
}

export async function ensureCodeBlockLanguagesLoaded(
  state: EditorState,
  view?: EditorView,
): Promise<LanguageDescription[]> {
  const blocks = collectFencedCodeBlocks(state);
  const loaded: LanguageDescription[] = [];
  let newlyLoaded = false;

  for (const b of blocks) {
    if (!b.infoString) continue;
    const desc = resolveCodeLanguage(b.infoString);
    if (!desc) continue;
    if (!desc.support) {
      await desc.load();
      newlyLoaded = true;
    }
    loaded.push(desc);
  }

  if (newlyLoaded && view) {
    // Reparse with newly loaded language support
    ensureSyntaxTree(view.state, view.state.doc.length, 200);
    view.dispatch({});
  }

  return loaded;
}

/** #225: the hint for a snippet whose source no longer matches (nothing when it matches or is not known yet). */
function snippetHint(
  state: EditorState,
  block: FencedCodeBlockInfo,
): CodeSnippetHintWidget | null {
  if (!/\bfile\s*=/.test(block.infoString)) return null;
  const full = findCodeBlock(state, block.from);
  if (!full) return null;
  const snippet = snippetStateOf(state, full);
  if (!snippet || snippet.status === "ok") return null;
  return new CodeSnippetHintWidget(
    snippet.status,
    snippetStatusText(snippet.status),
  );
}

export function buildCodeBlockDecorations(
  view: EditorView,
  hovered = -1,
): DecorationSet {
  const { state } = view;
  const visibleRanges =
    view.visibleRanges.length > 0
      ? view.visibleRanges
      : [{ from: 0, to: state.doc.length }];
  const blocks = collectFencedCodeBlocks(state, visibleRanges);
  const preferLineNumbers = state.facet(codeLineNumbersFacet);
  const decorations: Array<Range<Decoration>> = [];

  for (const block of blocks) {
    const openLine = state.doc.line(block.startLineNumber);
    const closeLine = state.doc.line(block.endLineNumber);
    const info = parseInfo(block.infoString);
    const diffLang = isDiffLanguage(info.lang);
    const hint = block.active ? null : snippetHint(state, block);
    // The block being edited always shows its numbers, so lines can be
    // highlighted (or un-highlighted) by clicking them.
    const showLineNumbers = preferLineNumbers || block.active;

    // 1. Opening fence line
    const openLineClasses = [
      "k-codeblock-line",
      "k-codeblock-fence",
      "k-codeblock-fence-open",
      block.active ? "k-codeblock-fence-active" : "k-codeblock-fence-hidden",
    ];
    if (!block.active && (info.title !== null || hint !== null)) {
      openLineClasses.push("k-codeblock-has-title");
    }
    if (!block.active && hovered === block.from) {
      openLineClasses.push("k-codeblock-hover");
    }
    if (
      !block.hasClosingFence &&
      block.startLineNumber === block.endLineNumber
    ) {
      openLineClasses.push("k-codeblock-fence-close");
    }

    decorations.push(
      Decoration.line({ class: openLineClasses.join(" ") }).range(
        openLine.from,
      ),
    );

    if (block.active) {
      if (openLine.to > openLine.from) {
        decorations.push(
          Decoration.mark({ class: "k-mark k-code-fence-mark" }).range(
            openLine.from,
            openLine.to,
          ),
        );
      }
    } else {
      if (openLine.to > openLine.from) {
        decorations.push(
          Decoration.mark({ class: "k-mark-hidden k-code-fence-hidden" }).range(
            openLine.from,
            openLine.to,
          ),
        );
      }
      if (info.lang) {
        decorations.push(
          Decoration.widget({
            widget: new CodeLangBadgeWidget(info.lang, info.lang),
            side: 1,
          }).range(openLine.to),
        );
      }
      if (info.title !== null) {
        decorations.push(
          Decoration.widget({
            widget: new CodeTitleWidget(info.title),
            side: 1,
          }).range(openLine.to),
        );
      }
      if (hint) {
        decorations.push(
          Decoration.widget({ widget: hint, side: 1 }).range(openLine.to),
        );
      }
      decorations.push(
        Decoration.widget({ widget: new CodeCopyWidget(), side: 2 }).range(
          openLine.to,
        ),
      );
    }

    // 2. Content lines inside the fenced block
    const firstContentLine = block.startLineNumber + 1;
    const lastContentLine = block.hasClosingFence
      ? block.endLineNumber - 1
      : block.endLineNumber;

    let lineCounter = 1;
    for (let lineNo = firstContentLine; lineNo <= lastContentLine; lineNo++) {
      const line = state.doc.line(lineNo);
      const isLastWithoutClosing =
        !block.hasClosingFence && lineNo === block.endLineNumber;
      const lineClasses = ["k-codeblock-line", "k-codeblock-content-line"];
      if (isLastWithoutClosing) {
        lineClasses.push("k-codeblock-fence-close");
      }
      if (rangesContain(info.highlight, lineCounter)) {
        lineClasses.push("k-codeblock-hl");
      }
      const diff = lineDiffKind(line.text, info.lang, block.indent);
      if (diff) lineClasses.push(`k-codeblock-diff-${diff}`);
      if (!diffLang) {
        const marker = findDiffMarker(line.text);
        const touched = isSelectionTouchingRange(
          state.selection,
          line.from,
          line.to,
        );
        if (marker && !touched) {
          decorations.push(
            Decoration.mark({
              class: "k-mark-hidden k-code-diff-marker",
            }).range(line.from + marker.index, line.to),
          );
        }
      }
      if (showLineNumbers) {
        lineClasses.push("k-codeblock-line-numbered");
      }
      const attrs: Record<string, string> | undefined = showLineNumbers
        ? { "data-line-number": String(lineCounter) }
        : undefined;
      decorations.push(
        Decoration.line({
          class: lineClasses.join(" "),
          attributes: attrs,
        }).range(line.from),
      );
      lineCounter++;
    }

    // 3. Closing fence line (if present)
    if (block.hasClosingFence) {
      const closeLineClasses = [
        "k-codeblock-line",
        "k-codeblock-fence",
        "k-codeblock-fence-close",
        block.active ? "k-codeblock-fence-active" : "k-codeblock-fence-hidden",
      ];
      decorations.push(
        Decoration.line({ class: closeLineClasses.join(" ") }).range(
          closeLine.from,
        ),
      );
      if (closeLine.to > closeLine.from) {
        decorations.push(
          Decoration.mark({
            class: block.active
              ? "k-mark k-code-fence-mark"
              : "k-mark-hidden k-code-fence-hidden",
          }).range(closeLine.from, closeLine.to),
        );
      }
    }
  }

  return Decoration.set(decorations, true);
}

const pendingLangLoads = new Set<string>();

function triggerLazyLanguageLoads(view: EditorView): void {
  const blocks = collectFencedCodeBlocks(view.state);
  for (const b of blocks) {
    if (!b.infoString) continue;
    const desc = resolveCodeLanguage(b.infoString);
    if (!desc || desc.support || pendingLangLoads.has(desc.name)) continue;
    pendingLangLoads.add(desc.name);
    void desc
      .load()
      .then(() => {
        pendingLangLoads.delete(desc.name);
        view.dispatch({});
      })
      .catch(() => {
        pendingLangLoads.delete(desc.name);
      });
  }
}

const hoverEffect = StateEffect.define<number>();

/** Width of the line-number gutter inside a numbered code line (clicks there pick lines). */
const GUTTER_WIDTH = 44;

export const codeBlocksPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    isComposing = false;
    /** Start of the block under the pointer (for the copy button), -1 = none. */
    hoverFrom = -1;
    /** Last line picked in the gutter: `shift` extends from it. */
    gutterAnchor: { block: number; line: number } | null = null;

    constructor(view: EditorView) {
      this.decorations = buildCodeBlockDecorations(view);
      triggerLazyLanguageLoads(view);
    }

    update(update: ViewUpdate): void {
      if (this.isComposing || update.view.composing) {
        if (update.docChanged) {
          this.decorations = this.decorations.map(update.changes);
        }
        return;
      }

      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        update.transactions.some(
          (tr) =>
            tr.reconfigured ||
            tr.effects.some(
              (e) => e.is(hoverEffect) || e.is(snippetRefreshEffect),
            ),
        )
      ) {
        this.decorations = buildCodeBlockDecorations(
          update.view,
          this.hoverFrom,
        );
        if (update.docChanged) {
          triggerLazyLanguageLoads(update.view);
        }
      }
    }

    setHover(view: EditorView, from: number): void {
      if (from === this.hoverFrom) return;
      this.hoverFrom = from;
      view.dispatch({ effects: hoverEffect.of(from) });
    }

    /** A press on a line number: toggle that line (Shift: the lines from the last one). */
    pressGutter(view: EditorView, lineEl: HTMLElement, shift: boolean): void {
      let pos: number;
      try {
        pos = view.posAtDOM(lineEl);
      } catch {
        return;
      }
      const block = findCodeBlock(view.state, pos);
      if (!block) return;
      const lineNo = view.state.doc.lineAt(pos).number;
      const rel = lineNo - block.openLine;
      if (rel < 1 || rel > contentLineCount(block)) return;
      const anchor =
        shift && this.gutterAnchor?.block === block.from
          ? this.gutterAnchor.line
          : rel;
      const lines: number[] = [];
      for (let n = Math.min(anchor, rel); n <= Math.max(anchor, rel); n++)
        lines.push(n);
      const spec = toggleHighlightSpec(view.state, block, lines);
      if (spec) view.dispatch(spec);
      this.gutterAnchor = { block: block.from, line: rel };
    }
  },
  {
    decorations: (instance) => instance.decorations,
    eventHandlers: {
      compositionstart() {
        this.isComposing = true;
      },
      compositionend(_event, view) {
        this.isComposing = false;
        this.decorations = buildCodeBlockDecorations(view, this.hoverFrom);
      },
      mousemove(event, view) {
        if (event.buttons !== 0) return;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const target = event.target instanceof Element ? event.target : null;
        if (pos === null || !target?.closest(".k-codeblock-line")) {
          this.setHover(view, -1);
          return;
        }
        this.setHover(view, findCodeBlock(view.state, pos)?.from ?? -1);
      },
      mouseleave(_event, view) {
        this.setHover(view, -1);
      },
      mousedown(event, view) {
        if (event.button !== 0) return false;
        const target = event.target instanceof Element ? event.target : null;
        const lineEl = target?.closest<HTMLElement>(
          ".k-codeblock-line-numbered",
        );
        if (!lineEl) return false;
        if (event.clientX - lineEl.getBoundingClientRect().left > GUTTER_WIDTH)
          return false;
        event.preventDefault();
        this.pressGutter(view, lineEl, event.shiftKey);
        return true;
      },
    },
  },
);

export const codeBlocksHighlightExtension: Extension = [
  syntaxHighlighting(papyrosHighlightStyle),
  syntaxHighlighting(melanHighlightStyle, { fallback: true }),
];

export const codeBlocksExtension: Extension = [
  codeBlocksHighlightExtension,
  codeBlocksPlugin,
];
