/**
 * #224: the info string of a fenced code block, ```` ```go title="main.go" {3,5-7} ````.
 *
 * Pure parsing and writing, shared by the editor (toolbar, decorations) and
 * the exporters. The toolbar writes this syntax so nobody has to remember it;
 * what is saved is the common Markdown form other tools also understand.
 *
 * Invariant: `parseInfo(serializeInfo(x))` equals `x` for every parsed `x`.
 * Tokens that are not understood (`file="…"`, `{bad}`, …) are kept verbatim in
 * `extra` and written back after the known ones.
 */

/** Inclusive 1-based line range inside a code block. */
export type LineRange = readonly [start: number, end: number];

export interface CodeInfo {
  /** First word (`go`, `c++`), "" when there is none. */
  lang: string;
  /** `title="…"`, null when absent or empty. */
  title: string | null;
  /** Highlighted lines, sorted and merged (`{3,4,5}` is `[[3, 5]]`). */
  highlight: LineRange[];
  /** #225: `file="src/main.go"`, the source file this block quotes; null when absent. */
  file: string | null;
  /** #225: `lines="40-62"`, the quoted lines of `file`; null when absent or not a range. */
  lines: LineRange | null;
  /** Unknown tokens, in source order. */
  extra: string[];
}

/** Larger line numbers are not treated as a highlight (a typo must not allocate). */
export const MAX_HIGHLIGHT_LINE = 1_000_000;

export const EMPTY_INFO: CodeInfo = Object.freeze({
  lang: "",
  title: null,
  highlight: [],
  file: null,
  lines: null,
  extra: [],
}) as CodeInfo;

// ---------------------------------------------------------------------------
// Line ranges
// ---------------------------------------------------------------------------

/** Sort and merge ranges; adjacent ranges join (`3-4` + `5` = `3-5`). */
export function mergeRanges(ranges: readonly LineRange[]): LineRange[] {
  const sorted = ranges
    .filter(([a, b]) => a >= 1 && b >= a)
    .map(([a, b]) => [a, b] as LineRange)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function rangesFromLines(lines: Iterable<number>): LineRange[] {
  return mergeRanges([...lines].map((n) => [n, n] as LineRange));
}

export function rangesContain(
  ranges: readonly LineRange[],
  line: number,
): boolean {
  return ranges.some(([a, b]) => line >= a && line <= b);
}

/** `3-5,7`. */
export function formatRanges(ranges: readonly LineRange[]): string {
  return mergeRanges(ranges)
    .map(([a, b]) => (a === b ? String(a) : `${a}-${b}`))
    .join(",");
}

/** Parse `3,5-7`; null when it is not a list of lines and ranges. */
export function parseRangeList(text: string): LineRange[] | null {
  const body = text.trim();
  if (body === "") return [];
  const ranges: LineRange[] = [];
  for (const part of body.split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b < a || b > MAX_HIGHLIGHT_LINE) return null;
    ranges.push([a, b]);
  }
  return mergeRanges(ranges);
}

/**
 * Toggle `lines`: when every one of them is highlighted they are removed,
 * otherwise they are all added.
 */
export function toggleLines(
  ranges: readonly LineRange[],
  lines: readonly number[],
): LineRange[] {
  if (lines.length === 0) return mergeRanges(ranges);
  const all = lines.every((n) => rangesContain(ranges, n));
  if (!all) {
    return mergeRanges([...ranges, ...lines.map((n) => [n, n] as LineRange)]);
  }
  const drop = new Set(lines);
  const out: LineRange[] = [];
  for (const [a, b] of ranges) {
    let start = a;
    for (let n = a; n <= b; n++) {
      if (!drop.has(n)) continue;
      if (n > start) out.push([start, n - 1]);
      start = n + 1;
    }
    if (start <= b) out.push([start, b]);
  }
  return mergeRanges(out);
}

