/**
 * #225: the edits that write a snippet block: insert a new one, refresh the
 * copy from the source, or point it at other lines. Each is one transaction
 * spec (one undo step). Loaded with the toolbar and the dialog, not at start-up.
 */

import type {
  ChangeSpec,
  EditorState,
  TransactionSpec,
} from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import type { SourceFileResult } from "../ipc";
import { type CodeBlock, infoChange } from "./code-block-ops";
import { EMPTY_INFO, type LineRange, serializeInfo } from "./code-info";
import { sliceSource, splitSourceLines } from "./code-snippet";

// ---------------------------------------------------------------------------
// Writing a snippet
// ---------------------------------------------------------------------------

/** A fence long enough that no line of `code` can close it. */
export function fenceFor(code: string, char: "`" | "~" = "`"): string {
  let longest = 0;
  for (const line of code.split("\n")) {
    const m = /^ {0,3}([`~]+)/.exec(line);
    if (m && m[1][0] === char) longest = Math.max(longest, m[1].length);
  }
  return char.repeat(Math.max(3, longest + 1));
}

export interface SnippetSpec {
  lang: string;
  file: string;
  range: LineRange;
  /** The quoted lines joined with `\n`. */
  code: string;
}

/** The Markdown of a new snippet block. */
export function snippetMarkdown(spec: SnippetSpec): string {
  const char = spec.file.includes("`") ? "~" : "`";
  const fence = fenceFor(spec.code, char);
  const info = serializeInfo({
    ...EMPTY_INFO,
    lang: spec.lang,
    file: spec.file,
    lines: spec.range,
  });
  return `${fence}${info}\n${spec.code}\n${fence}`;
}

/** Insert a snippet block at the caret, apart from the text around it by blank lines. */
export function insertSnippetSpec(
  state: EditorState,
  spec: SnippetSpec,
): TransactionSpec {
  const markdown = snippetMarkdown(spec);
  const line = state.doc.lineAt(state.selection.main.head);
  const isBlank = (n: number) =>
    n < 1 || n > state.doc.lines || state.doc.line(n).text.trim() === "";
  const blank = isBlank(line.number);
  // On a blank line the block replaces it; otherwise it goes after the line.
  const from = blank ? line.from : line.to;
  const prefix = blank ? (isBlank(line.number - 1) ? "" : "\n") : "\n\n";
  const suffix = isBlank(line.number + 1) ? "" : "\n";
  return {
    changes: { from, to: line.to, insert: prefix + markdown + suffix },
    selection: EditorSelection.cursor(from + prefix.length),
    scrollIntoView: true,
    userEvent: "input.codeblock.snippet.insert",
  };
}

/** Number of backtick/tilde characters in the opening fence. */
function fenceLength(state: EditorState, block: CodeBlock): number {
  const open = state.doc.line(block.openLine);
  return block.markTo - (open.from + block.indent);
}

/**
 * Replace a snippet block's copy with `range` of `source` (the whole of its
 * `file` when `file` is the same), and point `file` / `lines` at it. One
 * transaction: a single undo brings the block back as it was. The fences grow
 * when the new text holds a line that would close them.
 */
export function replaceSnippetSpec(
  state: EditorState,
  block: CodeBlock,
  target: { file: string; range: LineRange },
  source: SourceFileResult,
): TransactionSpec | null {
  if (source.status !== "ok") return null;
  const code = sliceSource(source.content ?? "", target.range);
  if (code === null) return null;
  const pad = " ".repeat(block.indent);
  const body = code
    .split("\n")
    .map((l) => (l === "" ? "" : pad + l))
    .join("\n");
  const changes: ChangeSpec[] = [];

  const infoSpec = infoChange(state, block, {
    ...block.info,
    file: target.file,
    lines: target.range,
  });
  if (infoSpec) changes.push(infoSpec);

  const open = state.doc.line(block.openLine);
  const close = block.hasClosingFence ? state.doc.line(block.closeLine) : null;
  if (block.firstContentLine <= block.lastContentLine) {
    const from = state.doc.line(block.firstContentLine).from;
    const to = state.doc.line(block.lastContentLine).to;
    if (state.sliceDoc(from, to) !== body)
      changes.push({ from, to, insert: body });
  } else if (close) {
    changes.push({ from: close.from, insert: `${body}\n` });
  } else {
    changes.push({ from: open.to, insert: `\n${body}` });
  }

  const need = fenceFor(code, block.fenceChar).length;
  const have = fenceLength(state, block);
  if (need > have) {
    const fence = block.fenceChar.repeat(need);
    changes.push({
      from: open.from + block.indent,
      to: block.markTo,
      insert: fence,
    });
    if (close) {
      const text = close.text;
      const lead = /^\s*/.exec(text)?.[0].length ?? 0;
      const run = /^[`~]+/.exec(text.slice(lead))?.[0].length ?? 0;
      changes.push({
        from: close.from + lead,
        to: close.from + lead + run,
        insert: fence,
      });
    }
  }
  if (changes.length === 0) return null;
  return {
    changes,
    userEvent: "input.codeblock.snippet.update",
    scrollIntoView: false,
  };
}

/** Refresh the copy from the source, keeping `file` and `lines`. */
export function updateFromSourceSpec(
  state: EditorState,
  block: CodeBlock,
  source: SourceFileResult,
): TransactionSpec | null {
  const file = block.info.file;
  if (file === null) return null;
  const total = splitSourceLines(source.content ?? "").length;
  const range = block.info.lines ?? ([1, Math.max(1, total)] as LineRange);
  return replaceSnippetSpec(state, block, { file, range }, source);
}
