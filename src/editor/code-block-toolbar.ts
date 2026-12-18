import "./code-block-toolbar.css";

import { type LanguageDescription, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  type EditorState,
  type Extension,
  StateField,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type KeyBinding,
  keymap,
  type PluginValue,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { t } from "../i18n";
import { createImeGuard } from "../ime";
import {
  activeCodeBlock,
  type CodeBlock,
  contentLineCount,
  copyCodeBlock,
  findCodeBlock,
  lineDiff,
  markDiffSpec,
  selectedContentLines,
  setLanguageSpec,
  setTitleSpec,
  titleProblem,
  toggleHighlightSpec,
} from "./code-block-ops";
import { type DiffKind, rangesContain, supportsDiffMarkers } from "./code-info";
import { updateFromSourceSpec } from "./code-snippet-edit";
import {
  codeSnippetHostFacet,
  snippetStateOf,
  snippetStatusText,
} from "./code-snippet-status";

/**
 * #224: the code block toolbar. Like the table toolbar it sits in a spacer
 * reserved above the block the cursor is in, so it never covers text. Every
 * button is one transaction (one undo step) written by `code-block-ops`.
 */

/** Height of the reserved space (toolbar ≈ 32 px + 3 px above and below). */
export const CODE_TOOLBAR_SPACE = 38;

class CodeToolbarSpacerWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "k-code-toolbar-spacer";
    el.style.height = `${CODE_TOOLBAR_SPACE}px`;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
  get estimatedHeight(): number {
    return CODE_TOOLBAR_SPACE;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

interface ActiveCodeBlock {
  lineFrom: number;
  decorations: DecorationSet;
}

function activeBlockSpacer(state: EditorState): ActiveCodeBlock | null {
  const block = activeCodeBlock(state);
  if (!block) return null;
  const lineFrom = state.doc.line(block.openLine).from;
  return {
    lineFrom,
    decorations: Decoration.set([
      Decoration.widget({
        widget: new CodeToolbarSpacerWidget(),
        block: true,
        side: -1,
      }).range(lineFrom),
    ]),
  };
}

/** Where the spacer sits (block decorations need a StateField). */
export const codeToolbarSpaceField = StateField.define<ActiveCodeBlock | null>({
  create: activeBlockSpacer,
  update(value, tr) {
    if (
      !tr.docChanged &&
      !tr.selection &&
      syntaxTree(tr.startState) === syntaxTree(tr.state)
    )
      return value;
    const next = activeBlockSpacer(tr.state);
    if (next && value && !tr.docChanged && next.lineFrom === value.lineFrom)
      return value;
    return next;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (v) => v?.decorations ?? Decoration.none),
});

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

export interface LanguageChoice {
  /** The word written after the fence. */
  id: string;
  name: string;
  /** Lower-case search text: name, id and aliases. */
  search: string;
}

function languageId(desc: LanguageDescription): string {
  const plain = /^[a-z0-9_-]+$/;
  const name = desc.name.toLowerCase();
  if (plain.test(name)) return name;
  const alias = desc.alias.find((a) => plain.test(a));
  if (alias) return alias;
  const ext = desc.extensions.find((e) => plain.test(e));
  return ext ?? name.replace(/[^a-z0-9_-]+/g, "-");
}

let languageChoices: LanguageChoice[] | null = null;

/** Every language the editor can highlight, plus `diff`. */
export function allLanguageChoices(): LanguageChoice[] {
  if (languageChoices) return languageChoices;
  const byId = new Map<string, LanguageChoice>();
  for (const desc of languages) {
    const id = languageId(desc);
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      name: desc.name,
      search: [desc.name, id, ...desc.alias, ...desc.extensions]
        .join(" ")
        .toLowerCase(),
    });
  }
  if (!byId.has("diff")) {
    byId.set("diff", { id: "diff", name: "Diff", search: "diff patch" });
  }
  languageChoices = [...byId.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  return languageChoices;
}

/** Choices matching `query`: exact and prefix matches first. */
export function searchLanguages(
  query: string,
  choices: readonly LanguageChoice[] = allLanguageChoices(),
): LanguageChoice[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...choices];
  const scored: Array<{ c: LanguageChoice; score: number }> = [];
  for (const c of choices) {
    const name = c.name.toLowerCase();
    let score = -1;
    if (c.id === q || name === q) score = 0;
    else if (c.id.startsWith(q) || name.startsWith(q)) score = 1;
    else if (c.search.split(/\s+/).some((w) => w.startsWith(q))) score = 2;
    else if (c.search.includes(q)) score = 3;
    if (score >= 0) scored.push({ c, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.c.name.localeCompare(b.c.name))
    .map((s) => s.c);
}

// ---------------------------------------------------------------------------
// Language picker (searchable dropdown)
// ---------------------------------------------------------------------------

let closeOpenPicker: (() => void) | null = null;

export function closeLanguagePicker(): void {
  closeOpenPicker?.();
}

let pickerSeq = 0;

function openLanguagePicker(
  view: EditorView,
  anchor: HTMLElement,
  current: string,
  onPick: (id: string) => void,
  onClose: () => void,
): void {
  closeLanguagePicker();
  const doc = view.dom.ownerDocument;
  const seq = ++pickerSeq;
  const menu = doc.createElement("div");
  menu.className = "k-code-lang-picker";
  menu.dataset.testid = "code-lang-picker";

  const input = doc.createElement("input");
  input.type = "text";
  input.className = "k-code-lang-input";
  input.dataset.testid = "code-lang-search";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", t("editor.codeBlock.language"));
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", `k-code-lang-list-${seq}`);
  input.placeholder = t("editor.codeBlock.languageSearch");
  input.autocomplete = "off";
  input.spellcheck = false;

  const list = doc.createElement("ul");
  list.id = `k-code-lang-list-${seq}`;
  list.className = "k-code-lang-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", t("editor.codeBlock.language"));
  menu.append(input, list);

  const plain: LanguageChoice = {
    id: "",
    name: t("editor.codeBlock.languagePlain"),
    search: "",
  };
  let shown: LanguageChoice[] = [];
  let active = 0;

  const render = () => {
    const q = input.value;
    shown = [...(q.trim() ? [] : [plain]), ...searchLanguages(q)];
    list.textContent = "";
    if (shown.length === 0) {
      const empty = doc.createElement("li");
      empty.className = "k-code-lang-empty";
      empty.textContent = t("editor.codeBlock.languageNoMatch");
      list.append(empty);
      input.removeAttribute("aria-activedescendant");
      return;
    }
    active = Math.min(active, shown.length - 1);
    shown.forEach((choice, i) => {
      const li = doc.createElement("li");
      li.id = `k-code-lang-${seq}-${i}`;
      li.className = "k-code-lang-option";
      li.dataset.lang = choice.id;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === active));
      if (choice.id === current.toLowerCase()) li.dataset.current = "true";
      li.textContent = choice.name;
      if (choice.id) {
        const id = doc.createElement("span");
        id.className = "k-code-lang-id";
        id.textContent = choice.id;
        li.append(id);
      }
      li.addEventListener("mousedown", (e) => e.preventDefault());
      li.addEventListener("click", () => choose(choice));
      list.append(li);
    });
    const activeEl = list.children[active] as HTMLElement | undefined;
    if (activeEl) {
      input.setAttribute("aria-activedescendant", activeEl.id);
      activeEl.scrollIntoView?.({ block: "nearest" });
    }
  };

  const choose = (choice: LanguageChoice | undefined) => {
    if (!choice) return;
    close();
    onPick(choice.id);
  };

  const onDocMouseDown = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node) && !anchor.contains(e.target as Node))
      close();
  };
  input.addEventListener("input", () => {
    active = 0;
    render();
  });
  const isIme = createImeGuard(input);
  input.addEventListener("keydown", (e) => {
    if (isIme(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length === 0) return;
      active =
        (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) %
        shown.length;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  function close() {
    if (closeOpenPicker !== close) return;
    closeOpenPicker = null;
    doc.removeEventListener("mousedown", onDocMouseDown, true);
    view.scrollDOM.removeEventListener("scroll", close);
    menu.remove();
    anchor.setAttribute("aria-expanded", "false");
    onClose();
  }
  closeOpenPicker = close;
  doc.addEventListener("mousedown", onDocMouseDown, true);
  view.scrollDOM.addEventListener("scroll", close);

  render();
  doc.body.append(menu);
  anchor.setAttribute("aria-expanded", "true");
  const rect = anchor.getBoundingClientRect();
  const win = doc.defaultView;
  const width = menu.offsetWidth || 220;
  const left = Math.max(
    4,
    Math.min(rect.left, (win?.innerWidth ?? width) - width - 4),
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  input.focus();
}

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------

type ToolbarAction =
  | "language"
  | "filename"
  | "highlight"
  | "diffAdd"
  | "diffDel"
  | "copy"
  | "snippetUpdate"
  | "snippetReselect";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgIcon(doc: Document, paths: string[]): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const COPY_PATHS = [
  "M5 5V3.5A1.5 1.5 0 0 1 6.5 2H12.5A1.5 1.5 0 0 1 14 3.5V9.5A1.5 1.5 0 0 1 12.5 11H11",
  "M3.5 5H9.5A1.5 1.5 0 0 1 11 6.5V12.5A1.5 1.5 0 0 1 9.5 14H3.5A1.5 1.5 0 0 1 2 12.5V6.5A1.5 1.5 0 0 1 3.5 5Z",
];

/** Keyboard route into the toolbar from the editor (WAI-ARIA toolbar convention). */
export const CODE_TOOLBAR_FOCUS_KEY = "Alt-F10";

class CodeToolbarView implements PluginValue {
  readonly dom: HTMLElement;
  private readonly buttons = new Map<ToolbarAction, HTMLButtonElement>();
  private readonly languageLabel: HTMLElement;
  private readonly filenameLabel: HTMLElement;
  private filenameInput: HTMLInputElement | null = null;
  /** #225: the snippet group (hint, 從原始檔更新, 重新選取範圍), shown for blocks with `file="…"`. */
  private readonly snippetEls: HTMLElement[] = [];
  private readonly snippetHint: HTMLElement;
  /** Element whose screen position must not change across a spacer toggle. */
  private anchorTop: number | null = null;
  private destroyed = false;

  constructor(private readonly view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.dom = doc.createElement("div");
    this.dom.className = "k-code-toolbar";
    this.dom.dataset.testid = "code-toolbar";
    this.dom.setAttribute("role", "toolbar");
    this.dom.setAttribute("aria-label", t("editor.codeBlock.label"));
    this.dom.hidden = true;

    const make = (action: ToolbarAction, title: string): HTMLButtonElement => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "k-code-toolbar-btn";
      btn.dataset.action = action;
      btn.title = title;
      btn.setAttribute("aria-label", title);
      this.buttons.set(action, btn);
      return btn;
    };
    const sep = () => {
      const s = doc.createElement("span");
      s.className = "k-code-toolbar-sep";
      s.setAttribute("role", "separator");
      this.dom.append(s);
    };

    const lang = make("language", t("editor.codeBlock.language"));
    lang.setAttribute("aria-haspopup", "listbox");
    lang.setAttribute("aria-expanded", "false");
    this.languageLabel = doc.createElement("span");
    this.languageLabel.className = "k-code-toolbar-text";
    const caret = doc.createElement("span");
    caret.className = "k-code-toolbar-caret";
    caret.setAttribute("aria-hidden", "true");
    caret.textContent = "▾";
    lang.append(this.languageLabel, caret);

    const file = make("filename", t("editor.codeBlock.filename"));
    this.filenameLabel = doc.createElement("span");
    this.filenameLabel.className = "k-code-toolbar-text";
    file.append(this.filenameLabel);

    const hl = make("highlight", t("editor.codeBlock.highlightTitle"));
    hl.textContent = t("editor.codeBlock.highlight");
    hl.setAttribute("aria-pressed", "false");
    const add = make("diffAdd", t("editor.codeBlock.diffAdd"));
    add.textContent = "+";
    add.classList.add("is-add");
    add.setAttribute("aria-pressed", "false");
    const del = make("diffDel", t("editor.codeBlock.diffDel"));
    del.textContent = "−";
    del.classList.add("is-del");
    del.setAttribute("aria-pressed", "false");
    const copy = make("copy", t("editor.codeBlock.copy"));
    copy.append(svgIcon(doc, COPY_PATHS));

    this.dom.append(lang, file);
    sep();
    this.dom.append(hl, add, del);
    sep();
    this.dom.append(copy);

    // #225: only for a block that quotes a source file.
    const snippetSep = doc.createElement("span");
    snippetSep.className = "k-code-toolbar-sep";
    snippetSep.setAttribute("role", "separator");
    this.snippetHint = doc.createElement("span");
    this.snippetHint.className = "k-code-toolbar-hint";
    this.snippetHint.dataset.testid = "snippet-toolbar-hint";
    this.snippetHint.setAttribute("role", "status");
    const update = make("snippetUpdate", t("editor.codeSnippet.update"));
    update.textContent = t("editor.codeSnippet.update");
    const reselect = make("snippetReselect", t("editor.codeSnippet.reselect"));
    reselect.textContent = t("editor.codeSnippet.reselect");
    this.snippetEls.push(snippetSep, this.snippetHint, update, reselect);
    for (const el of this.snippetEls) el.hidden = true;
    this.dom.append(snippetSep, this.snippetHint, update, reselect);

    // Keep the editor focused while clicking (the language search and the
    // file name field take focus on purpose).
    this.dom.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("input")) return;
      e.preventDefault();
    });
    this.dom.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
        "button[data-action]",
      );
      if (!btn || btn.disabled) return;
      this.run(btn.dataset.action as ToolbarAction);
    });
    this.dom.addEventListener("keydown", (e) => this.onToolbarKey(e));
    view.scrollDOM.append(this.dom);
    this.syncButtons();
    if (activeCodeBlock(view.state)) {
      queueMicrotask(() => this.placeIfHidden());
    }
    this.schedule();
  }

  /** Buttons that can take focus (roving tabindex). */
  private focusable(): HTMLButtonElement[] {
    return [...this.buttons.values()].filter((b) => !b.disabled && !b.hidden);
  }

  focusFirst(): boolean {
    if (this.dom.hidden) return false;
    const first = this.focusable()[0];
    if (!first) return false;
    this.setRoving(first);
    first.focus();
    return true;
  }

  private setRoving(active: HTMLButtonElement): void {
    for (const b of this.buttons.values()) b.tabIndex = b === active ? 0 : -1;
  }

  private onToolbarKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    const items = this.focusable();
    const idx = items.indexOf(e.target as HTMLButtonElement);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (idx < 0) return;
      e.preventDefault();
      const next =
        items[
          (idx + (e.key === "ArrowRight" ? 1 : -1) + items.length) %
            items.length
        ];
      this.setRoving(next);
      next.focus();
    } else if (e.key === "Home" || e.key === "End") {
      if (items.length === 0) return;
      e.preventDefault();
      const next = e.key === "Home" ? items[0] : items[items.length - 1];
      this.setRoving(next);
      next.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      this.view.focus();
    }
  }

  private block(): CodeBlock | null {
    return activeCodeBlock(this.view.state);
  }

  private dispatchSpec(spec: TransactionSpec | null): void {
    if (spec) this.view.dispatch(spec);
  }

  private run(action: ToolbarAction): void {
    const state = this.view.state;
    const block = this.block();
    if (!block) return;
    const lines = selectedContentLines(state, block);
    switch (action) {
      case "language": {
        const btn = this.buttons.get("language") as HTMLButtonElement;
        openLanguagePicker(
          this.view,
          btn,
          block.info.lang,
          (id) => {
            const now = this.block();
            if (now)
              this.dispatchSpec(setLanguageSpec(this.view.state, now, id));
          },
          () => this.view.focus(),
        );
        break;
      }
      case "filename":
        this.editFilename(block);
        break;
      case "highlight":
        this.dispatchSpec(toggleHighlightSpec(state, block, lines));
        break;
      case "diffAdd":
        this.dispatchSpec(markDiffSpec(state, block, lines, "add"));
        break;
      case "diffDel":
        this.dispatchSpec(markDiffSpec(state, block, lines, "del"));
        break;
      case "copy":
        void copyCodeBlock(this.view);
        break;
      case "snippetUpdate":
        void this.updateFromSource(block);
        break;
      case "snippetReselect": {
        const host = state.facet(codeSnippetHostFacet);
        if (host) void host.reselect(this.view, block.from);
        break;
      }
    }
  }

  /** 從原始檔更新: read the source now and replace the copy, as one undoable edit. */
  private async updateFromSource(block: CodeBlock): Promise<void> {
    const host = this.view.state.facet(codeSnippetHostFacet);
    const known = snippetStateOf(this.view.state, block);
    if (!host || !known?.path) return;
    const file = block.info.file;
    const source = await host.provider.readFresh(known.path);
    const now = findCodeBlock(this.view.state, block.from);
    if (!now || now.info.file !== file) return;
    this.dispatchSpec(updateFromSourceSpec(this.view.state, now, source));
  }

  private editFilename(block: CodeBlock): void {
    if (this.filenameInput) return;
    const doc = this.view.dom.ownerDocument;
    const btn = this.buttons.get("filename") as HTMLButtonElement;
    const input = doc.createElement("input");
    input.type = "text";
    input.className = "k-code-toolbar-input";
    input.dataset.testid = "code-filename-input";
    input.setAttribute("aria-label", t("editor.codeBlock.filenameInput"));
    input.placeholder = t("editor.codeBlock.filenamePlaceholder");
    input.value = block.info.title ?? "";
    input.spellcheck = false;
    input.autocomplete = "off";
    this.filenameInput = input;
    btn.hidden = true;
    btn.after(input);
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      this.filenameInput = null;
      const value = input.value;
      const invalid = problem() !== null;
      input.remove();
      error.remove();
      btn.hidden = false;
      if (commit && !invalid) {
        const now = this.block();
        if (now) this.dispatchSpec(setTitleSpec(this.view.state, now, value));
      }
      this.view.focus();
    };
    const error = doc.createElement("span");
    error.className = "k-code-toolbar-error";
    error.dataset.testid = "code-filename-error";
    error.setAttribute("role", "alert");
    error.hidden = true;
    input.after(error);
    const problem = () => {
      const now = this.block();
      return now ? titleProblem(now, input.value) : null;
    };
    const showProblem = (): boolean => {
      const bad = problem() !== null;
      error.hidden = !bad;
      error.textContent = bad ? t("editor.codeBlock.filenameBacktick") : "";
      input.setAttribute("aria-invalid", String(bad));
      return bad;
    };
    input.addEventListener("input", showProblem);
    const isIme = createImeGuard(input);
    input.addEventListener("keydown", (e) => {
      if (isIme(e)) return;
      if (e.key === "Enter") {
        e.preventDefault();
        // A name the fence cannot hold is refused, not silently rewritten.
        if (showProblem()) return;
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
    input.focus();
    input.select();
  }

  /**
   * Plugins update before the DOM does: remember where the cursor line is now,
   * so `compensateScroll` can keep it still when the spacer appears or goes.
   */
  update(update: ViewUpdate): void {
    const prev = update.startState.field(codeToolbarSpaceField, false) ?? null;
    const next = update.state.field(codeToolbarSpaceField, false) ?? null;
    const mappedPrev =
      prev && update.docChanged
        ? update.changes.mapPos(prev.lineFrom, -1)
        : prev?.lineFrom;
    if (
      (prev?.lineFrom ?? null) !== (next?.lineFrom ?? null) &&
      mappedPrev !== next?.lineFrom
    ) {
      const head = update.state.selection.main.head;
      const oldHead = update.docChanged
        ? update.changes.invertedDesc.mapPos(head, 1)
        : head;
      this.anchorTop = this.lineTop(update.view, oldHead);
    }
    if (
      update.docChanged ||
      update.selectionSet ||
      syntaxTree(update.startState) !== syntaxTree(update.state) ||
      update.transactions.length > 0
    ) {
      this.syncButtons();
    }
    if (
      update.docChanged ||
      update.selectionSet ||
      update.geometryChanged ||
      update.viewportChanged ||
      update.focusChanged ||
      update.transactions.length > 0
    ) {
      this.schedule();
    }
  }

  private lineTop(view: EditorView, pos: number): number | null {
    try {
      const node = view.domAtPos(pos).node;
      const el = node instanceof Element ? node : node.parentElement;
      const line = el?.closest(".cm-line");
      return line ? line.getBoundingClientRect().top : null;
    } catch {
      return null;
    }
  }

  /**
   * Keep button enabled / pressed states and labels in sync with editor state
   * right away, so a click arriving before the next animation frame never hits
   * a stale `disabled` button (#239).
   */
  private syncButtons(): void {
    const block = activeCodeBlock(this.view.state);
    if (!block) {
      this.dom.hidden = true;
      closeLanguagePicker();
      return;
    }
    this.refresh(block);
  }

  /**
   * Called right after the DOM update:
   * 1. Scroll by however far the cursor line moved across a spacer toggle.
   * 2. When entering a block (or installing the toolbar while already in one),
   *    position and reveal the toolbar immediately instead of waiting for rAF (#239).
   */
  afterUpdate(): void {
    this.compensateScroll();
    this.placeIfHidden();
  }

  /** Called right after the DOM update: scroll by however far the cursor line moved. */
  private compensateScroll(): void {
    const top = this.anchorTop;
    this.anchorTop = null;
    if (top === null) return;
    const now = this.lineTop(this.view, this.view.state.selection.main.head);
    if (now === null) return;
    const delta = now - top;
    if (delta) this.view.scrollDOM.scrollTop += delta;
  }

  private measurePlacement(view: EditorView): {
    block: CodeBlock;
    top: number;
    left: number;
  } | null {
    const spacer = view.contentDOM.querySelector<HTMLElement>(
      ".k-code-toolbar-spacer",
    );
    const block = spacer ? activeCodeBlock(view.state) : null;
    if (!spacer || !block) return null;
    const scroller = view.scrollDOM;
    const scrollRect = scroller.getBoundingClientRect();
    const rect = spacer.getBoundingClientRect();
    const height = this.dom.offsetHeight || 32;
    return {
      block,
      top:
        rect.top -
        scrollRect.top +
        scroller.scrollTop +
        Math.max(0, (rect.height - height) / 2),
      left: rect.left - scrollRect.left + scroller.scrollLeft,
    };
  }

  private applyPlacement(
    place: { block: CodeBlock; top: number; left: number } | null,
  ): void {
    if (!place) {
      this.dom.hidden = true;
      closeLanguagePicker();
      return;
    }
    this.refresh(place.block);
    this.dom.style.top = `${Math.round(place.top)}px`;
    this.dom.style.left = `${Math.round(place.left)}px`;
    this.dom.hidden = false;
  }

  private placeIfHidden(): void {
    if (this.destroyed || !this.dom.hidden) return;
    const place = this.measurePlacement(this.view);
    if (!place) return;
    this.applyPlacement(place);
  }

  private schedule(): void {
    this.view.requestMeasure({
      key: this,
      read: (view) => ({ place: this.measurePlacement(view) }),
      write: ({ place }) => this.applyPlacement(place),
    });
  }

  private refresh(block: CodeBlock): void {
    const state = this.view.state;
    const lines = selectedContentLines(state, block);
    const hasLines = lines.length > 0;
    this.languageLabel.textContent =
      block.info.lang || t("editor.codeBlock.languagePlain");
    this.filenameLabel.textContent =
      block.info.title ?? t("editor.codeBlock.filename");
    this.filenameLabel.classList.toggle("is-placeholder", !block.info.title);
    const set = (
      action: ToolbarAction,
      disabled: boolean,
      pressed?: boolean,
    ) => {
      const btn = this.buttons.get(action) as HTMLButtonElement;
      btn.disabled = disabled;
      if (pressed !== undefined)
        btn.setAttribute("aria-pressed", String(pressed));
    };
    set(
      "highlight",
      !hasLines,
      hasLines && lines.every((n) => rangesContain(block.info.highlight, n)),
    );
    const every = (kind: DiffKind) =>
      hasLines && lines.every((n) => lineDiff(state, block, n) === kind);
    // A language without comments cannot hold a marker; one that is already
    // there can still be removed.
    const markable = supportsDiffMarkers(block.info.lang);
    set("diffAdd", !hasLines || (!markable && !every("add")), every("add"));
    set("diffDel", !hasLines || (!markable && !every("del")), every("del"));
    for (const [action, label] of [
      ["diffAdd", t("editor.codeBlock.diffAdd")],
      ["diffDel", t("editor.codeBlock.diffDel")],
    ] as const) {
      const btn = this.buttons.get(action) as HTMLButtonElement;
      const text = markable
        ? label
        : t("editor.codeBlock.diffUnsupported", { lang: block.info.lang });
      btn.title = text;
      btn.setAttribute("aria-label", text);
    }
    set("copy", contentLineCount(block) === 0);
    this.refreshSnippet(block);
    // One tab stop for the whole toolbar.
    const stops = [...this.buttons.values()];
    if (!stops.some((b) => b.tabIndex === 0 && !b.disabled)) {
      const first = this.focusable()[0];
      for (const b of stops) b.tabIndex = b === first ? 0 : -1;
    }
  }

  private refreshSnippet(block: CodeBlock): void {
    const isSnippet = block.info.file !== null;
    const snippet = isSnippet ? snippetStateOf(this.view.state, block) : null;
    const text =
      snippet && snippet.status !== "ok"
        ? snippetStatusText(snippet.status)
        : "";
    const show = (el: HTMLElement, visible: boolean) => {
      el.hidden = !visible;
    };
    show(this.snippetEls[0], isSnippet);
    show(this.snippetHint, text !== "");
    this.snippetHint.textContent = text;
    this.snippetHint.dataset.snippetStatus = snippet?.status ?? "";
    show(
      this.buttons.get("snippetUpdate") as HTMLElement,
      snippet?.status === "changed",
    );
    show(this.buttons.get("snippetReselect") as HTMLElement, isSnippet);
  }

  destroy(): void {
    this.destroyed = true;
    closeLanguagePicker();
    this.dom.remove();
  }
}

const codeToolbarPlugin = ViewPlugin.fromClass(CodeToolbarView);

const codeToolbarKeymap: KeyBinding[] = [
  {
    key: CODE_TOOLBAR_FOCUS_KEY,
    run: (view) => view.plugin(codeToolbarPlugin)?.focusFirst() ?? false,
  },
];

export const codeToolbarExtension: Extension = [
  codeToolbarSpaceField,
  codeToolbarPlugin,
  keymap.of(codeToolbarKeymap),
  EditorView.updateListener.of((update) => {
    update.view.plugin(codeToolbarPlugin)?.afterUpdate();
  }),
];
