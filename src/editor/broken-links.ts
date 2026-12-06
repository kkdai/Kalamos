/**
 * Issue #186: Broken link indicator in Live Preview.
 *
 * Detects and highlights:
 * - Relative Markdown links (`[text](other.md)`, `[text](sub/a.md#heading)`)
 *   whose target file does not exist;
 * - Heading anchors (`[text](#heading)`, `[text](other.md#heading)`) whose
 *   target heading does not exist;
 * - Local image links (`![](missing.png)`, `<img src="missing.png">`) whose
 *   target file does not exist (consistent with `images.ts` fallback display).
 *
 * Design guarantees:
 * - Shares link parsing & heading slug logic 100% with `live-preview.ts`
 *   (`classifyMarkdownLink`), `lists.ts` (`collectDocumentHeadings`,
 *   `hasHeadingSlug`, `resolveRelativeMarkdownPath`), `images.ts`
 *   (`collectImageSpecs`, `resolveImageSrc`, `effectiveImageRoot`), and
 *   `link-autocomplete.ts` (`parseMarkdownHeadings`, `isSameFilePath`).
 * - Never checks external URLs (`http:`, `https:`, `mailto:`).
 * - Untitled documents only check in-document heading anchors.
 * - Disabled automatically in Source Mode (mounted in `richPreviewExtensions`).
 * - Batched, cached, debounced, visible-range-only IPC checks; zero IPC per
 *   keystroke during normal typing.
 */

import "./broken-links.css";

import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { t } from "../i18n";
import { IS_WINDOWS } from "../platform";
import {
  brokenLinksRefreshEffect,
  collectImageSpecs,
  effectiveImageRoot,
  formatImageDisplayPath,
  imageDocPathField,
  missingImageLookupFacet,
  resolveImageSrc,
  setImageDocPathEffect,
  setImageRootSettingEffect,
} from "./images";
import {
  isSameFilePath,
  normalizeSlashPath,
  parseMarkdownHeadings,
} from "./link-autocomplete";
import {
  collectDocumentHeadings,
  type HeadingEntry,
  hasHeadingSlug,
  resolveRelativeMarkdownPath,
} from "./lists";
import {
  classifyMarkdownLink,
  expandedSpanField,
  isInlineSpanActive,
} from "./live-preview";
import { mapPosClamped } from "./positions";

export type BrokenLinkKind =
  | "missing-file"
  | "missing-heading"
  | "missing-image";

export interface BrokenLinkIssue {
  kind: BrokenLinkKind;
  /** Full syntax node range (used for hover hit-testing and tooltip anchoring). */
  nodeFrom: number;
  nodeTo: number;
  /** Inline mark range (link text range, or image source range when active). */
  from: number;
  to: number;
  /** Localized human-readable explanation. */
  reason: string;
  /** True when rendered as a replaced ImageWidget rather than an inline mark. */
  isWidget?: boolean;
}

const FILE_CACHE_LIMIT = 2_000;
const HEADING_CACHE_LIMIT = 64;
const MAX_CROSS_FILE_CHARS = 2 * 1024 * 1024;
const HEADING_READ_CONCURRENCY = 6;

export const BROKEN_LINK_TYPING_DEBOUNCE_MS = 280;
export const BROKEN_LINK_VIEW_DEBOUNCE_MS = 60;

// ---------------------------------------------------------------------------
// Path normalization & reason formatting
// ---------------------------------------------------------------------------

function normalizeCacheKey(rawPath: string): string {
  const norm = normalizeSlashPath(rawPath);
  if (!norm) return "";
  if (IS_WINDOWS || /^[A-Za-z]:\//.test(norm) || norm.startsWith("//")) {
    return norm.toLowerCase();
  }
  return norm;
}

export function formatBrokenLinkReason(
  kind: BrokenLinkKind,
  target: string,
): string {
  switch (kind) {
    case "missing-file":
      return t("editor.brokenLink.missingFile", { path: target });
    case "missing-heading":
      return t("editor.brokenLink.missingHeading", { heading: target });
    case "missing-image":
      return t("editor.brokenLink.missingImage", { path: target });
  }
}

// ---------------------------------------------------------------------------
// Provider & stale-while-revalidate cache
// ---------------------------------------------------------------------------

