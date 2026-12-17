/**
 * Issue #180: Link autocomplete for relative Markdown file paths and heading anchors.
 *
 * - File links: typing inside `[text](` lists `.md` / `.markdown` files in the
 *   active folder (sidebar folder, or the current file's parent folder when no
 *   folder is open), fuzzy-matched with Quick Open's scorer (`src/quick-open/fuzzy.ts`),
 *   and inserts a `/`-separated relative path encoded compatibly with
 *   `parseRelativeMarkdownLink` / `resolveRelativeMarkdownPath`.
 *   Untitled documents have no base path, so only heading anchors are offered.
 * - Heading anchors: typing `[text](#` lists headings from the current document
 *   with the exact same slug rules as `copyHeadingBookmark` (`collectDocumentHeadings`).
 * - Cross-file heading anchors: typing `[text](other.md#` lists headings from
 *   the referenced Markdown file.
 * - Keyboard: ↑ / ↓ select, Enter or Tab accept, Esc close. Never triggers
 *   during IME composition or inside code, math, HTML or front matter.
 */

import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Extension, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { IS_WINDOWS, pathRoot, windowsToSlash } from "../platform";
import {
  fuzzyScoreText,
  type PreparedCandidate,
  prepareCandidates,
  searchQuickOpen,
} from "../quick-open/fuzzy";
import { acceptCompletionOn } from "./autocomplete-accept";
import { frontMatterExtension } from "./front-matter";
import { imageDocPathField } from "./images";
import {
  collectDocumentHeadings,
  type HeadingEntry,
  parseRelativeMarkdownLink,
  resolveRelativeMarkdownPath,
} from "./lists";
import { createMarkdownSupport } from "./markdown-lang";

export const MAX_LINK_OPTIONS = 50;

