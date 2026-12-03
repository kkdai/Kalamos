/**
 * #174: Smart Paste — converts clipboard `text/html` (web pages, Google Docs,
 * Microsoft Word, GitHub) into clean Markdown on paste, while keeping:
 * - Lazy loading: the HTML→Markdown converter (`smart-paste-convert.ts` +
 *   `turndown`) is imported dynamically only on the first qualifying HTML paste.
 * - Plain-text passthrough for:
 *   - plain-text-only clipboard payloads
 *   - Kalamos editor self-copies (Cmd+C / Ctrl+C / Cut inside the editor)
 *   - pastes inside code blocks, inline code, math, front matter, or tables
 *   - image file pastes (handled by `imagePasteHandler` in `images.ts`)
 *   - table widget cell pastes (handled by `tables.ts`)
 *   - when the `smartPaste` preference is disabled
 * - Single-step undo (`isolateHistory.of("full")`) so one Cmd+Z / Ctrl+Z
 *   reverts the entire pasted content.
 */
import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Facet } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { imageExtFromMime } from "./images";

export const KALAMOS_CLIPBOARD_MIME = "application/x-kalamos-markdown";

export const smartPasteFacet = Facet.define<boolean, boolean>({
  combine: (values) => values[0] ?? true,
});

type SmartPasteConvertModule = typeof import("./smart-paste-convert");

let converterPromise: Promise<SmartPasteConvertModule> | null = null;
let loadedConverter: SmartPasteConvertModule | null = null;

/** Loads the HTML→Markdown converter chunk lazily on first HTML paste. */
export function loadSmartPasteConverter(): Promise<SmartPasteConvertModule> {
  if (!converterPromise) {
    converterPromise = import("./smart-paste-convert").then((mod) => {
      loadedConverter = mod;
      return mod;
    });
    converterPromise.catch(() => {
      converterPromise = null;
    });
  }
  return converterPromise;
}

/** Returns the already-loaded converter module without triggering loading. */
export function getLoadedSmartPasteConverter(): SmartPasteConvertModule | null {
  return loadedConverter;
}

/** Exposed for lazy-loading verification (#146 / #174). */
export function isSmartPasteEngineLoaded(): boolean {
  return loadedConverter !== null;
}

// ---------------------------------------------------------------------------
// Internal editor copy tracking (prevents self-copied Markdown from being
// converted if a WebView also puts text/html on the clipboard).
// ---------------------------------------------------------------------------

let lastInternalCopyText: string | null = null;
let blurListenerCount = 0;

function onWindowBlur(): void {
  // Leaving the Kalamos window means the user may copy from another app.
  lastInternalCopyText = null;
}

function retainBlurListener(): () => void {
  if (typeof window === "undefined") return () => {};
  if (blurListenerCount === 0) {
    window.addEventListener("blur", onWindowBlur);
  }
  blurListenerCount += 1;
  return () => {
    blurListenerCount = Math.max(0, blurListenerCount - 1);
    if (blurListenerCount === 0) {
      window.removeEventListener("blur", onWindowBlur);
    }
  };
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Reset internal copy tracker (used in unit tests). */
export function resetInternalCopyTracker(): void {
  lastInternalCopyText = null;
}

function getCopiedEditorText(state: EditorState): string {
  const ranges = state.selection.ranges;
  const nonEmpty = ranges.filter((r) => !r.empty);
  if (nonEmpty.length > 0) {
    return nonEmpty.map((r) => state.sliceDoc(r.from, r.to)).join("\n");
  }
  // CodeMirror linewise copy when selection is collapsed.
  const line = state.doc.lineAt(state.selection.main.head);
  return line.text;
}

function isCodeMirrorHtml(html: string): boolean {
  return /\bclass\s*=\s*["'][^"']*\bcm-(?:line|content|editor)\b/i.test(html);
}

/**
 * Determine whether a paste payload originated from Kalamos's own editor
 * (Cmd+C / Ctrl+C / Cut) and therefore must stay verbatim Markdown.
 */
export function isInternalKalamosCopy(
  data: DataTransfer | null,
  html: string,
  plainText: string,
): boolean {
  if (data) {
    try {
      if (
        Array.from(data.types ?? []).includes(KALAMOS_CLIPBOARD_MIME) ||
        data.getData(KALAMOS_CLIPBOARD_MIME) === "1"
      ) {
        return true;
      }
    } catch {
      // Some synthetic DataTransfer mocks only support standard MIME types.
    }
  }
  if (html && isCodeMirrorHtml(html)) {
    return true;
  }
  if (
    lastInternalCopyText !== null &&
    plainText.length > 0 &&
    normalizeLineEndings(plainText) === lastInternalCopyText
  ) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Plain-text-only syntax context detection
// ---------------------------------------------------------------------------

const STRICT_INLINE_NODES = new Set(["InlineCode", "InlineMath"]);
const BLOCK_DELIMITED_NODES: Record<string, string> = {
  FencedCode: "CodeMark",
  BlockMath: "BlockMathMark",
  FrontMatter: "FrontMatterMark",
};
const TABLE_NODES = new Set([
  "Table",
  "TableHeader",
  "TableRow",
  "TableCell",
  "TableDelimiter",
]);

function isPosInsidePlainTextNode(node: SyntaxNode, pos: number): boolean {
  let cur: SyntaxNode | null = node;
  while (cur) {
    const name = cur.name;
    if (STRICT_INLINE_NODES.has(name)) {
      if (pos > cur.from && pos < cur.to) return true;
    } else if (name in BLOCK_DELIMITED_NODES) {
      const markName = BLOCK_DELIMITED_NODES[name];
      const marks = cur.getChildren(markName);
      if (marks.length >= 2) {
        // Closed block: inside between opening fence and closing fence.
        if (pos >= marks[0].to && pos <= marks[marks.length - 1].from) {
          return true;
        }
        // Also inside if directly inside the node strictly between fences.
        if (pos > cur.from && pos < cur.to) return true;
      } else if (marks.length === 1) {
        // Unclosed block: anything from after opening fence to end of node.
        if (pos >= marks[0].to && pos <= cur.to) return true;
      } else if (pos > cur.from && pos < cur.to) {
        return true;
      }
    } else if (name === "CodeBlock" || name === "CodeText") {
      if (pos >= cur.from && pos <= cur.to) return true;
    } else if (TABLE_NODES.has(name)) {
      if (name === "TableCell") {
        if (pos >= cur.from && pos <= cur.to) return true;
      } else if (pos > cur.from && pos < cur.to) {
        return true;
      }
    }
    cur = cur.parent;
  }
  return false;
}

/**
 * Returns `true` when the cursor / selection is inside a Markdown construct
 * where pasted content must always stay plain text:
 * code blocks, inline code, inline/block math, YAML front matter, or tables.
 */
export function isInsidePlainTextContext(state: EditorState): boolean {
  const maxPos = Math.max(
    ...state.selection.ranges.map((r) => Math.max(r.from, r.to)),
  );
  const tree =
    ensureSyntaxTree(state, Math.min(state.doc.length, maxPos + 1), 50) ??
    syntaxTree(state);

  for (const range of state.selection.ranges) {
    const checkPoints =
      range.from === range.to ? [range.from] : [range.from, range.to];
    for (const pos of checkPoints) {
      // Use `resolve` (not `resolveInner`) to stay in the Markdown syntax tree
      // even when a fenced code block has a nested language parser.
      for (const side of [-1, 1] as const) {
        const node = tree.resolve(pos, side);
        if (isPosInsidePlainTextNode(node, pos)) return true;
      }
    }
  }
  return false;
}

function isInsideTableWidget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest('.k-table-cell-content, [data-testid="table-widget"]') !==
    null
  );
}

function hasClipboardImageFiles(data: DataTransfer): boolean {
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file && imageExtFromMime(file.type)) return true;
  }
  for (const file of Array.from(data.files ?? [])) {
    if (imageExtFromMime(file.type)) return true;
  }
  return false;
}