export interface BrokenLinksProvider {
  /** Synchronously returns cached existence (`true`/`false`), or `undefined` if unknown. */
  getCachedFileExists: (resolvedPath: string) => boolean | undefined;
  /** True when the path is uncached or stale and not currently in-flight. */
  needsFileCheck: (resolvedPath: string) => boolean;
  /**
   * Synchronously returns cached heading slugs for `resolvedPath`, `null` when
   * unreadable/too large, or `undefined` when not yet loaded. Reads live open
   * tab content synchronously when available.
   */
  getCachedFileHeadingSlugs: (
    resolvedPath: string,
  ) => ReadonlySet<string> | null | undefined;
  /** True when cross-file headings need an async disk read. */
  needsHeadingsLoad: (resolvedPath: string) => boolean;
  /** Batch-checks file readability in a single IPC call. Resolves to true if cache changed. */
  checkFiles: (resolvedPaths: readonly string[]) => Promise<boolean>;
  /** Loads cross-file headings for existing files. Resolves to true if cache changed. */
  loadFileHeadings: (resolvedPaths: readonly string[]) => Promise<boolean>;
  /** Subscribe to invalidation events (fs changes, window focus, saves, renames, trash). */
  subscribe: (listener: () => void) => () => void;
  /** Mark all or specific cached paths stale and notify active views to re-check. */
  invalidate: (changedPaths?: readonly string[]) => void;
}

export const brokenLinksProviderFacet = Facet.define<
  BrokenLinksProvider,
  BrokenLinksProvider | null
>({
  combine: (values) => values[values.length - 1] ?? null,
});

export interface BrokenLinksProviderDeps {
  checkFilesReadable: (paths: string[]) => Promise<boolean[]>;
  getOpenTabContent?: (path: string) => string | null;
  readFileContent: (path: string) => Promise<string | null>;
}

interface FileExistsEntry {
  exists: boolean;
  generation: number;
}

type FileHeadingsEntry =
  | {
      unreadable: false;
      content: string;
      slugs: Set<string>;
      headings: HeadingEntry[];
      generation: number;
    }
  | {
      unreadable: true;
      generation: number;
    };

function slugsFromHeadings(headings: readonly HeadingEntry[]): Set<string> {
  const slugs = new Set<string>();
  for (const h of headings) {
    if (h.slug) slugs.add(h.slug);
  }
  return slugs;
}

function setLru<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function isKeyAffected(cachedKey: string, changedKey: string): boolean {
  if (!changedKey) return false;
  if (cachedKey === changedKey) return true;
  if (changedKey === "/") return true;
  return cachedKey.startsWith(`${changedKey}/`);
}

