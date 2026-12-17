/**
 * #225: code snippets. A fenced block can quote lines of a local source file:
 *
 *     ```go file="src/main.go" lines="40-62"
 *     …a copy of those lines…
 *     ```
 *
 * The copy lives in the document (so it exports and reads anywhere); `file`
 * and `lines` only say where it came from, so Kalamos can tell when the source
 * has moved on. This module is pure: path resolution, line ranges, comparing
 * the copy with the source. Nothing here writes to a document (the edits that
 * insert or refresh a snippet are in `code-snippet-edit.ts`).
 */

import type { EditorState } from "@codemirror/state";
import type { SourceFileResult } from "../ipc";
import { blockCode, type CodeBlock } from "./code-block-ops";
import { analyzeCode, type LineRange, parseLines } from "./code-info";

// ---------------------------------------------------------------------------
// Source lines
// ---------------------------------------------------------------------------

/** The lines of a file; `\r\n` counts as one break and a final newline adds no empty line. */
export function splitSourceLines(content: string): string[] {
  if (content === "") return [];
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Lines `range` (1-based, inclusive) joined with `\n`; null when the range is not inside the file. */
export function sliceSource(
  content: string,
  range: LineRange | null,
): string | null {
  const lines = splitSourceLines(content);
  const [a, b] = range ?? [1, lines.length];
  if (lines.length === 0) return range === null ? "" : null;
  if (a < 1 || b < a || b > lines.length) return null;
  return lines.slice(a - 1, b).join("\n");
}

export type RangeInput =
  | { ok: true; range: LineRange }
  | { ok: false; reason: "empty" | "invalid" | "out-of-range" };

/**
 * Read what the user typed in the range field: `40-62`, `40 – 62`, `7`.
 * `62-40` is taken as `40-62`. `total` is the number of lines of the file.
 */
export function parseRangeInput(text: string, total: number): RangeInput {
  const body = text.trim().replace(/[–—~]/g, "-");
  if (body === "") return { ok: false, reason: "empty" };
  const range = parseLines(body);
  if (!range) {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(body);
    if (!m) return { ok: false, reason: "invalid" };
    const swapped = parseLines(`${m[2]}-${m[1]}`);
    if (!swapped) return { ok: false, reason: "invalid" };
    return total >= swapped[1]
      ? { ok: true, range: swapped }
      : { ok: false, reason: "out-of-range" };
  }
  if (range[1] > total) return { ok: false, reason: "out-of-range" };
  return { ok: true, range };
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const ABSOLUTE_RE = /^(?:\/|[A-Za-z]:\/|\/\/)/;

function slash(path: string): string {
  return path.replace(/\\/g, "/");
}

/** The file a `file="…"` value points to: absolute as is, relative to the document's folder. Null when it cannot be told. */
export function resolveSnippetPath(
  docPath: string | null,
  file: string,
): string | null {
  const target = slash(file.trim());
  if (target === "") return null;
  if (ABSOLUTE_RE.test(target)) return target;
  if (docPath === null) return null;
  const doc = slash(docPath);
  const drive = /^[A-Za-z]:\//.exec(doc)?.[0];
  const root = drive ?? (doc.startsWith("/") ? "/" : "");
  const segments = doc
    .slice(root.length)
    .split("/")
    .filter((s) => s !== "");
  segments.pop(); // the document's own name
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") segments.pop();
    else segments.push(part);
  }
  return `${root}${segments.join("/")}`;
}

/**
 * What to write in `file="…"` for `sourcePath`: relative to the document's
 * folder when the document is saved (so the pair moves together), the full
 * path when it is not, or when the two share less than they differ.
 */
export function snippetFileValue(
  docPath: string | null,
  sourcePath: string,
): string {
  let source = slash(sourcePath);
  if (docPath === null) return source;
  const doc = slash(docPath);
  const rootOf = (p: string) =>
    /^[A-Za-z]:\//.exec(p)?.[0].toLowerCase() ?? (p.startsWith("/") ? "/" : "");
  if (rootOf(doc) !== rootOf(source)) return source;
  // `c:/` and `C:/` are the same drive.
  const drive = /^[A-Za-z]:\//.exec(doc)?.[0];
  if (drive) source = drive + source.slice(drive.length);
  const docDir = doc.split("/").slice(0, -1);
  const srcParts = source.split("/");
  let common = 0;
  while (
    common < docDir.length &&
    common < srcParts.length - 1 &&
    docDir[common] === srcParts[common]
  )
    common++;
  const up = docDir.length - common;
  // Barely related paths (`/private/tmp/…` and `/tmp/…`) read better, and survive a move, as full paths.
  if (up > common) return source;
  return [...Array(up).fill(".."), ...srcParts.slice(common)].join("/");
}

// ---------------------------------------------------------------------------
// Is the copy still the source?
// ---------------------------------------------------------------------------

/**
 * - `ok`: the copy is the source's lines (nothing is shown);
 * - `changed`: the source has other text on those lines now;
 * - `missing`: the source file is gone (or cannot be located);
 * - `out-of-range`: the file is shorter than `lines`;
 * - `unreadable`: too large, binary or not readable.
 */
export type SnippetStatus =
  | "ok"
  | "changed"
  | "missing"
  | "out-of-range"
  | "unreadable";

function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Compare the copy in the document with the source. */
export function compareSnippet(
  copy: string,
  source: SourceFileResult,
  lines: LineRange | null,
): SnippetStatus {
  switch (source.status) {
    case "missing":
      return "missing";
    case "ok":
      break;
    default:
      return "unreadable";
  }
  const current = sliceSource(source.content ?? "", lines);
  if (current === null) return "out-of-range";
  return normalizeEol(copy) === current ? "ok" : "changed";
}

/** The copy in the document, without diff markers or fence indentation. */
export function snippetCopy(state: EditorState, block: CodeBlock): string {
  return analyzeCode(blockCode(state, block), block.rawInfo).text;
}