/**
 * Insert text at the current editor selection as a single undoable paste
 * transaction (`Cmd+Z` / `Ctrl+Z` once undoes the entire insertion).
 */
export function insertPastedText(view: EditorView, text: string): boolean {
  if (view.state.readOnly) return false;
  const normalized = normalizeLineEndings(text);
  const docText = view.state.toText(normalized);
  view.dispatch(view.state.replaceSelection(docText), {
    userEvent: "input.paste",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  });
  return true;
}

const internalCopyTrackerPlugin = ViewPlugin.fromClass(
  class {
    private readonly releaseBlur: () => void;
    private readonly onCopyOrCut: (event: ClipboardEvent) => void;

    constructor(private readonly view: EditorView) {
      this.releaseBlur = retainBlurListener();
      this.onCopyOrCut = (event: ClipboardEvent) => {
        if (isInsideTableWidget(event.target)) return;
        const copied = normalizeLineEndings(
          getCopiedEditorText(this.view.state),
        );
        if (copied.length > 0) {
          lastInternalCopyText = copied;
        }
        try {
          event.clipboardData?.setData(KALAMOS_CLIPBOARD_MIME, "1");
        } catch {
          // Ignore if clipboardData is read-only in this environment.
        }
      };
      // Attach on `view.dom` (bubble phase) so this runs *after* CodeMirror's
      // `contentDOM` copy handler calls `clipboardData.clearData()`.
      this.view.dom.addEventListener("copy", this.onCopyOrCut);
      this.view.dom.addEventListener("cut", this.onCopyOrCut);
    }

    destroy(): void {
      this.view.dom.removeEventListener("copy", this.onCopyOrCut);
      this.view.dom.removeEventListener("cut", this.onCopyOrCut);
      this.releaseBlur();
    }
  },
);

const smartPasteDomHandler = EditorView.domEventHandlers({
  paste(event, view) {
    if (event.defaultPrevented) return false;
    if (view.state.readOnly) return false;
    if (!view.state.facet(smartPasteFacet)) return false;
    if (isInsideTableWidget(event.target)) return false;

    const data = event.clipboardData;
    if (!data) return false;
    if (hasClipboardImageFiles(data)) return false;

    const html = data.getData("text/html") ?? "";
    const plainText = data.getData("text/plain") ?? "";

    if (!html.trim()) return false;
    if (isInternalKalamosCopy(data, html, plainText)) return false;
    if (isInsidePlainTextContext(view.state)) return false;

    event.preventDefault();

    const applyConverted = (mod: SmartPasteConvertModule): void => {
      if (!view.dom.isConnected || view.state.readOnly) return;
      let markdown = "";
      try {
        markdown = mod.convertHtmlToMarkdown(html);
      } catch {
        markdown = "";
      }
      const toInsert = markdown.length > 0 ? markdown : plainText;
      if (toInsert.length === 0) return;
      insertPastedText(view, toInsert);
    };

    const cached = getLoadedSmartPasteConverter();
    if (cached) {
      applyConverted(cached);
      return true;
    }

    void loadSmartPasteConverter()
      .then(applyConverted)
      .catch(() => {
        if (!view.dom.isConnected || view.state.readOnly || !plainText) return;
        insertPastedText(view, plainText);
      });

    return true;
  },
});

export const smartPasteExtension: Extension = [
  internalCopyTrackerPlugin,
  smartPasteDomHandler,
];