export function createBrokenLinksProvider(
  deps: BrokenLinksProviderDeps,
): BrokenLinksProvider {
  const fileExistsCache = new Map<string, FileExistsEntry>();
  const fileHeadingsCache = new Map<string, FileHeadingsEntry>();
  const inFlightFiles = new Set<string>();
  const inFlightHeadings = new Set<string>();
  const listeners = new Set<() => void>();
  let generation = 1;

  function getCachedFileExists(resolvedPath: string): boolean | undefined {
    const key = normalizeCacheKey(resolvedPath);
    if (!key) return undefined;
    return fileExistsCache.get(key)?.exists;
  }

  function needsFileCheck(resolvedPath: string): boolean {
    const key = normalizeCacheKey(resolvedPath);
    if (!key || inFlightFiles.has(key)) return false;
    const entry = fileExistsCache.get(key);
    return !entry || entry.generation < generation;
  }

  function getCachedFileHeadingSlugs(
    resolvedPath: string,
  ): ReadonlySet<string> | null | undefined {
    const key = normalizeCacheKey(resolvedPath);
    if (!key) return null;

    const openContent = deps.getOpenTabContent?.(resolvedPath) ?? null;
    if (openContent !== null) {
      if (openContent.length > MAX_CROSS_FILE_CHARS) return null;
      const existing = fileHeadingsCache.get(key);
      if (
        existing &&
        !existing.unreadable &&
        existing.content === openContent
      ) {
        return existing.slugs;
      }
      const headings = parseMarkdownHeadings(openContent);
      const slugs = slugsFromHeadings(headings);
      setLru(
        fileHeadingsCache,
        key,
        {
          unreadable: false,
          content: openContent,
          slugs,
          headings,
          generation,
        },
        HEADING_CACHE_LIMIT,
      );
      return slugs;
    }

    const existing = fileHeadingsCache.get(key);
    if (!existing) return undefined;
    return existing.unreadable ? null : existing.slugs;
  }

  function needsHeadingsLoad(resolvedPath: string): boolean {
    const key = normalizeCacheKey(resolvedPath);
    if (!key || inFlightHeadings.has(key)) return false;
    if ((deps.getOpenTabContent?.(resolvedPath) ?? null) !== null) return false;
    const existsEntry = fileExistsCache.get(key);
    if (!existsEntry?.exists) return false;
    const headingEntry = fileHeadingsCache.get(key);
    return !headingEntry || headingEntry.generation < generation;
  }

  async function checkFiles(
    resolvedPaths: readonly string[],
  ): Promise<boolean> {
    const uniquePaths: string[] = [];
    const uniqueKeys: string[] = [];
    const seen = new Set<string>();

    for (const raw of resolvedPaths) {
      const key = normalizeCacheKey(raw);
      if (!key || seen.has(key) || inFlightFiles.has(key)) continue;
      const entry = fileExistsCache.get(key);
      if (entry && entry.generation >= generation) continue;
      seen.add(key);
      uniqueKeys.push(key);
      uniquePaths.push(normalizeSlashPath(raw));
    }

    if (uniquePaths.length === 0) return false;

    const checkGen = generation;
    for (const key of uniqueKeys) inFlightFiles.add(key);

    let results: boolean[];
    try {
      results = await deps.checkFilesReadable(uniquePaths);
    } catch {
      return false;
    } finally {
      for (const key of uniqueKeys) inFlightFiles.delete(key);
    }

    let changed = false;
    for (let i = 0; i < uniqueKeys.length; i++) {
      const key = uniqueKeys[i];
      const exists = Boolean(results[i]);
      const prev = fileExistsCache.get(key);
      if (!prev || prev.exists !== exists) {
        changed = true;
      }
      setLru(
        fileExistsCache,
        key,
        { exists, generation: checkGen },
        FILE_CACHE_LIMIT,
      );
      if (!exists) {
        fileHeadingsCache.delete(key);
      }
    }
    return changed;
  }

  async function loadFileHeadings(
    resolvedPaths: readonly string[],
  ): Promise<boolean> {
    const queue: Array<{ key: string; path: string }> = [];
    const seen = new Set<string>();

    for (const raw of resolvedPaths) {
      const key = normalizeCacheKey(raw);
      if (!key || seen.has(key) || !needsHeadingsLoad(raw)) continue;
      seen.add(key);
      queue.push({ key, path: normalizeSlashPath(raw) });
    }

    if (queue.length === 0) return false;

    const loadGen = generation;
    for (const item of queue) inFlightHeadings.add(item.key);

    let changed = false;
    let cursor = 0;

    async function worker(): Promise<void> {
      while (cursor < queue.length) {
        const item = queue[cursor++];
        try {
          const content = await deps.readFileContent(item.path);
          if (content === null || content.length > MAX_CROSS_FILE_CHARS) {
            const prev = fileHeadingsCache.get(item.key);
            if (!prev?.unreadable) changed = true;
            setLru(
              fileHeadingsCache,
              item.key,
              { unreadable: true, generation: loadGen },
              HEADING_CACHE_LIMIT,
            );
            continue;
          }
          const prev = fileHeadingsCache.get(item.key);
          if (prev && !prev.unreadable && prev.content === content) {
            prev.generation = loadGen;
            continue;
          }
          const headings = parseMarkdownHeadings(content);
          const slugs = slugsFromHeadings(headings);
          setLru(
            fileHeadingsCache,
            item.key,
            {
              unreadable: false,
              content,
              slugs,
              headings,
              generation: loadGen,
            },
            HEADING_CACHE_LIMIT,
          );
          changed = true;
        } catch {
          // Transient read error: leave existing cache untouched.
        } finally {
          inFlightHeadings.delete(item.key);
        }
      }
    }

    const workers: Promise<void>[] = [];
    const count = Math.min(HEADING_READ_CONCURRENCY, queue.length);
    for (let i = 0; i < count; i++) workers.push(worker());
    await Promise.all(workers);

    return changed;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function invalidate(changedPaths?: readonly string[]): void {
    if (!changedPaths || changedPaths.length === 0) {
      generation++;
    } else {
      const changedKeys = changedPaths
        .map((p) => normalizeCacheKey(p))
        .filter((k) => k.length > 0);
      if (changedKeys.length === 0) {
        generation++;
      } else {
        for (const [cachedKey, entry] of fileExistsCache) {
          if (changedKeys.some((ck) => isKeyAffected(cachedKey, ck))) {
            entry.generation = 0;
          }
        }
        for (const [cachedKey, entry] of fileHeadingsCache) {
          if (changedKeys.some((ck) => isKeyAffected(cachedKey, ck))) {
            entry.generation = 0;
          }
        }
      }
    }
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber failures.
      }
    }
  }

  return {
    getCachedFileExists,
    needsFileCheck,
    getCachedFileHeadingSlugs,
    needsHeadingsLoad,
    checkFiles,
    loadFileHeadings,
    subscribe,
    invalidate,
  };
}

// ---------------------------------------------------------------------------
// Document heading slug cache (O(1) on non-heading edits)
// ---------------------------------------------------------------------------

interface HeadingSlugsFieldValue {
  slugs: ReadonlySet<string>;
  parsedTo: number;
  dirty: boolean;
}

