/**
 * #224: operations on one fenced code block. Each returns a transaction spec
 * (one undo step) or null when nothing would change; the toolbar, the line
 * number clicks and the tests all go through these.
 */

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type {
  ChangeSpec,
  EditorState,
  TransactionSpec,
} from "@codemirror/state";
import { Facet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  analyzeCode,
  type CodeInfo,
  type DiffKind,
  diffMarkerText,
  findDiffMarker,
  isDiffLanguage,
  type LineRange,
  lineDiffKind,
  parseInfo,
  rangesFromLines,
  serializeInfo,
  supportsDiffMarkers,
  toggleLines,
} from "./code-info";

export interface CodeBlock {
  from: number;
  to: number;
  /** Document line numbers (1-based) of the fences; `closeLine` equals `openLine` when unclosed. */
  openLine: number;
  closeLine: number;
  hasClosingFence: boolean;
  /** First / last document line of the content (`first > last` when empty). */
  firstContentLine: number;
  lastContentLine: number;
  /** End of the opening fence mark, start of the info node (or -1), end of the open line. */
  markTo: number;
  infoFrom: number;
  openLineTo: number;
  fenceChar: "`" | "~";
  /** Columns the fence is indented by (list items). */
  indent: number;
  /** Continuation prefix for content lines (spaces for list items, `> ` for blockquotes). */
  linePrefix: string;
  /** Closing fence mark range (`-1` when unclosed). */
  closeMarkFrom: number;
  closeMarkTo: number;
  rawInfo: string;
  info: CodeInfo;
}

/**
 * Turn the text before an opening fence (list markers, blockquote `>`, spaces)
 * into the prefix that content lines carry: blockquote `>` markers stay, while
 * list markers (`- `, `1. `) become spaces of equal width.
 */
export function contentLinePrefix(rawPrefix: string): string {
  return rawPrefix.replace(/(?:[-*+]|\d+[.)])(?=[ \t])/g, (m) =>
    " ".repeat(m.length),
  );
}

