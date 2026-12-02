/**
 * #81 A: pure helpers for the document tabs (naming, collision labels,
 * keyboard cycling, which tab becomes active after a close, reordering).
 */
import { t } from "../i18n";
import type { SavedTab } from "../ipc";
import {
  IS_WINDOWS,
  isMarkdownFilePath,
  MARKDOWN_EXTENSIONS,
} from "../platform";

export { MARKDOWN_EXTENSIONS };

/** Only later untitled tabs have a number in their label. */
export function untitledLabel(n: number): string {
  return n <= 1
    ? t("tabs.untitled")
    : t("tabs.untitledNumbered", { number: n });
}

/** The lowest positive number no open untitled tab uses. */
export function nextUntitledNumber(used: Iterable<number>): number {
  const taken = new Set(used);
  let n = 1;
  while (taken.has(n)) n++;
  return n;
}

export interface TabNameInput {
  id: string;
  /** null = untitled. */
  path: string | null;
  /** Used while the tab is untitled. */
  untitledNumber: number;
  /** Optional custom display title while untitled (e.g. welcome document). */
  customLabel?: string;
}

function splitPath(path: string): string[] {
  return path.split(/[\\/]/).filter((part) => part.length > 0);
}

export function baseNameOf(path: string): string {
  const parts = splitPath(path);
  return parts[parts.length - 1] ?? path;
}

export interface TabLabelsOptions {
  /** Path separator used when showing parent folders (defaults to `\` on Windows, `/` elsewhere). */
  separator?: string;
}

/**
 * Tab labels keyed by tab id. Saved tabs show their file name; when two open
 * files share a name, each also shows as many parent folders as it takes to
 * tell them apart, e.g. 「README.md — docs」 (or 「README.md — x\docs」 on Windows).
 */
export function tabLabels(
  tabs: TabNameInput[],
  options?: TabLabelsOptions,
): Map<string, string> {
  const sep = options?.separator ?? (IS_WINDOWS ? "\\" : "/");
  const labels = new Map<string, string>();
  const byName = new Map<string, TabNameInput[]>();
  for (const tab of tabs) {
    if (tab.path === null) {
      labels.set(tab.id, tab.customLabel ?? untitledLabel(tab.untitledNumber));
      continue;
    }
    const name = baseNameOf(tab.path);
    const group = byName.get(name);
    if (group) group.push(tab);
    else byName.set(name, [tab]);
  }
  for (const [name, group] of byName) {
    const distinctPaths = new Set(group.map((t) => t.path));
    if (distinctPaths.size < 2) {
      for (const tab of group) labels.set(tab.id, name);
      continue;
    }
    const parents = new Map(
      group.map((t) => [t.id, splitPath(t.path!).slice(0, -1)]),
    );
    const maxDepth = Math.max(...[...parents.values()].map((p) => p.length));
    const suffix = (dirs: string[], depth: number) =>
      dirs.slice(Math.max(0, dirs.length - depth)).join(sep);
    for (const tab of group) {
      const dirs = parents.get(tab.id)!;
      let depth = 1;
      // Grow until no other path in the group shares this suffix.
      while (
        depth < maxDepth &&
        group.some(
          (other) =>
            other.path !== tab.path &&
            suffix(parents.get(other.id)!, depth) === suffix(dirs, depth),
        )
      ) {
        depth++;
      }
      const where = suffix(dirs, depth);
      labels.set(tab.id, where ? `${name} — ${where}` : name);
    }
  }
  return labels;
}

/** Next / previous index with wrap-around (Ctrl+Tab / Ctrl+Shift+Tab). */
export function cycleIndex(
  index: number,
  count: number,
  delta: 1 | -1,
): number {
  if (count <= 0) return -1;
  return (((index + delta) % count) + count) % count;
}

/**
 * Index (in the list without the closed tab) of the tab that should be active
 * after closing `closedIndex`. Closing the active tab moves to its right-hand
 * neighbour (or the left one when it was last); closing another tab keeps the
 * active one.
 */
export function activeIndexAfterClose(
  closedIndex: number,
  activeIndex: number,
  count: number,
): number {
  const remaining = count - 1;
  if (remaining <= 0) return -1;
  if (closedIndex === activeIndex) return Math.min(closedIndex, remaining - 1);
  return closedIndex < activeIndex ? activeIndex - 1 : activeIndex;
}

/** A copy of `items` with the item at `from` moved to `to` (indices in the original list). */
export function moveItem<T>(
  items: readonly T[],
  from: number,
  to: number,
): T[] {
  const out = items.slice();
  if (from < 0 || from >= out.length) return out;
  const [item] = out.splice(from, 1);
  const target = Math.max(0, Math.min(to, out.length));
  out.splice(target, 0, item);
  return out;
}

export function isMarkdownPath(path: string): boolean {
  return isMarkdownFilePath(path);
}

/**
 * #81 B: how a file is opened.
 * - "tab": Cmd+O, Finder, drag & drop, folder search — a new tab.
 * - "current": a single click in the sidebar — this tab, unless it has unsaved changes.
 * - "newTab": Cmd+click in the sidebar — always a new tab.
 */