const HEADING_TRIGGER_LINE_RE = /^\s{0,3}(?:#|```|~~~|===+\s*$|---+\s*$)/;
const HEADING_AFFECTING_NODES = new Set([
  "ATXHeading1",
  "ATXHeading2",
  "ATXHeading3",
  "ATXHeading4",
  "ATXHeading5",
  "ATXHeading6",
  "SetextHeading1",
  "SetextHeading2",
  "FencedCode",
  "CodeBlock",
  "FrontMatter",
  "HTMLBlock",
]);

function isPosInHeadingAffectingNode(state: EditorState, pos: number): boolean {
  const clamped = Math.max(0, Math.min(pos, state.doc.length));
  const tree = syntaxTree(state);
  for (
    let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(
      clamped,
      1,
    );
    n;
    n = n.parent
  ) {
    if (HEADING_AFFECTING_NODES.has(n.name)) return true;
  }
  return false;
}

function linesCouldAffectHeadings(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  const doc = state.doc;
  const startLine = doc.lineAt(Math.max(0, Math.min(from, doc.length)));
  const endLine = doc.lineAt(Math.max(0, Math.min(to, doc.length)));
  // Include +1 line after endLine to detect Setext underlines (`===` / `---`).
  const lastNum = Math.min(doc.lines, endLine.number + 1);
  for (let n = startLine.number; n <= lastNum; n++) {
    const line = doc.line(n);
    if (HEADING_TRIGGER_LINE_RE.test(line.text)) return true;
    if (isPosInHeadingAffectingNode(state, line.from)) return true;
  }
  return false;
}

function changeCouldAffectHeadings(tr: Transaction): boolean {
  let affected = false;
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (affected) return;
    if (
      tr.startState.doc.lineAt(fromA).number !==
        tr.startState.doc.lineAt(toA).number ||
      tr.state.doc.lineAt(fromB).number !== tr.state.doc.lineAt(toB).number
    ) {
      // Multi-line insert/delete can join or split heading / setext lines.
      affected = true;
      return;
    }
    if (
      linesCouldAffectHeadings(tr.startState, fromA, toA) ||
      linesCouldAffectHeadings(tr.state, fromB, toB)
    ) {
      affected = true;
    }
  });
  return affected;
}

function computeHeadingSlugs(state: EditorState): HeadingSlugsFieldValue {
  const headings = collectDocumentHeadings(state);
  return {
    slugs: slugsFromHeadings(headings),
    parsedTo: syntaxTree(state).length,
    dirty: false,
  };
}

export const headingSlugsField = StateField.define<HeadingSlugsFieldValue>({
  create: computeHeadingSlugs,
  update(value, tr) {
    if (tr.isUserEvent("input.type.compose")) {
      return {
        slugs: value.slugs,
        parsedTo: mapPosClamped(tr.changes, value.parsedTo, 1),
        dirty: value.dirty || (tr.docChanged && changeCouldAffectHeadings(tr)),
      };
    }
    const grown =
      syntaxTree(tr.state).length >
      mapPosClamped(tr.changes, value.parsedTo, 1);
    if (
      value.dirty ||
      grown ||
      tr.reconfigured ||
      (tr.docChanged && changeCouldAffectHeadings(tr))
    ) {
      return computeHeadingSlugs(tr.state);
    }
    if (!tr.docChanged) return value;
    return {
      slugs: value.slugs,
      parsedTo: mapPosClamped(tr.changes, value.parsedTo, 1),
      dirty: false,
    };
  },
});

function getDocHeadingSlugs(state: EditorState): ReadonlySet<string> {
  const fieldVal = state.field(headingSlugsField, false);
  if (fieldVal) return fieldVal.slugs;
  return slugsFromHeadings(collectDocumentHeadings(state));
}

// ---------------------------------------------------------------------------
// Visible-range link & image inspection
// ---------------------------------------------------------------------------

export interface VisibleBrokenLinkScan {
  issues: BrokenLinkIssue[];
  uncachedFiles: string[];
  uncachedHeadings: string[];
}