/** Strip a code block's container prefix (list indentation / blockquote `>`) from one content line. */
export function stripLinePrefix(text: string, prefix: string): string {
  if (prefix === "") return text;
  let i = 0;
  let p = 0;
  while (p < prefix.length && i < text.length) {
    const ch = prefix[p];
    if (ch === ">") {
      let s = i;
      while (s < text.length && s - i < 3 && text[s] === " ") s++;
      if (text[s] !== ">") break;
      i = s + 1;
      p++;
      if (p < prefix.length && prefix[p] === " ") {
        if (i < text.length && text[i] === " ") i++;
        p++;
      }
    } else if (ch === " " || ch === "\t") {
      if (text[i] === ch) {
        i++;
        p++;
      } else if (ch === " " && text[i] === ">") {
        p++;
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return text.slice(i);
}

export function describeBlock(
  state: EditorState,
  node: {
    from: number;
    to: number;
    getChildren(n: string): { from: number; to: number }[];
    getChild(n: string): { from: number; to: number } | null;
  },
): CodeBlock {
  const doc = state.doc;
  const marks = node.getChildren("CodeMark");
  const infoNode = node.getChild("CodeInfo");
  const openLine = doc.lineAt(node.from);
  const endLine = doc.lineAt(node.to);
  const lastMark = marks[marks.length - 1];
  const hasClosingFence =
    marks.length >= 2 &&
    doc.lineAt(lastMark.from).number === endLine.number &&
    endLine.number > openLine.number;
  const rawInfo = infoNode
    ? state.sliceDoc(infoNode.from, infoNode.to).trim()
    : "";
  const openMark = marks[0];
  const markTo = openMark ? openMark.to : openLine.from;
  const rawPrefix = openMark
    ? state.sliceDoc(openLine.from, openMark.from)
    : "";
  const fenceChar =
    state.sliceDoc(openMark ? openMark.from : node.from, markTo)[0] === "~"
      ? "~"
      : "`";
  return {
    from: node.from,
    to: node.to,
    openLine: openLine.number,
    closeLine: hasClosingFence ? endLine.number : openLine.number,
    hasClosingFence,
    firstContentLine: openLine.number + 1,
    lastContentLine: hasClosingFence ? endLine.number - 1 : endLine.number,
    markTo,
    infoFrom: infoNode ? infoNode.from : -1,
    openLineTo: openLine.to,
    fenceChar,
    indent: openMark ? openMark.from - openLine.from : 0,
    linePrefix: contentLinePrefix(rawPrefix),
    closeMarkFrom: hasClosingFence ? lastMark.from : -1,
    closeMarkTo: hasClosingFence ? lastMark.to : -1,
    rawInfo,
    info: parseInfo(rawInfo),
  };
}

/** The fenced code block containing `pos` (fences included), or null. */
export function findCodeBlock(
  state: EditorState,
  pos: number,
): CodeBlock | null {
  const tree =
    ensureSyntaxTree(state, Math.min(state.doc.length, pos + 1), 50) ??
    syntaxTree(state);
  let found: CodeBlock | null = null;
  tree.iterate({
    from: pos,
    to: pos,
    enter: (ref) => {
      if (ref.name !== "FencedCode" || ref.from > pos || ref.to < pos)
        return undefined;
      found = describeBlock(state, ref.node);
      return false;
    },
  });
  return found;
}

/** The block the main selection is in. */
export function activeCodeBlock(state: EditorState): CodeBlock | null {
  return findCodeBlock(state, state.selection.main.head);
}

/** Number of content lines. */
export function contentLineCount(block: CodeBlock): number {
  return Math.max(0, block.lastContentLine - block.firstContentLine + 1);
}

/** Relative (1-based) line numbers of the content lines the selection touches. */
export function selectedContentLines(
  state: EditorState,
  block: CodeBlock,
): number[] {
  const { from, to } = state.selection.main;
  let a = state.doc.lineAt(from).number;
  let b = state.doc.lineAt(to).number;
  // A selection ending at the very start of a line does not include that line.
  if (b > a && state.doc.line(b).from === to) b--;
  a = Math.max(a, block.firstContentLine);
  b = Math.min(b, block.lastContentLine);
  const out: number[] = [];
  for (let n = a; n <= b; n++) out.push(n - block.openLine);
  return out;
}

/** The code between the fences with the fence's container prefix removed (diff markers kept). */
export function blockCode(state: EditorState, block: CodeBlock): string {
  const lines: string[] = [];
  for (let n = block.firstContentLine; n <= block.lastContentLine; n++) {
    lines.push(stripLinePrefix(state.doc.line(n).text, block.linePrefix));
  }
  return lines.join("\n");
}

/** What the copy button copies: the code without diff markers. */
export function copyableCode(state: EditorState, block: CodeBlock): string {
  return analyzeCode(blockCode(state, block), block.rawInfo).text;
}

// ---------------------------------------------------------------------------
// Info string edits
// ---------------------------------------------------------------------------

function sameInfo(a: CodeInfo, b: CodeInfo): boolean {
  return serializeInfo(a) === serializeInfo(b);
}

/** Replace the info string with `next` (null when it is already that). */
export function infoChange(
  state: EditorState,
  block: CodeBlock,
  next: CodeInfo,
): ChangeSpec | null {
  if (sameInfo(block.info, next)) return null;
  const text = serializeInfo(next);
  // The info string of a backtick fence cannot contain a backtick: refuse
  // rather than change what the user typed (see `titleProblem`).
  if (block.fenceChar === "`" && text.includes("`")) return null;
  const from =
    text === "" || block.infoFrom < 0 ? block.markTo : block.infoFrom;
  const insert = text;
  const to = state.doc.line(block.openLine).to;
  if (state.sliceDoc(from, to) === insert) return null;
  return { from, to, insert };
}

function specFor(
  state: EditorState,
  block: CodeBlock,
  edit: (info: CodeInfo) => CodeInfo,
  userEvent: string,
): TransactionSpec | null {
  const change = infoChange(state, block, edit(block.info));
  return change ? { changes: change, userEvent, scrollIntoView: false } : null;
}

export function setLanguageSpec(
  state: EditorState,
  block: CodeBlock,
  lang: string,
): TransactionSpec | null {
  return specFor(
    state,
    block,
    (info) => ({ ...info, lang: lang.trim() }),
    "input.codeblock.language",
  );
}

/** Why `title` cannot be written into this block's info string, or null. */
export function titleProblem(
  block: CodeBlock,
  title: string,
): "backtick" | null {
  return block.fenceChar === "`" && title.includes("`") ? "backtick" : null;
}

export function setTitleSpec(
  state: EditorState,
  block: CodeBlock,
  title: string,
): TransactionSpec | null {
  const clean = title.replace(/[\r\n]+/g, " ").trim();
  return specFor(
    state,
    block,
    (info) => ({ ...info, title: clean === "" ? null : clean }),
    "input.codeblock.title",
  );
}

/** Highlight `lines` (relative numbers), or un-highlight them when all already are. */
export function toggleHighlightSpec(
  state: EditorState,
  block: CodeBlock,
  lines: readonly number[],
): TransactionSpec | null {
  if (lines.length === 0) return null;
  return specFor(
    state,
    block,
    (info) => ({ ...info, highlight: toggleLines(info.highlight, lines) }),
    "input.codeblock.highlight",
  );
}

/** Replace the highlighted lines with exactly `ranges`. */
export function setHighlightSpec(
  state: EditorState,
  block: CodeBlock,
  ranges: readonly LineRange[],
): TransactionSpec | null {
  return specFor(
    state,
    block,
    (info) => ({ ...info, highlight: rangesFromLines(expand(ranges)) }),
    "input.codeblock.highlight",
  );
}

function* expand(ranges: readonly LineRange[]): Generator<number> {
  for (const [a, b] of ranges) for (let n = a; n <= b; n++) yield n;
}

// ---------------------------------------------------------------------------
// Diff marks
// ---------------------------------------------------------------------------

/** The diff kind of one content line, or null. */
export function lineDiff(
  state: EditorState,
  block: CodeBlock,
  rel: number,
): DiffKind | null {
  return lineDiffKind(
    state.doc.line(block.openLine + rel).text,
    block.info.lang,
    block.indent,
  );
}

function diffChange(
  state: EditorState,
  block: CodeBlock,
  rel: number,
  kind: DiffKind | null,
): ChangeSpec | null {
  const line = state.doc.line(block.openLine + rel);
  if (isDiffLanguage(block.info.lang)) {
    const at = line.from + Math.min(block.indent, line.length);
    const current = state.sliceDoc(at, at + 1);
    const sign = kind === "add" ? "+" : kind === "del" ? "-" : " ";
    if (current === "+" || current === "-") {
      return current === sign ? null : { from: at, to: at + 1, insert: sign };
    }
    return kind === null ? null : { from: at, insert: sign };
  }
  const marker = findDiffMarker(line.text);
  if (marker && kind === marker.kind) return null;
  if (!marker && kind === null) return null;
  const text = kind ? diffMarkerText(block.info.lang, kind) : "";
  if (marker) {
    const space = line.text[marker.index] === " " ? " " : "";
    return {
      from: line.from + marker.index,
      to: line.to,
      insert: text ? `${space}${text}` : "",
    };
  }
  return {
    from: line.to,
    insert: line.text === "" ? text : ` ${text}`,
  };
}

/**
 * Mark `lines` as added / deleted. When every line already has `kind`, the mark
 * is removed instead (a second press cancels it).
 */
export function markDiffSpec(
  state: EditorState,
  block: CodeBlock,
  rawLines: readonly number[],
  kind: DiffKind | null,
): TransactionSpec | null {
  const lines = [...new Set(rawLines)];
  const target =
    kind !== null && lines.every((n) => lineDiff(state, block, n) === kind)
      ? null
      : kind;
  // No comment syntax (json, csv): a marker would break the code.
  if (target !== null && !supportsDiffMarkers(block.info.lang)) return null;
  const changes: ChangeSpec[] = [];
  for (const rel of lines) {
    const c = diffChange(state, block, rel, target);
    if (c) changes.push(c);
  }
  if (changes.length === 0) return null;
  return { changes, userEvent: "input.codeblock.diff", scrollIntoView: false };
}

// ---------------------------------------------------------------------------
// View helpers (one dispatch = one undo step)
// ---------------------------------------------------------------------------

export function runBlockOp(
  view: EditorView,
  op: (state: EditorState, block: CodeBlock) => TransactionSpec | null,
  at?: number,
): boolean {
  const block =
    at === undefined
      ? activeCodeBlock(view.state)
      : findCodeBlock(view.state, at);
  if (!block) return false;
  const spec = op(view.state, block);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}

/** Writes text to the clipboard and tells the user (provided by the app; absent in unit tests). */
export const codeBlockCopyFacet = Facet.define<
  (text: string) => void | Promise<void>,
  ((text: string) => void | Promise<void>) | null
>({ combine: (values) => values[0] ?? null });

/** Copy the code of the block at `pos` (no highlight or diff markers). */
export async function copyCodeBlock(
  view: EditorView,
  pos?: number,
): Promise<boolean> {
  const block =
    pos === undefined
      ? activeCodeBlock(view.state)
      : findCodeBlock(view.state, pos);
  const copy = view.state.facet(codeBlockCopyFacet);
  if (!block || !copy) return false;
  await copy(copyableCode(view.state, block));
  return true;
}