/** Extensions accepted by `parseRelativeMarkdownLink` in `src/editor/lists.ts`. */
const LINK_MARKDOWN_FILE_RE = /\.(?:md|markdown)$/i;
const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:/;
const LINK_TITLE_RE = /(?:^|\s)["']|"/;
const RELATIVE_PREFIX_RE = /^((?:\.\.?\/)+)(.*)$/;

const MAX_CROSS_FILE_CHARS = 2 * 1024 * 1024;
const FALLBACK_DIR_TTL_MS = 5_000;
const CROSS_FILE_HEADINGS_TTL_MS = 3_000;
const CROSS_FILE_CACHE_LIMIT = 32;

const SVG_NS = "http://www.w3.org/2000/svg";
const FILE_ICON_PATHS = [
  "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z",
  "M14 3v6h6",
];

// ---------------------------------------------------------------------------
// Path normalization, relative path calculation, and link encoding
// ---------------------------------------------------------------------------

/** Normalizes slashes to `/` and removes trailing slashes (except root). */
export function normalizeSlashPath(rawPath: string): string {
  const slash = windowsToSlash(rawPath.trim());
  if (!slash) return "";
  const root = pathRoot(slash);
  if (root && (slash === root || `${slash}/` === root)) return root;
  return slash.replace(/\/+$/, "");
}

function usesCaseInsensitivePaths(path: string): boolean {
  if (IS_WINDOWS) return true;
  return /^[A-Za-z]:\//.test(path) || path.startsWith("//");
}

/** True when two file paths refer to the same file. */
export function isSameFilePath(a: string, b: string): boolean {
  const na = normalizeSlashPath(a);
  const nb = normalizeSlashPath(b);
  if (na === nb) return true;
  if (usesCaseInsensitivePaths(na) || usesCaseInsensitivePaths(nb)) {
    return na.toLowerCase() === nb.toLowerCase();
  }
  return false;
}

/** Parent directory of a file path, or null if none can be derived. */
export function parentDirOf(filePath: string): string | null {
  const norm = normalizeSlashPath(filePath);
  if (!norm) return null;
  const root = pathRoot(norm);
  if (norm === root) return root || null;
  const slash = norm.lastIndexOf("/");
  if (slash < 0) return null;
  if (root && slash < root.length) {
    return root;
  }
  return slash === 0 ? "/" : norm.slice(0, slash);
}

/**
 * Computes a `/`-separated relative path from `fromFilePath`'s directory to
 * `toFilePath`. Returns null when the two paths are on different roots
 * (e.g. different Windows drives or UNC shares).
 */
export function computeRelativePath(
  fromFilePath: string,
  toFilePath: string,
): string | null {
  const fromNorm = normalizeSlashPath(fromFilePath);
  const toNorm = normalizeSlashPath(toFilePath);
  if (!fromNorm || !toNorm) return null;

  const fromRoot = pathRoot(fromNorm);
  const toRoot = pathRoot(toNorm);
  const caseInsensitive =
    usesCaseInsensitivePaths(fromNorm) || usesCaseInsensitivePaths(toNorm);

  if (
    caseInsensitive
      ? fromRoot.toLowerCase() !== toRoot.toLowerCase()
      : fromRoot !== toRoot
  ) {
    return null;
  }

  const fromDir = parentDirOf(fromNorm);
  if (fromDir === null) return null;

  const fromDirTail = fromDir.slice(fromRoot.length);
  const toTail = toNorm.slice(toRoot.length);
  const fromSegs = fromDirTail ? fromDirTail.split("/").filter(Boolean) : [];
  const toSegs = toTail ? toTail.split("/").filter(Boolean) : [];
  if (toSegs.length === 0) return null;

  // Match shared directory prefix (never consume the target filename segment).
  const maxCommon = Math.min(fromSegs.length, toSegs.length - 1);
  let common = 0;
  while (common < maxCommon) {
    const a = fromSegs[common];
    const b = toSegs[common];
    if (caseInsensitive ? a.toLowerCase() !== b.toLowerCase() : a !== b) break;
    common++;
  }

  const upCount = fromSegs.length - common;
  const parts: string[] = [];
  for (let i = 0; i < upCount; i++) parts.push("..");
  for (let i = common; i < toSegs.length; i++) parts.push(toSegs[i]);
  return parts.join("/");
}

/**
 * Encodes a `/`-separated relative path for a Markdown link destination `[text](url)`
 * so that:
 * - normal ASCII and CJK filenames remain human-readable (`中文筆記.md`, `../notes/a.md`);
 * - whitespace and characters that break CommonMark links or `parseRelativeMarkdownLink`
 *   (`%`, `#`, `?`, `(`, `)`, `<`, `>`, `"`, `\`, `` ` ``, `[`, `]`, control chars)
 *   are percent-encoded and round-trip cleanly through `decodeURIComponent`.
 */
const ENCODE_LINK_CHAR_RE = /[\s%#?()<>"\\`[\]]/;

export function encodeMarkdownLinkPath(relPath: string): string {
  let out = "";
  for (let i = 0; i < relPath.length; i++) {
    const ch = relPath[i];
    const code = relPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || ENCODE_LINK_CHAR_RE.test(ch)) {
      out += `%${code.toString(16).toUpperCase().padStart(2, "0")}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Filters a list of paths down to `.md` / `.markdown` files supported by link navigation. */
export function filterMarkdownLinkPaths(paths: readonly string[]): string[] {
  return paths.filter((p) => LINK_MARKDOWN_FILE_RE.test(p));
}

// ---------------------------------------------------------------------------
// Context matching & exclusions
// ---------------------------------------------------------------------------

export type LinkMatchContext =
  | {
      kind: "file";
      openBracket: number;
      openParen: number;
      from: number;
      to: number;
      query: string;
      hasAngleBracket: boolean;
    }
  | {
      kind: "heading";
      openBracket: number;
      openParen: number;
      from: number;
      to: number;
      query: string;
    }
  | {
      kind: "cross-heading";
      openBracket: number;
      openParen: number;
      from: number;
      to: number;
      targetRawPath: string;
      query: string;
    };

function isEscaped(text: string, idx: number): boolean {
  let backslashes = 0;
  for (let i = idx - 1; i >= 0 && text[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/** Finds the matching unescaped `[` for a `]` at `closeBracketIdx` on `lineText`. */
function findMatchingOpenBracket(
  lineText: string,
  closeBracketIdx: number,
): number {
  let depth = 0;
  for (let i = closeBracketIdx - 1; i >= 0; i--) {
    const ch = lineText[i];
    if (ch === "]" && !isEscaped(lineText, i)) {
      depth++;
    } else if (ch === "[" && !isEscaped(lineText, i)) {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/**
 * Inspects the line around `pos` to see whether the cursor is in the destination
 * part of a Markdown link `[text](...)`. Returns null for images `![alt](...)`,
 * closed links, explicit URL schemes, and link titles.
 */
export function matchLinkContext(
  state: EditorState,
  pos: number,
): LinkMatchContext | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);

  // Scan backwards for the enclosing unescaped `(`.
  let parenDepth = 0;
  let openParenLocal = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    const ch = before[i];
    if (ch === ")" && !isEscaped(before, i)) {
      parenDepth++;
    } else if (ch === "(" && !isEscaped(before, i)) {
      if (parenDepth > 0) {
        parenDepth--;
      } else {
        openParenLocal = i;
        break;
      }
    }
  }
  if (openParenLocal < 1) return null;

  const closeBracketLocal = openParenLocal - 1;
  if (
    before[closeBracketLocal] !== "]" ||
    isEscaped(before, closeBracketLocal)
  ) {
    return null;
  }

  const openBracketLocal = findMatchingOpenBracket(before, closeBracketLocal);
  if (openBracketLocal < 0) return null;

  // Reject image links `![alt](...)` (unless `!` itself is escaped `\![text](`).
  if (
    openBracketLocal > 0 &&
    before[openBracketLocal - 1] === "!" &&
    !isEscaped(before, openBracketLocal - 1)
  ) {
    return null;
  }

  const openBracket = line.from + openBracketLocal;
  const openParen = line.from + openParenLocal;
  const destBefore = before.slice(openParenLocal + 1);

  if (LINK_TITLE_RE.test(destBefore)) return null;

  const hasAngleBracket = destBefore.startsWith("<");
  const inner = hasAngleBracket ? destBefore.slice(1) : destBefore;
  // Angle-bracket destination already closed before cursor (`<foo> bar|`).
  if (hasAngleBracket && inner.includes(">")) return null;

  const hashIdx = inner.indexOf("#");
  if (hashIdx === 0) {
    const hashPos = openParen + 1 + (hasAngleBracket ? 1 : 0);
    return {
      kind: "heading",
      openBracket,
      openParen,
      from: hashPos,
      to: pos,
      query: inner.slice(1),
    };
  }

  if (hashIdx > 0) {
    const rawPathPart = inner.slice(0, hashIdx);
    const wrappedPath = hasAngleBracket ? `<${rawPathPart}>` : rawPathPart;
    const parsed = parseRelativeMarkdownLink(wrappedPath);
    if (!parsed) return null;
    const hashPos = openParen + 1 + (hasAngleBracket ? 1 : 0) + hashIdx;
    return {
      kind: "cross-heading",
      openBracket,
      openParen,
      from: hashPos,
      to: pos,
      targetRawPath: wrappedPath,
      query: inner.slice(hashIdx + 1),
    };
  }

  // Reject explicit URL schemes (http:, https:, mailto:, etc.).
  if (EXPLICIT_SCHEME_RE.test(inner.trimStart())) return null;

  // If the user typed `<...>` (e.g. with auto-paired or manual `>`), consume the
  // trailing `>` when replacing so we never leave a stray `>`.
  const to =
    hasAngleBracket && state.sliceDoc(pos, pos + 1) === ">" ? pos + 1 : pos;

  return {
    kind: "file",
    openBracket,
    openParen,
    from: openParen + 1,
    to,
    query: inner,
    hasAngleBracket,
  };
}

/**
 * Syntax nodes where link autocomplete must never fire.
 * Note: `URL` and `Link` are intentionally omitted because an in-progress link
 * with an auto-paired `)` is parsed as a `Link` containing a `URL` node.
 */
const EXCLUDED_LINK_NODES = new Set([
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "CodeText",
  "InlineMath",
  "BlockMath",
  "Autolink",
  "HTMLBlock",
  "HTMLTag",
  "FrontMatter",
  "LinkReference",
  "Comment",
  "CommentBlock",
]);

/** True when `openParenPos` sits inside code, math, HTML, or front matter. */
export function isExcludedLinkContext(
  state: EditorState,
  openParenPos: number,
): boolean {
  const line = state.doc.lineAt(openParenPos);
  // Unclosed inline code on this line (odd number of unescaped backtick runs).
  const ticks =
    state.sliceDoc(line.from, openParenPos).replace(/\\`/g, "").match(/`+/g) ??
    [];
  if (ticks.length % 2 === 1) return true;

  // Unclosed display-math `$$` block above (bounded lookback, matches emoji.ts).
  let fences = 0;
  for (let n = line.number - 1; n >= 1 && n >= line.number - 500; n--) {
    if (state.doc.line(n).text.trim() === "$$") fences++;
  }
  if (fences % 2 === 1) return true;

  // Unclosed YAML front matter at the top of the document.
  if (
    line.number > 1 &&
    line.number <= 200 &&
    state.doc.line(1).text.trim() === "---"
  ) {
    let closed = false;
    for (let n = 2; n < line.number; n++) {
      const t = state.doc.line(n).text.trim();
      if (t === "---" || t === "...") {
        closed = true;
        break;
      }
    }
    if (!closed) return true;
  }

  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (
      let node: SyntaxNode | null = tree.resolveInner(openParenPos, side);
      node;
      node = node.parent
    ) {
      if (EXCLUDED_LINK_NODES.has(node.name)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// File search & heading search
// ---------------------------------------------------------------------------

export interface LinkFileMatch {
  path: string;
  name: string;
  relPath: string;
  relDir: string;
  encodedRelPath: string;
  nameMatches: number[];
}

export interface LinkHeadingMatch {
  heading: HeadingEntry;
  score: number;
  textMatches: number[];
}

function splitRelDir(relPath: string): string {
  const slash = relPath.lastIndexOf("/");
  return slash >= 0 ? relPath.slice(0, slash) : "";
}

function matchesRelativeDirPrefix(relPath: string, prefix: string): boolean {
  // Normalize `./` segments: `./` means same directory (no `../` and no `/`).
  const stripped = prefix.replace(/(?:^|\/)\.\//g, "/").replace(/^\/+/, "");
  if (!stripped) {
    return !relPath.includes("/");
  }
  return relPath.startsWith(stripped);
}

/**
 * Searches precomputed folder `candidates` for link targets relative to
 * `currentFilePath`. Reuses `searchQuickOpen` for fuzzy scoring and ranking
 * when a query is present, and avoids computing relative paths for all N files
 * on large folders.
 */
export function searchLinkFiles(
  candidates: readonly PreparedCandidate[],
  currentFilePath: string,
  rawQuery: string,
  folderRoot: string | null,
  limit = MAX_LINK_OPTIONS,
): LinkFileMatch[] {
  const query = rawQuery.trim();
  const prefixMatch = query ? RELATIVE_PREFIX_RE.exec(query) : null;
  const dirPrefix = prefixMatch ? prefixMatch[1] : null;
  const fuzzyQuery = prefixMatch ? prefixMatch[2].trim() : query;

  if (!fuzzyQuery) {
    const currentDir = parentDirOf(currentFilePath);
    const currentDirPrefix = currentDir
      ? currentDir.endsWith("/")
        ? currentDir
        : `${currentDir}/`
      : null;
    const caseInsensitive = usesCaseInsensitivePaths(currentFilePath);
    const currentDirPrefixCmp =
      caseInsensitive && currentDirPrefix
        ? currentDirPrefix.toLowerCase()
        : currentDirPrefix;

    const sameDir: LinkFileMatch[] = [];
    const others: LinkFileMatch[] = [];

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (isSameFilePath(cand.path, currentFilePath)) continue;

      if (dirPrefix !== null) {
        const relPath = computeRelativePath(currentFilePath, cand.path);
        if (!relPath || !matchesRelativeDirPrefix(relPath, dirPrefix)) continue;
        sameDir.push({
          path: cand.path,
          name: cand.name,
          relPath,
          relDir: splitRelDir(relPath),
          encodedRelPath: encodeMarkdownLinkPath(relPath),
          nameMatches: [],
        });
        if (sameDir.length >= limit) break;
        continue;
      }

      // Fast path for large folders (5000+ files): check whether the candidate
      // sits directly in the current file's directory with a cheap prefix check.
      const candCmp = caseInsensitive ? cand.path.toLowerCase() : cand.path;
      const isDirectSibling =
        currentDirPrefixCmp !== null &&
        candCmp.startsWith(currentDirPrefixCmp) &&
        !cand.path.includes("/", currentDirPrefixCmp.length);

      if (isDirectSibling) {
        if (sameDir.length >= limit) continue;
        const relPath = computeRelativePath(currentFilePath, cand.path);
        if (!relPath) continue;
        sameDir.push({
          path: cand.path,
          name: cand.name,
          relPath,
          relDir: splitRelDir(relPath),
          encodedRelPath: encodeMarkdownLinkPath(relPath),
          nameMatches: [],
        });
      } else if (sameDir.length + others.length < limit) {
        const relPath = computeRelativePath(currentFilePath, cand.path);
        if (!relPath) continue;
        others.push({
          path: cand.path,
          name: cand.name,
          relPath,
          relDir: splitRelDir(relPath),
          encodedRelPath: encodeMarkdownLinkPath(relPath),
          nameMatches: [],
        });
      }
    }

    const out = sameDir.concat(others);
    return out.length > limit ? out.slice(0, limit) : out;
  }

  // Fuzzy query: reuse Quick Open's precomputed bitmask + DP scorer.
  // Fetch slightly more when filtering by an explicit `./` / `../` prefix or
  // excluding the current document.
  const fetchLimit = dirPrefix !== null ? Math.max(limit * 4, 200) : limit + 1;
  const matches = searchQuickOpen(
    candidates,
    [],
    fuzzyQuery,
    folderRoot,
    fetchLimit,
  );

  const prefixed: LinkFileMatch[] = [];
  const fallback: LinkFileMatch[] = [];
  for (const m of matches) {
    if (isSameFilePath(m.path, currentFilePath)) continue;
    const relPath = computeRelativePath(currentFilePath, m.path);
    if (!relPath) continue;
    const entry: LinkFileMatch = {
      path: m.path,
      name: m.name,
      relPath,
      relDir: splitRelDir(relPath),
      encodedRelPath: encodeMarkdownLinkPath(relPath),
      nameMatches: m.nameMatches,
    };
    if (dirPrefix === null) {
      prefixed.push(entry);
      if (prefixed.length >= limit) break;
    } else if (matchesRelativeDirPrefix(relPath, dirPrefix)) {
      prefixed.push(entry);
      if (prefixed.length >= limit) break;
    } else if (fallback.length < limit) {
      fallback.push(entry);
    }
  }

  if (dirPrefix !== null && prefixed.length === 0) {
    return fallback.slice(0, limit);
  }
  return prefixed.slice(0, limit);
}

/**
 * Parses headings from a Markdown string using the exact same Lezer Markdown +
 * FrontMatter grammar and `collectDocumentHeadings` function used for the active
 * editor (guaranteeing identical slug rules and duplicate `-1`, `-2` suffixes).
 */
export function parseMarkdownHeadings(content: string): HeadingEntry[] {
  const state = EditorState.create({
    doc: content,
    extensions: [
      // Must use createMarkdownSupport(): the production build stubs out
      // lang-markdown's markdown() (see scripts/lazy-markdown-html-plugin.mjs),
      // so calling it throws at runtime even though dev and tests pass.
      createMarkdownSupport({ extensions: [frontMatterExtension] }),
    ],
  });
  return collectDocumentHeadings(state);
}

/**
 * Fuzzy-matches headings against both `heading.text` and `heading.slug`.
 * Empty query preserves document order.
 */
export function searchHeadingAnchors(
  headings: readonly HeadingEntry[],
  rawQuery: string,
  limit = MAX_LINK_OPTIONS,
): LinkHeadingMatch[] {
  const valid = headings.filter((h) => h.slug.length > 0);
  const query = rawQuery.trim();
  if (!query) {
    return valid.slice(0, limit).map((heading) => ({
      heading,
      score: 0,
      textMatches: [],
    }));
  }

  const queryLower = query.toLowerCase();
  const scored: Array<{ match: LinkHeadingMatch; order: number }> = [];

  for (let i = 0; i < valid.length; i++) {
    const heading = valid[i];
    const textHit = fuzzyScoreText(
      heading.text,
      heading.text.toLowerCase(),
      query,
      queryLower,
    );
    const slugHit = fuzzyScoreText(
      heading.slug,
      heading.slug.toLowerCase(),
      query,
      queryLower,
    );
    if (!textHit && !slugHit) continue;
    const score = Math.max(
      textHit ? textHit.score : Number.NEGATIVE_INFINITY,
      slugHit ? slugHit.score : Number.NEGATIVE_INFINITY,
    );
    scored.push({
      match: {
        heading,
        score,
        textMatches: textHit ? textHit.positions : [],
      },
      order: i,
    });
  }

  scored.sort((a, b) => b.match.score - a.match.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.match);
}

// ---------------------------------------------------------------------------
// Provider facet & caching helper
// ---------------------------------------------------------------------------

export interface LinkFolderCandidates {
  root: string | null;
  candidates: readonly PreparedCandidate[];
}

export interface LinkAutocompleteProvider {
  getFolderCandidates: (
    currentFilePath: string,
  ) => LinkFolderCandidates | Promise<LinkFolderCandidates>;
  getFileHeadings?: (
    targetPath: string,
  ) => readonly HeadingEntry[] | null | Promise<readonly HeadingEntry[] | null>;
}

export const linkAutocompleteProviderFacet = Facet.define<
  LinkAutocompleteProvider,
  LinkAutocompleteProvider | null
>({
  combine: (values) => values[values.length - 1] ?? null,
});

export interface LinkAutocompleteProviderDeps {
  getFolderState: () => { root: string | null; paths: readonly string[] };
  listMarkdownPaths: (dir: string) => Promise<{ paths: string[] }>;
  getOpenTabContent?: (path: string) => string | null;
  readFileContent: (path: string) => Promise<string | null>;
}

/**
 * Creates a cached `LinkAutocompleteProvider` wired to Kalamos's sidebar folder
 * index, parent-directory fallback listing, open tabs, and file reader.
 */
export function createLinkAutocompleteProvider(
  deps: LinkAutocompleteProviderDeps,
): LinkAutocompleteProvider & { invalidate: () => void } {
  let cachedFolderRoot: string | null = null;
  let cachedFolderPathsRef: readonly string[] | null = null;
  let cachedFolderCandidates: PreparedCandidate[] = [];

  let fallbackDir: string | null = null;
  let fallbackCandidates: PreparedCandidate[] = [];
  let fallbackLoadedAt = 0;
  let fallbackInFlight: {
    dir: string;
    promise: Promise<LinkFolderCandidates>;
  } | null = null;

  const headingCache = new Map<
    string,
    { content: string; headings: HeadingEntry[]; loadedAt: number }
  >();

  function setHeadingCache(
    key: string,
    content: string,
    headings: HeadingEntry[],
    loadedAt: number,
  ): void {
    headingCache.delete(key);
    headingCache.set(key, { content, headings, loadedAt });
    if (headingCache.size > CROSS_FILE_CACHE_LIMIT) {
      const oldest = headingCache.keys().next().value;
      if (oldest !== undefined) headingCache.delete(oldest);
    }
  }

  function getFolderCandidates(
    currentFilePath: string,
  ): LinkFolderCandidates | Promise<LinkFolderCandidates> {
    const folder = deps.getFolderState();
    if (folder.root) {
      if (
        folder.root !== cachedFolderRoot ||
        folder.paths !== cachedFolderPathsRef
      ) {
        cachedFolderRoot = folder.root;
        cachedFolderPathsRef = folder.paths;
        cachedFolderCandidates = prepareCandidates(
          filterMarkdownLinkPaths(folder.paths),
          folder.root,
        );
      }
      return { root: folder.root, candidates: cachedFolderCandidates };
    }

    // No folder open in sidebar: fall back to the current file's parent folder.
    const parentDir = parentDirOf(currentFilePath);
    if (!parentDir) {
      return { root: null, candidates: [] };
    }

    const now = Date.now();
    if (
      fallbackDir === parentDir &&
      now - fallbackLoadedAt < FALLBACK_DIR_TTL_MS
    ) {
      return { root: parentDir, candidates: fallbackCandidates };
    }

    if (fallbackInFlight && fallbackInFlight.dir === parentDir) {
      return fallbackInFlight.promise;
    }

    const promise = deps
      .listMarkdownPaths(parentDir)
      .then((res) => {
        const prepared = prepareCandidates(
          filterMarkdownLinkPaths(res.paths),
          parentDir,
        );
        fallbackDir = parentDir;
        fallbackCandidates = prepared;
        fallbackLoadedAt = Date.now();
        return { root: parentDir, candidates: prepared };
      })
      .catch(() => ({ root: parentDir, candidates: [] }))
      .finally(() => {
        if (fallbackInFlight?.promise === promise) {
          fallbackInFlight = null;
        }
      });

    fallbackInFlight = { dir: parentDir, promise };
    return promise;
  }

  function getFileHeadings(
    targetPath: string,
  ): readonly HeadingEntry[] | null | Promise<readonly HeadingEntry[] | null> {
    const key = normalizeSlashPath(targetPath);
    if (!key) return null;

    const openContent = deps.getOpenTabContent?.(key) ?? null;
    if (openContent !== null) {
      if (openContent.length > MAX_CROSS_FILE_CHARS) return null;
      const existing = headingCache.get(key);
      if (existing && existing.content === openContent) {
        return existing.headings;
      }
      const headings = parseMarkdownHeadings(openContent);
      setHeadingCache(key, openContent, headings, Date.now());
      return headings;
    }

    const now = Date.now();
    const existing = headingCache.get(key);
    if (existing && now - existing.loadedAt < CROSS_FILE_HEADINGS_TTL_MS) {
      return existing.headings;
    }

    return deps
      .readFileContent(key)
      .then((content) => {
        if (content === null || content.length > MAX_CROSS_FILE_CHARS) {
          return null;
        }
        const prev = headingCache.get(key);
        if (prev && prev.content === content) {
          setHeadingCache(key, content, prev.headings, Date.now());
          return prev.headings;
        }
        const headings = parseMarkdownHeadings(content);
        setHeadingCache(key, content, headings, Date.now());
        return headings;
      })
      .catch(() => null);
  }

  function invalidate(): void {
    fallbackLoadedAt = 0;
    headingCache.clear();
  }

  return {
    getFolderCandidates,
    getFileHeadings,
    invalidate,
  };
}

// ---------------------------------------------------------------------------
// Completion source
// ---------------------------------------------------------------------------

interface LinkCompletion extends Completion {
  linkKind: "file" | "heading";
  headingLevel?: number;
  matchRanges?: readonly number[];
}

/** Converts sorted character indices `[0, 1, 2, 5]` to CodeMirror match pairs `[0, 3, 5, 6]`. */
function indicesToMatchRanges(indices: readonly number[]): number[] {
  if (indices.length === 0) return [];
  const ranges: number[] = [];
  let start = indices[0];
  let end = start + 1;
  for (let i = 1; i < indices.length; i++) {
    const idx = indices[i];
    if (idx === end) {
      end++;
    } else if (idx > end) {
      ranges.push(start, end);
      start = idx;
      end = idx + 1;
    }
  }
  ranges.push(start, end);
  return ranges;
}

function getLinkCompletionMatch(completion: Completion): readonly number[] {
  return (completion as Partial<LinkCompletion>).matchRanges ?? [];
}

function buildHeadingResult(
  from: number,
  to: number,
  headings: readonly HeadingEntry[],
  query: string,
): CompletionResult | null {
  const matches = searchHeadingAnchors(headings, query);
  if (matches.length === 0) return null;
  const options: LinkCompletion[] = matches.map((m) => ({
    label: m.heading.text,
    detail: `#${m.heading.slug}`,
    apply: `#${m.heading.slug}`,
    type: "link-heading",
    linkKind: "heading",
    headingLevel: m.heading.level,
    matchRanges: indicesToMatchRanges(m.textMatches),
  }));
  return {
    from,
    to,
    options,
    filter: false,
    getMatch: getLinkCompletionMatch,
  };
}

function buildFileResult(
  from: number,
  to: number,
  currentFilePath: string,
  folder: LinkFolderCandidates,
  query: string,
): CompletionResult | null {
  const matches = searchLinkFiles(
    folder.candidates,
    currentFilePath,
    query,
    folder.root,
  );
  if (matches.length === 0) return null;
  const options: LinkCompletion[] = matches.map((m) => ({
    label: m.name,
    detail: m.relDir || undefined,
    apply: m.encodedRelPath,
    type: "link-file",
    linkKind: "file",
    matchRanges: indicesToMatchRanges(m.nameMatches),
  }));
  return {
    from,
    to,
    options,
    filter: false,
    getMatch: getLinkCompletionMatch,
  };
}

export function linkCompletionSource(
  context: CompletionContext,
): CompletionResult | null | Promise<CompletionResult | null> {
  if (context.view?.composing || context.view?.compositionStarted) return null;

  const match = matchLinkContext(context.state, context.pos);
  if (!match) return null;
  if (isExcludedLinkContext(context.state, match.openParen)) return null;

  if (match.kind === "heading") {
    const headings = collectDocumentHeadings(context.state);
    return buildHeadingResult(match.from, match.to, headings, match.query);
  }

  const docPath = context.state.field(imageDocPathField, false) ?? null;
  // Untitled documents have no base path, so only heading anchors are offered.
  if (!docPath) return null;

  const provider = context.state.facet(linkAutocompleteProviderFacet);
  if (!provider) return null;

  if (match.kind === "file") {
    const folderOrPromise = provider.getFolderCandidates(docPath);
    if (folderOrPromise instanceof Promise) {
      return folderOrPromise.then((folder) => {
        if (context.aborted) return null;
        return buildFileResult(
          match.from,
          match.to,
          docPath,
          folder,
          match.query,
        );
      });
    }
    return buildFileResult(
      match.from,
      match.to,
      docPath,
      folderOrPromise,
      match.query,
    );
  }

  // Cross-file heading anchor: `[text](other.md#`
  const targetPath = resolveRelativeMarkdownPath(docPath, match.targetRawPath);
  if (isSameFilePath(targetPath, docPath)) {
    const headings = collectDocumentHeadings(context.state);
    return buildHeadingResult(match.from, match.to, headings, match.query);
  }
  if (!provider.getFileHeadings) return null;

  const headingsOrPromise = provider.getFileHeadings(targetPath);
  if (headingsOrPromise instanceof Promise) {
    return headingsOrPromise.then((headings) => {
      if (context.aborted || !headings) return null;
      return buildHeadingResult(match.from, match.to, headings, match.query);
    });
  }
  if (!headingsOrPromise) return null;
  return buildHeadingResult(
    match.from,
    match.to,
    headingsOrPromise,
    match.query,
  );
}

// ---------------------------------------------------------------------------
// Popup option rendering, Tab acceptance, and theme
// ---------------------------------------------------------------------------

function createFileIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of FILE_ICON_PATHS) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