export function collectVisibleBrokenLinks(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  provider: BrokenLinksProvider | null,
): VisibleBrokenLinkScan {
  const tree = syntaxTree(state);
  const docPath = state.field(imageDocPathField, false) ?? null;
  const docSlugs = getDocHeadingSlugs(state);
  const issues: BrokenLinkIssue[] = [];
  const uncachedFiles: string[] = [];
  const uncachedHeadings: string[] = [];
  const seenNodes = new Set<string>();

  // 1. Markdown inline links (`Link` nodes)
  for (const range of ranges) {
    if (range.from >= range.to) continue;
    tree.iterate({
      from: range.from,
      to: range.to,
      enter: (nodeRef) => {
        if (nodeRef.name !== "Link") return;
        const key = `Link:${nodeRef.from}:${nodeRef.to}`;
        if (seenNodes.has(key)) return false;
        seenNodes.add(key);

        const node = nodeRef.node;
        const urlNode = node.getChild("URL");
        const linkMarks = node.getChildren("LinkMark");
        if (!urlNode || linkMarks.length < 2) return false;

        const openBracket = linkMarks[0];
        const closeBracket = linkMarks[1];
        const markFrom = openBracket.to;
        const markTo = closeBracket.from;
        if (markTo <= markFrom) return false;

        const rawUrl = state.sliceDoc(urlNode.from, urlNode.to);
        const classified = classifyMarkdownLink(rawUrl);

        if (classified.kind === "anchor") {
          if (!classified.rawSlug.trim()) return false;
          if (!hasHeadingSlug(docSlugs, classified.rawSlug)) {
            issues.push({
              kind: "missing-heading",
              nodeFrom: nodeRef.from,
              nodeTo: nodeRef.to,
              from: markFrom,
              to: markTo,
              reason: formatBrokenLinkReason(
                "missing-heading",
                classified.displaySlug,
              ),
            });
          }
          return false;
        }

        if (classified.kind === "relative-markdown") {
          // Untitled documents only check in-document heading anchors.
          if (docPath === null) return false;

          const resolvedPath = resolveRelativeMarkdownPath(
            docPath,
            classified.pathPart,
          );

          // Self-link (`[text](self.md#heading)`): check current document headings directly.
          if (isSameFilePath(resolvedPath, docPath)) {
            if (
              classified.slugPart !== null &&
              !hasHeadingSlug(docSlugs, classified.slugPart)
            ) {
              issues.push({
                kind: "missing-heading",
                nodeFrom: nodeRef.from,
                nodeTo: nodeRef.to,
                from: markFrom,
                to: markTo,
                reason: formatBrokenLinkReason(
                  "missing-heading",
                  classified.displaySlug ?? classified.slugPart,
                ),
              });
            }
            return false;
          }

          if (!provider) return false;

          const exists = provider.getCachedFileExists(resolvedPath);
          if (provider.needsFileCheck(resolvedPath)) {
            uncachedFiles.push(resolvedPath);
          }

          if (exists === false) {
            issues.push({
              kind: "missing-file",
              nodeFrom: nodeRef.from,
              nodeTo: nodeRef.to,
              from: markFrom,
              to: markTo,
              reason: formatBrokenLinkReason(
                "missing-file",
                classified.pathPart,
              ),
            });
            return false;
          }

          if (exists === true && classified.slugPart !== null) {
            const targetSlugs =
              provider.getCachedFileHeadingSlugs(resolvedPath);
            if (provider.needsHeadingsLoad(resolvedPath)) {
              uncachedHeadings.push(resolvedPath);
            }
            if (
              targetSlugs !== undefined &&
              targetSlugs !== null &&
              !hasHeadingSlug(targetSlugs, classified.slugPart)
            ) {
              issues.push({
                kind: "missing-heading",
                nodeFrom: nodeRef.from,
                nodeTo: nodeRef.to,
                from: markFrom,
                to: markTo,
                reason: formatBrokenLinkReason(
                  "missing-heading",
                  classified.displaySlug ?? classified.slugPart,
                ),
              });
            }
          }
          return false;
        }

        return false;
      },
    });
  }

  // 2. Local images (`![alt](...)` and `<img src="...">`), skipped for untitled documents.
  if (docPath !== null && provider) {
    const root = effectiveImageRoot(state);
    for (const spec of collectImageSpecs(state, ranges)) {
      const resolved = resolveImageSrc(spec.src, docPath, (p) => p, root);
      if (resolved.kind !== "local") continue;

      const exists = provider.getCachedFileExists(resolved.path);
      if (provider.needsFileCheck(resolved.path)) {
        uncachedFiles.push(resolved.path);
      }

      if (exists === false) {
        const displayPath = formatImageDisplayPath(spec.src);
        const active = isInlineSpanActive(state, spec.from, spec.to);
        issues.push({
          kind: "missing-image",
          nodeFrom: spec.from,
          nodeTo: spec.to,
          from: spec.from,
          to: spec.to,
          reason: formatBrokenLinkReason("missing-image", displayPath),
          isWidget: !active,
        });
      }
    }
  }

  return { issues, uncachedFiles, uncachedHeadings };
}