export type OpenMode = "tab" | "current" | "newTab";

export interface OpenTabState {
  id: string;
  path: string | null;
  dirty: boolean;
  /** Untitled, empty and unchanged. */
  pristine: boolean;
}

export type OpenTarget =
  | { kind: "existing"; id: string }
  /** Load into the active tab, in place. */
  | { kind: "replace" }
  | { kind: "new" };

/**
 * Where `path` opens. A file already open in a tab is switched to (never
 * opened twice); a blank untitled active tab is reused (except for Cmd+click).
 */
export function resolveOpenTarget(
  tabs: OpenTabState[],
  activeId: string,
  path: string,
  mode: OpenMode,
): OpenTarget {
  const existing = tabs.find((t) => t.path === path);
  if (existing) return { kind: "existing", id: existing.id };
  if (mode === "newTab") return { kind: "new" };
  const active = tabs.find((t) => t.id === activeId);
  if (active?.pristine) return { kind: "replace" };
  if (mode === "current" && active && !active.dirty) return { kind: "replace" };
  return { kind: "new" };
}

/** Message of the close-window prompt listing the documents with unsaved changes. */
export function unsavedChangesMessage(labels: string[]): string {
  const list = labels
    .map((name) => t("tabs.unsavedChanges.listItem", { name }))
    .join("\n");
  return t("tabs.unsavedChanges", { total: labels.length, list });
}

/** #170: maximum number of closed named tabs kept in memory for Reopen Closed Tab. */
export const MAX_CLOSED_TABS = 20;

export interface ClosedTabEntry {
  path: string;
  /** Tab bar index where the tab sat when it was closed. */
  index: number;
  /** Cursor character offset (`selection.main.head`) when closed. */
  cursor: number;
  /** Vertical scroll position (`scrollTop`) in px when closed. */
  scrollTop: number;
}

function normalizeClosedTabEntry(entry: ClosedTabEntry): ClosedTabEntry {
  return {
    path: entry.path,
    index: Math.max(0, Math.floor(entry.index)),
    cursor: Math.max(0, Math.floor(entry.cursor)),
    scrollTop: Math.max(0, Math.round(entry.scrollTop)),
  };
}

/** #170: records a closed named tab on top of the LIFO stack (deduped, capped at `limit`). */
export function pushClosedTab(
  stack: readonly ClosedTabEntry[],
  entry: ClosedTabEntry,
  limit = MAX_CLOSED_TABS,
): ClosedTabEntry[] {
  if (!entry.path.trim() || limit <= 0) return stack.slice();
  const filtered = stack.filter((item) => item.path !== entry.path);
  filtered.push(normalizeClosedTabEntry(entry));
  return filtered.length > limit
    ? filtered.slice(filtered.length - limit)
    : filtered;
}

/** #170: updates paths in the closed-tab stack when a file or folder is renamed. */
export function renameClosedTabs(
  stack: readonly ClosedTabEntry[],
  from: string,
  to: string,
): ClosedTabEntry[] {
  const prefix = `${from}/`;
  const renamed = stack.map((entry) => {
    if (entry.path === from) return { ...entry, path: to };
    if (entry.path.startsWith(prefix)) {
      return { ...entry, path: `${to}${entry.path.slice(from.length)}` };
    }
    return entry;
  });
  // Keep newest entry if a rename collides with an older closed path.
  const seen = new Set<string>();
  const deduped: ClosedTabEntry[] = [];
  for (let i = renamed.length - 1; i >= 0; i--) {
    const entry = renamed[i];
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    deduped.push(entry);
  }
  deduped.reverse();
  return deduped;
}

/** #170: removes entries matching a trashed file or folder from the closed-tab stack. */
export function removeClosedTab(
  stack: readonly ClosedTabEntry[],
  pathOrDir: string,
): ClosedTabEntry[] {
  const prefix = `${pathOrDir}/`;
  return stack.filter(
    (entry) => entry.path !== pathOrDir && !entry.path.startsWith(prefix),
  );
}

/** #169: deduplicates and normalizes saved startup tabs while preserving order. */
export function sanitizeSavedTabs(
  raw: readonly SavedTab[] | null | undefined,
): SavedTab[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: SavedTab[] = [];
  for (const item of raw) {
    if (!item || typeof item.path !== "string") continue;
    const path = item.path.trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push({
      path,
      cursor:
        typeof item.cursor === "number" && Number.isFinite(item.cursor)
          ? Math.max(0, Math.floor(item.cursor))
          : 0,
      scrollTop:
        typeof item.scrollTop === "number" && Number.isFinite(item.scrollTop)
          ? Math.max(0, Math.round(item.scrollTop))
          : 0,
    });
  }
  return out;
}

/** #169: index of the tab to activate among restored tabs (falls back to 0). */
export function resolveRestoredActiveIndex(
  tabs: readonly SavedTab[],
  activePath: string | null | undefined,
): number {
  if (tabs.length === 0) return -1;
  if (activePath) {
    const match = tabs.findIndex((tab) => tab.path === activePath);
    if (match >= 0) return match;
  }
  return 0;
}
