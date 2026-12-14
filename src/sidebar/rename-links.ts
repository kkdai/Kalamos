/**
 * #216: after a rename in the sidebar, find the notes whose links pointed at
 * the old path, show them in a preview, and rewrite the ones the user
 * confirmed.
 *
 * Write safety (docs: `formal/save-safety`):
 * - open tabs are edited in the editor (one undoable edit; the tab's normal
 *   autosave / explicit save writes it later, with its own baseline hash);
 * - every other file is written with `save_file_checked` and the hash seen when
 *   it was read. A file that changed on disk meanwhile is skipped, never
 *   overwritten. `save_file_checked` also keeps a history snapshot first.
 * - the rename itself is never undone when updating links fails: the files
 *   are already moved, a rollback could clash with changes made in between,
 *   and every link that was not updated still works after a rename back.
 */
import {
  applyLinkEdits,
  type LinkEdit,
  type PathMove,
  planLinkRewrites,
  unmapMovedPath,
} from "../editor/link-rewrite";
import type { FileSnapshot, SaveFileResult } from "../ipc";

export interface LinkUpdateFile {
  /** Path now (after the rename). */
  path: string;
  /** Path before the rename (links were written for this one). */
  oldPath: string;
  source: "tab" | "disk";
  /** Text the edits were planned against. */
  baseText: string;
  /** Disk hash seen when the file was read (disk files only). */
  baseHash: string | null;
  edits: LinkEdit[];
}

export interface LinkUpdatePlan {
  move: PathMove;
  files: LinkUpdateFile[];
  /** Files that could not be read, so their links were not checked. */
  unreadable: { path: string; reason: string }[];
  /** The folder listing was cut off, so some notes were not checked. */
  truncated: boolean;
}

export interface LinkUpdateOutcome {
  path: string;
  status: "updated" | "skipped";
  /** Why a file was skipped. */
  reason?: "changed-on-disk" | "missing" | "error" | "tab-closed";
  message?: string;
  linkCount: number;
}

export interface RenameLinksHost {
  getFolder: () => string | null;
  listMarkdownPaths: (
    root: string,
  ) => Promise<{ paths: string[]; truncated: boolean }>;
  readFile: (path: string) => Promise<FileSnapshot>;
  saveChecked: (
    path: string,
    content: string,
    expectedHash: string,
  ) => Promise<SaveFileResult>;
  /** Text of an open, loaded tab for this path, else null. */
  getTabText: (path: string) => string | null;
  openTabPaths: () => string[];
  /** Applies edits to an open tab as one undoable edit; false if it is gone. */
  applyTabEdits: (path: string, edits: LinkEdit[]) => boolean;
  /** Preview; resolves to the paths to update, or null for "rename only". */
  confirm: (plan: LinkUpdatePlan) => Promise<string[] | null>;
  report: (plan: LinkUpdatePlan, outcomes: LinkUpdateOutcome[]) => void;
  onFilesWritten: (paths: string[]) => void;
}

const READ_CONCURRENCY = 8;

function isMarkdownPath(p: string): boolean {
  return /\.(?:md|markdown)$/i.test(p);
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/** Plans the link edits for a rename that already happened on disk. */
export async function planLinkUpdates(
  host: RenameLinksHost,
  move: PathMove,
): Promise<LinkUpdatePlan> {
  const root = host.getFolder();
  const plan: LinkUpdatePlan = {
    move,
    files: [],
    unreadable: [],
    truncated: false,
  };
  const paths = new Set<string>();
  if (root) {
    try {
      const listed = await host.listMarkdownPaths(root);
      for (const p of listed.paths) paths.add(p);
      plan.truncated = listed.truncated;
    } catch {
      // fall through: open tabs are still checked
    }
  }
  for (const p of host.openTabPaths()) {
    if (isMarkdownPath(p)) paths.add(p);
  }

  const results = await mapLimit([...paths], READ_CONCURRENCY, async (path) => {
    const oldPath = unmapMovedPath(path, move) ?? path;
    const tabText = host.getTabText(path);
    let text: string;
    let hash: string | null = null;
    if (tabText !== null) {
      text = tabText;
    } else {
      try {
        const snap = await host.readFile(path);
        text = snap.content;
        hash = snap.hash;
      } catch (err) {
        plan.unreadable.push({
          path,
          reason: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    }
    const edits = planLinkRewrites(text, {
      oldDocPath: oldPath,
      newDocPath: path,
      move,
    });
    if (edits.length === 0) return null;
    const file: LinkUpdateFile = {
      path,
      oldPath,
      source: tabText !== null ? "tab" : "disk",
      baseText: text,
      baseHash: hash,
      edits,
    };
    return file;
  });
  plan.files = results
    .filter((f): f is LinkUpdateFile => f !== null)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return plan;
}

/** Writes the selected files; every failure is reported per file. */
export async function applyLinkUpdates(
  host: RenameLinksHost,
  plan: LinkUpdatePlan,
  selected: readonly string[],
): Promise<LinkUpdateOutcome[]> {
  const wanted = new Set(selected);
  const outcomes: LinkUpdateOutcome[] = [];
  const written: string[] = [];
  for (const file of plan.files) {
    if (!wanted.has(file.path)) continue;
    const linkCount = file.edits.length;
    try {
      if (file.source === "tab") {
        // The user may have typed while the preview was open: plan again on the live text.
        const live = host.getTabText(file.path);
        if (live === null) {
          outcomes.push({
            path: file.path,
            status: "skipped",
            reason: "tab-closed",
            linkCount,
          });
          continue;
        }
        const edits =
          live === file.baseText
            ? file.edits
            : planLinkRewrites(live, {
                oldDocPath: file.oldPath,
                newDocPath: file.path,
                move: plan.move,
              });
        if (edits.length > 0 && !host.applyTabEdits(file.path, edits)) {
          outcomes.push({
            path: file.path,
            status: "skipped",
            reason: "tab-closed",
            linkCount,
          });
          continue;
        }
        outcomes.push({
          path: file.path,
          status: "updated",
          linkCount: edits.length,
        });
        continue;
      }
      const result = await host.saveChecked(
        file.path,
        applyLinkEdits(file.baseText, file.edits),
        file.baseHash ?? "",
      );
      if (result.status === "saved") {
        written.push(file.path);
        outcomes.push({ path: file.path, status: "updated", linkCount });
      } else {
        outcomes.push({
          path: file.path,
          status: "skipped",
          reason: result.status === "conflict" ? "changed-on-disk" : "missing",
          linkCount,
        });
      }
    } catch (err) {
      outcomes.push({
        path: file.path,
        status: "skipped",
        reason: "error",
        message: err instanceof Error ? err.message : String(err),
        linkCount,
      });
    }
  }
  if (written.length > 0) host.onFilesWritten(written);
  return outcomes;
}

/** One rename at a time, so two previews never overlap. */
export function createRenameLinksFlow(host: RenameLinksHost): {
  afterRename: (from: string, to: string) => Promise<void>;
} {
  let chain: Promise<void> = Promise.resolve();
  async function run(from: string, to: string): Promise<void> {
    const plan = await planLinkUpdates(host, { from, to });
    if (plan.files.length === 0) return;
    const selected = await host.confirm(plan);
    if (selected === null || selected.length === 0) return;
    host.report(plan, await applyLinkUpdates(host, plan, selected));
  }
  return {
    afterRename(from, to) {
      const next = chain.then(() => run(from, to));
      chain = next.catch(() => undefined);
      return next;
    },
  };
}