function buildDecorationsFromIssues(
  issues: readonly BrokenLinkIssue[],
): DecorationSet {
  const ranges: Array<Range<Decoration>> = [];
  for (const issue of issues) {
    // Replaced ImageWidgets render their own broken-image box via `missingImageLookupFacet`.
    if (issue.isWidget) continue;
    if (issue.from >= issue.to) continue;
    ranges.push(
      Decoration.mark({
        class: "k-link-broken",
        attributes: {
          "data-broken-link": issue.kind,
          "data-broken-reason": issue.reason,
          "aria-invalid": "true",
          "aria-description": issue.reason,
        },
      }).range(issue.from, issue.to),
    );
  }
  return Decoration.set(ranges, true);
}

// ---------------------------------------------------------------------------
// ViewPlugin + Hover tooltip + Missing image lookup
// ---------------------------------------------------------------------------

function hasRelevantEffect(update: ViewUpdate): boolean {
  return update.transactions.some((tr) =>
    tr.effects.some(
      (e) =>
        e.is(setImageDocPathEffect) ||
        e.is(setImageRootSettingEffect) ||
        e.is(brokenLinksRefreshEffect),
    ),
  );
}

const SVG_NS = "http://www.w3.org/2000/svg";

function createTooltipWarningIcon(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("k-broken-link-tooltip-icon");
  const circle = doc.createElementNS(SVG_NS, "circle");
  circle.setAttribute("cx", "12");
  circle.setAttribute("cy", "12");
  circle.setAttribute("r", "10");
  const line1 = doc.createElementNS(SVG_NS, "line");
  line1.setAttribute("x1", "12");
  line1.setAttribute("y1", "8");
  line1.setAttribute("x2", "12");
  line1.setAttribute("y2", "12");
  const line2 = doc.createElementNS(SVG_NS, "line");
  line2.setAttribute("x1", "12");
  line2.setAttribute("y1", "16");
  line2.setAttribute("x2", "12.01");
  line2.setAttribute("y2", "16");
  svg.append(circle, line1, line2);
  return svg;
}

export function findBrokenLinkAt(
  state: EditorState,
  pos: number,
  side: -1 | 1 = 1,
): BrokenLinkIssue | null {
  const line = state.doc.lineAt(Math.max(0, Math.min(pos, state.doc.length)));
  const provider = state.facet(brokenLinksProviderFacet);
  const { issues } = collectVisibleBrokenLinks(
    state,
    [{ from: line.from, to: line.to }],
    provider,
  );
  for (const issue of issues) {
    if (issue.isWidget) {
      if (pos >= issue.nodeFrom && pos <= issue.nodeTo) return issue;
    } else if (
      side > 0
        ? pos >= issue.nodeFrom && pos < issue.nodeTo
        : pos > issue.nodeFrom && pos <= issue.nodeTo
    ) {
      return issue;
    }
  }
  for (const issue of issues) {
    if (pos >= issue.nodeFrom && pos <= issue.nodeTo) return issue;
  }
  return null;
}

interface BrokenLinkTooltipState {
  pos: number;
  end: number;
  kind: BrokenLinkKind;
  reason: string;
}

const setBrokenLinkTooltipEffect =
  StateEffect.define<BrokenLinkTooltipState | null>();

function buildBrokenLinkTooltip(info: BrokenLinkTooltipState): Tooltip {
  return {
    pos: info.pos,
    end: info.end,
    above: true,
    create: (view) => {
      const doc = view.dom.ownerDocument;
      const dom = doc.createElement("div");
      dom.className = "k-broken-link-tooltip";
      dom.dataset.testid = "broken-link-tooltip";
      dom.dataset.brokenLink = info.kind;
      dom.setAttribute("role", "tooltip");
      dom.append(
        createTooltipWarningIcon(doc),
        doc.createTextNode(info.reason),
      );
      return { dom };
    },
  };
}

const brokenLinkTooltipField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged) return null;
    for (const effect of tr.effects) {
      if (effect.is(setBrokenLinkTooltipEffect)) {
        return effect.value ? buildBrokenLinkTooltip(effect.value) : null;
      }
      if (effect.is(brokenLinksRefreshEffect)) {
        return null;
      }
    }
    return value;
  },
  provide: (field) => showTooltip.from(field),
});

const BROKEN_LINK_HOVER_DELAY_MS = 180;

function findBrokenElFromEventTarget(
  contentDOM: HTMLElement,
  target: EventTarget | null,
): HTMLElement | null {
  if (!(target instanceof Node)) return null;
  const el = target instanceof Element ? target : target.parentElement;
  if (!el) return null;
  const match = el.closest<HTMLElement>("[data-broken-link]");
  if (!match || !contentDOM.contains(match)) return null;
  return match;
}