/** Drop highlighted lines past the last line of the block. */
export function clampRanges(
  ranges: readonly LineRange[],
  lastLine: number,
): LineRange[] {
  return mergeRanges(
    ranges
      .filter(([a]) => a <= lastLine)
      .map(([a, b]) => [a, Math.min(b, lastLine)] as LineRange),
  );
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type Token =
  | { kind: "word"; raw: string }
  | { kind: "braces"; raw: string; ranges: LineRange[] | null }
  | { kind: "attr"; raw: string; key: string; value: string };

const ATTR_START_RE = /^([A-Za-z_][\w-]*)=(["'])/;

/** Read a quoted value starting at the opening quote; null when unterminated. */
function readQuoted(
  text: string,
  start: number,
): { value: string; end: number } | null {
  const quote = text[start];
  let value = "";
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && (text[i + 1] === quote || text[i + 1] === "\\")) {
      value += text[i + 1];
      i += 2;
    } else if (ch === quote) {
      return { value, end: i + 1 };
    } else {
      value += ch;
      i++;
    }
  }
  return null;
}

function tokenize(info: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < info.length) {
    if (/\s/.test(info[i])) {
      i++;
      continue;
    }
    const rest = info.slice(i);
    if (rest[0] === "{") {
      const close = rest.indexOf("}");
      if (close >= 0) {
        const raw = rest.slice(0, close + 1);
        tokens.push({
          kind: "braces",
          raw,
          ranges: parseRangeList(raw.slice(1, -1)),
        });
        i += raw.length;
        continue;
      }
    }
    const attr = ATTR_START_RE.exec(rest);
    if (attr) {
      const quoted = readQuoted(rest, attr[0].length - 1);
      if (quoted) {
        tokens.push({
          kind: "attr",
          raw: rest.slice(0, quoted.end),
          key: attr[1],
          value: quoted.value,
        });
        i += quoted.end;
        continue;
      }
      // Unterminated quote: the remainder of the line is one unknown token.
      tokens.push({ kind: "word", raw: rest.trimEnd() });
      break;
    }
    const m = /^\S+/.exec(rest);
    const raw = m ? m[0] : rest;
    tokens.push({ kind: "word", raw });
    i += raw.length;
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Parse / write
// ---------------------------------------------------------------------------

export function parseInfo(info: string): CodeInfo {
  let tokens = tokenize(info);
  // Tokens that carry nothing (`{}`, `title=""`) are dropped before the
  // language is picked, so dropping them on write does not change the result.
  tokens = tokens.filter(
    (t) =>
      !(t.kind === "braces" && t.ranges !== null && t.ranges.length === 0) &&
      !(t.kind === "attr" && t.key === "title" && t.value === ""),
  );
  let lang = "";
  const first = tokens[0];
  if (first?.kind === "word" && !first.raw.includes("=")) {
    lang = first.raw;
    tokens = tokens.slice(1);
  }
  let title: string | null = null;
  let file: string | null = null;
  let lines: LineRange | null = null;
  const highlight: LineRange[] = [];
  const extra: string[] = [];
  for (const t of tokens) {
    if (t.kind === "attr" && t.key === "title") title = t.value;
    else if (t.kind === "attr" && t.key === "file" && t.value !== "") {
      file = t.value;
    } else if (t.kind === "attr" && t.key === "lines" && parseLines(t.value)) {
      lines = parseLines(t.value);
    } else if (t.kind === "braces" && t.ranges) highlight.push(...t.ranges);
    else extra.push(t.raw);
  }
  return { lang, title, highlight: mergeRanges(highlight), file, lines, extra };
}

/** `40-62` or `7`: one range of source lines (not a list). */
export function parseLines(text: string): LineRange | null {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(text);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  if (a < 1 || b < a || b > MAX_HIGHLIGHT_LINE) return null;
  return [a, b];
}

export function formatLines(range: LineRange): string {
  return range[0] === range[1] ? String(range[0]) : `${range[0]}-${range[1]}`;
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function serializeInfo(info: CodeInfo): string {
  const parts: string[] = [];
  if (info.lang) parts.push(info.lang);
  if (info.title) parts.push(`title=${quote(info.title)}`);
  const ranges = formatRanges(info.highlight);
  if (ranges) parts.push(`{${ranges}}`);
  if (info.file) parts.push(`file=${quote(info.file)}`);
  if (info.lines) parts.push(`lines="${formatLines(info.lines)}"`);
  parts.push(...info.extra);
  return parts.join(" ");
}

/** The language word of an info string (`""` when it starts with an option). */
export function infoLanguage(info: string): string {
  return parseInfo(info).lang;
}

// ---------------------------------------------------------------------------
// Diff markers and per-line analysis (editor and exporters)
// ---------------------------------------------------------------------------

export type DiffKind = "add" | "del";

// A marker at the end of a line: `// [!code ++]`, `# [!code --]`, a block comment or an HTML comment.
const DIFF_MARKER_RE =
  /(?: )?(?:(?:\/\/|#|--|;|%)[ \t]*\[!code (\+\+|--)\]|\/\*[ \t]*\[!code (\+\+|--)\][ \t]*\*\/|<!--[ \t]*\[!code (\+\+|--)\][ \t]*-->)[ \t]*$/;

export interface DiffMarker {
  kind: DiffKind;
  /** Offset in the line where the marker (and the space before it) starts. */
  index: number;
}

export function findDiffMarker(line: string): DiffMarker | null {
  const m = DIFF_MARKER_RE.exec(line);
  if (!m) return null;
  const sign = m[1] ?? m[2] ?? m[3];
  return { kind: sign === "++" ? "add" : "del", index: m.index };
}

export function stripDiffMarker(line: string): string {
  const marker = findDiffMarker(line);
  return marker ? line.slice(0, marker.index) : line;
}

const LINE_COMMENT_BY_LANG: Record<string, string> = {
  python: "#",
  py: "#",
  ruby: "#",
  rb: "#",
  bash: "#",
  sh: "#",
  shell: "#",
  zsh: "#",
  yaml: "#",
  yml: "#",
  toml: "#",
  perl: "#",
  r: "#",
  powershell: "#",
  ps1: "#",
  dockerfile: "#",
  makefile: "#",
  elixir: "#",
  nginx: "#",
  sql: "--",
  lua: "--",
  haskell: "--",
  hs: "--",
  ada: "--",
  lisp: ";",
  clojure: ";",
  scheme: ";",
  ini: ";",
};

const BLOCK_COMMENT_LANGS = new Set(["css", "scss", "less"]);
const HTML_COMMENT_LANGS = new Set(["html", "xml", "svg", "vue"]);

/** The marker text for a language, with the comment syntax that language uses. */
export function diffMarkerText(lang: string, kind: DiffKind): string {
  const sign = kind === "add" ? "++" : "--";
  const key = lang.toLowerCase();
  if (BLOCK_COMMENT_LANGS.has(key)) return `/* [!code ${sign}] */`;
  if (HTML_COMMENT_LANGS.has(key)) return `<!-- [!code ${sign}] -->`;
  const prefix = LINE_COMMENT_BY_LANG[key] ?? "//";
  return `${prefix} [!code ${sign}]`;
}

export function isDiffLanguage(lang: string): boolean {
  const key = lang.toLowerCase();
  return key === "diff" || key === "patch";
}

/**
 * Languages whose syntax has no comments: a `// [!code ++]` marker would make
 * the code invalid, so the editor writes no marker there (use a `diff` block).
 */
const NO_COMMENT_LANGS = new Set([
  "json",
  "jsonl",
  "ndjson",
  "geojson",
  "csv",
  "tsv",
]);

export function supportsDiffMarkers(lang: string): boolean {
  return !NO_COMMENT_LANGS.has(lang.toLowerCase());
}

/**
 * The diff kind of one line of code (`diff` blocks use the first character
 * after the fence's `indent`, e.g. inside a list item).
 */
export function lineDiffKind(
  line: string,
  lang: string,
  indent = 0,
): DiffKind | null {
  if (isDiffLanguage(lang)) {
    const body = line.slice(Math.min(indent, line.length));
    if (body.startsWith("+")) return "add";
    if (body.startsWith("-")) return "del";
    return null;
  }
  return findDiffMarker(line)?.kind ?? null;
}

export interface AnalyzedLine {
  /** The line without its diff marker. */
  text: string;
  highlight: boolean;
  diff: DiffKind | null;
}

export interface AnalyzedCode {
  title: string | null;
  lang: string;
  lines: AnalyzedLine[];
  /** True when the block has a title, a highlight or a diff line. */
  decorated: boolean;
  /** The code without diff markers (what the copy button copies). */
  text: string;
}

/** Split `code` into lines and apply the info string's title, highlight and diff markers. */
export function analyzeCode(code: string, infoString: string): AnalyzedCode {
  const info = parseInfo(infoString);
  const diffLang = isDiffLanguage(info.lang);
  const lines = code.split("\n").map((raw, i): AnalyzedLine => {
    const diff = lineDiffKind(raw, info.lang);
    return {
      text: diffLang ? raw : stripDiffMarker(raw),
      highlight: rangesContain(info.highlight, i + 1),
      diff,
    };
  });
  const decorated =
    info.title !== null ||
    lines.some((l) => l.highlight || (l.diff !== null && !diffLang)) ||
    (diffLang && lines.some((l) => l.diff !== null));
  return {
    title: info.title,
    lang: info.lang,
    lines,
    decorated,
    text: lines.map((l) => l.text).join("\n"),
  };
}