function renderLinkOptionBadge(completion: Completion): Node | null {
  const c = completion as Partial<LinkCompletion>;
  if (c.linkKind === "file") {
    const span = document.createElement("span");
    span.className = "k-link-option-icon";
    span.dataset.testid = "link-file-option";
    span.appendChild(createFileIcon());
    return span;
  }
  if (c.linkKind === "heading" && c.headingLevel) {
    const span = document.createElement("span");
    span.className = "k-link-heading-badge";
    span.dataset.testid = "link-heading-option";
    span.textContent = `H${c.headingLevel}`;
    return span;
  }
  return null;
}

const linkLanguageData = EditorState.languageData.of(() => [
  { autocomplete: linkCompletionSource },
]);

const linkAcceptKeymap = acceptCompletionOn<LinkCompletion>({
  owns: (option): option is LinkCompletion =>
    typeof (option as Partial<LinkCompletion> | undefined)?.linkKind ===
    "string",
  range: (state) => {
    const match = matchLinkContext(state, state.selection.main.head);
    if (!match || isExcludedLinkContext(state, match.openParen)) return null;
    return { from: match.from, to: match.to };
  },
  keys: ["Enter", "Tab"],
});

const linkCompletionTheme = EditorView.theme({
  ".k-link-option-icon": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1.4em",
    marginRight: "0.4em",
    color: "var(--k-text-muted)",
    verticalAlign: "-2px",
  },
  ".k-link-heading-badge": {
    display: "inline-block",
    minWidth: "1.7em",
    marginRight: "0.45em",
    padding: "0 4px",
    borderRadius: "4px",
    fontFamily: "var(--k-font-mono)",
    fontSize: "0.75em",
    fontWeight: "600",
    lineHeight: "1.4",
    textAlign: "center",
    color: "var(--k-text-muted)",
    backgroundColor: "color-mix(in srgb, var(--k-text) 9%, transparent)",
    verticalAlign: "1px",
  },
});

export const linkAutocompleteExtension: Extension = [
  linkLanguageData,
  linkAcceptKeymap,
  autocompletion({
    icons: false,
    addToOptions: [
      {
        position: 20,
        render: renderLinkOptionBadge,
      },
    ],
  }),
  linkCompletionTheme,
];