function tooltipStateFromBrokenEl(
  view: EditorView,
  brokenEl: HTMLElement,
): BrokenLinkTooltipState | null {
  const kind = brokenEl.dataset.brokenLink as BrokenLinkKind | undefined;
  const reason = brokenEl.dataset.brokenReason;
  if (!kind || !reason) return null;
  let pos: number;
  try {
    pos = view.posAtDOM(brokenEl);
  } catch {
    return null;
  }
  const hit = findBrokenLinkAt(view.state, pos, 1);
  if (hit) {
    return {
      pos: hit.from,
      end: hit.to,
      kind: hit.kind,
      reason: hit.reason,
    };
  }
  const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
  return { pos: clamped, end: clamped, kind, reason };
}

/**
 * Custom hover controller using CodeMirror's `showTooltip` facet.
 * Unlike `hoverTooltip()`, which rejects mouse coordinates further than
 * `defaultCharacterWidth` (~8px) from a glyph's left edge (breaking hover over
 * wide CJK characters), this hit-tests `[data-broken-link]` elements directly.
 */
export const brokenLinkTooltip = [
  brokenLinkTooltipField,
  ViewPlugin.fromClass(
    class {
      private hoverTimer: ReturnType<typeof setTimeout> | null = null;
      private pendingEl: HTMLElement | null = null;
      private activeEl: HTMLElement | null = null;
      private destroyed = false;
      private readonly onMouseMove: (event: MouseEvent) => void;
      private readonly onMouseLeave: (event: MouseEvent) => void;

      constructor(private view: EditorView) {
        // Attach directly on `view.dom` (like CodeMirror's HoverPlugin) so hover
        // also works over `ImageWidget` elements whose `ignoreEvent()` returns true.
        this.onMouseMove = (event) => this.handleMouseMove(event);
        this.onMouseLeave = (event) => this.handleMouseLeave(event);
        view.dom.addEventListener("mousemove", this.onMouseMove);
        view.dom.addEventListener("mouseleave", this.onMouseLeave);
      }

      private clearTimer(): void {
        if (this.hoverTimer !== null) {
          clearTimeout(this.hoverTimer);
          this.hoverTimer = null;
        }
        this.pendingEl = null;
      }

      private hide(): void {
        this.clearTimer();
        if (
          this.activeEl !== null ||
          this.view.state.field(brokenLinkTooltipField, false)
        ) {
          this.activeEl = null;
          if (!this.destroyed) {
            try {
              this.view.dispatch({
                effects: setBrokenLinkTooltipEffect.of(null),
              });
            } catch {
              // view destroyed
            }
          }
        }
      }

      private showForEl(el: HTMLElement): void {
        if (this.destroyed || !this.view.contentDOM.contains(el)) return;
        const next = tooltipStateFromBrokenEl(this.view, el);
        if (!next) {
          this.hide();
          return;
        }
        this.activeEl = el;
        try {
          this.view.dispatch({
            effects: setBrokenLinkTooltipEffect.of(next),
          });
        } catch {
          // view destroyed
        }
      }

      private handleMouseMove(event: MouseEvent): void {
        if (this.destroyed) return;
        const brokenEl = findBrokenElFromEventTarget(
          this.view.contentDOM,
          event.target,
        );
        if (!brokenEl) {
          // Keep tooltip open if pointer moved onto the tooltip itself.
          if (
            event.target instanceof Element &&
            event.target.closest(".k-broken-link-tooltip")
          ) {
            return;
          }
          this.hide();
          return;
        }
        if (brokenEl === this.activeEl) return;
        if (brokenEl === this.pendingEl) return;

        this.clearTimer();
        this.pendingEl = brokenEl;
        const delay = this.activeEl !== null ? 40 : BROKEN_LINK_HOVER_DELAY_MS;
        this.hoverTimer = setTimeout(() => {
          this.hoverTimer = null;
          const target = this.pendingEl;
          this.pendingEl = null;
          if (target) this.showForEl(target);
        }, delay);
      }

      private handleMouseLeave(event: MouseEvent): void {
        if (
          event.relatedTarget instanceof Element &&
          event.relatedTarget.closest(".k-broken-link-tooltip")
        ) {
          return;
        }
        this.hide();
      }

      destroy(): void {
        this.destroyed = true;
        this.clearTimer();
        this.view.dom.removeEventListener("mousemove", this.onMouseMove);
        this.view.dom.removeEventListener("mouseleave", this.onMouseLeave);
      }
    },
  ),
];

const missingImageLookupExtension = missingImageLookupFacet.of(
  (state, resolvedPath, rawSrc) => {
    const provider = state.facet(brokenLinksProviderFacet);
    if (!provider) return null;
    if (provider.getCachedFileExists(resolvedPath) !== false) return null;
    return formatBrokenLinkReason(
      "missing-image",
      formatImageDisplayPath(rawSrc),
    );
  },
);

export const brokenLinksPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    isComposing = false;
    private destroyed = false;
    private checkTimer: ReturnType<typeof setTimeout> | null = null;
    private provider: BrokenLinksProvider | null = null;
    private unsubscribe: (() => void) | null = null;
    private view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      this.decorations = Decoration.none;
      this.syncProvider(view.state.facet(brokenLinksProviderFacet));
      this.rebuild(BROKEN_LINK_VIEW_DEBOUNCE_MS);
    }

    private syncProvider(next: BrokenLinksProvider | null): void {
      if (this.provider === next) return;
      this.unsubscribe?.();
      this.unsubscribe = null;
      this.provider = next;
      if (next) {
        this.unsubscribe = next.subscribe(() => {
          if (this.destroyed) return;
          this.scheduleCheck(BROKEN_LINK_VIEW_DEBOUNCE_MS);
        });
      }
    }

    private visibleRanges(): readonly { from: number; to: number }[] {
      return this.view.visibleRanges.length > 0
        ? this.view.visibleRanges
        : [this.view.viewport];
    }

    private rebuild(debounceMs: number): void {
      const scan = collectVisibleBrokenLinks(
        this.view.state,
        this.visibleRanges(),
        this.provider,
      );
      this.decorations = buildDecorationsFromIssues(scan.issues);
      if (
        this.provider &&
        (scan.uncachedFiles.length > 0 || scan.uncachedHeadings.length > 0)
      ) {
        this.scheduleCheck(debounceMs);
      }
    }

    private scheduleCheck(delayMs: number): void {
      if (this.destroyed || !this.provider) return;
      if (this.checkTimer !== null) {
        clearTimeout(this.checkTimer);
      }
      this.checkTimer = setTimeout(() => {
        this.checkTimer = null;
        void this.runAsyncChecks();
      }, delayMs);
    }

    private async runAsyncChecks(): Promise<void> {
      if (this.destroyed || !this.provider) return;
      if (this.isComposing || this.view.composing) {
        this.scheduleCheck(BROKEN_LINK_TYPING_DEBOUNCE_MS);
        return;
      }

      const provider = this.provider;
      const scan = collectVisibleBrokenLinks(
        this.view.state,
        this.visibleRanges(),
        provider,
      );

      let updated = false;
      if (scan.uncachedFiles.length > 0) {
        const filesChanged = await provider.checkFiles(scan.uncachedFiles);
        if (this.destroyed) return;
        if (filesChanged) updated = true;
      }

      // Re-scan after file existence resolves so newly confirmed-existing files
      // with `#slug` fragments get their headings loaded in the same pass.
      const afterFiles = collectVisibleBrokenLinks(
        this.view.state,
        this.visibleRanges(),
        provider,
      );
      if (afterFiles.uncachedHeadings.length > 0) {
        const headingsChanged = await provider.loadFileHeadings(
          afterFiles.uncachedHeadings,
        );
        if (this.destroyed) return;
        if (headingsChanged) updated = true;
      }

      if (updated && !this.destroyed) {
        try {
          this.view.dispatch({ effects: brokenLinksRefreshEffect.of(null) });
        } catch {
          // View was destroyed before dispatch.
        }
      }
    }

    update(update: ViewUpdate): void {
      this.syncProvider(update.state.facet(brokenLinksProviderFacet));
      if (this.isComposing || update.view.composing) {
        if (update.docChanged) {
          this.decorations = this.decorations.map(update.changes);
        }
        return;
      }

      const relevantEffect = hasRelevantEffect(update);
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        relevantEffect ||
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        update.startState.field(headingSlugsField, false) !==
          update.state.field(headingSlugsField, false) ||
        update.startState.field(expandedSpanField, false) !==
          update.state.field(expandedSpanField, false) ||
        update.transactions.some((tr) => tr.reconfigured)
      ) {
        const delayMs =
          update.docChanged && !relevantEffect
            ? BROKEN_LINK_TYPING_DEBOUNCE_MS
            : BROKEN_LINK_VIEW_DEBOUNCE_MS;
        this.rebuild(delayMs);
      }
    }

    destroy(): void {
      this.destroyed = true;
      if (this.checkTimer !== null) {
        clearTimeout(this.checkTimer);
        this.checkTimer = null;
      }
      this.unsubscribe?.();
      this.unsubscribe = null;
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
        queueMicrotask(() => {
          if (this.isComposing || view.composing) return;
          try {
            view.dispatch({ effects: brokenLinksRefreshEffect.of(null) });
          } catch {
            // view destroyed
          }
        });
      },
    },
  },
);

export const brokenLinksExtension: Extension = [
  headingSlugsField,
  missingImageLookupExtension,
  brokenLinksPlugin,
  brokenLinkTooltip,
];
