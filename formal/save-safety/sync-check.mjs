#!/usr/bin/env node
// Tells the next agent whether the save-safety model may be out of date.
//   node formal/save-safety/sync-check.mjs            check
//   node formal/save-safety/sync-check.mjs --update   record the current files as checked
// The record is formal/save-safety/sync.json: a content hash per covered file. It does not
// depend on git history, so squash, rebase and cherry-pick cannot break it (#208).
// Exit 0: every covered file matches its recorded hash and every anchor still exists.
// Exit 1: re-read the model against the listed files (see .claude/skills/save-safety-formal/SKILL.md).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(here, "../..");
export const SYNC_FILE = "formal/save-safety/sync.json";

// Each anchor is a fragment of the real code that the model's step relies on.
export const COVERED = {
  "src-tauri/src/files.rs": [
    "disk_hash != expected",
    "SaveFileResult::Missing",
    "before_write(&hash)",
    "recheck_disk_before_rename",
    "record_self_write(&path, hash)",
    "snapshot_before_save_for_app(",
  ],
  "src-tauri/src/recovery.rs": ["pub baseline_hash: Option<String>"],
  "src-tauri/src/watch.rs": [
    "pub fn record_self_write",
    "fn should_suppress_self_write",
  ],
  "src-tauri/src/history.rs": [
    "pub fn snapshot_before_save_in",
    "is_autosave && current_ms.saturating_sub(latest.saved_at_ms) < policy.throttle_ms",
    "latest.content_hash == old_hash",
  ],
  "src/external-changes/external-change-state.ts": [
    "export function evaluateDiskCheck",
    "export function canAutosave",
    "export function applySaveFileResult",
    'return state.status === "synced"',
  ],
  "src/main.ts": [
    "tab.external.baseline?.hash ?? null",
    "async function persistFileToPath",
    "async function restoreRecovery",
    "entry.baselineHash ?? UNKNOWN_RECOVERY_BASELINE_HASH",
    "function scheduleNamedAutosave",
    "async function checkTabExternalChange",
    "if (tab.saving)",
    "Guard against user typing while openFileSnapshot was in flight",
    "skipAutosave: true",
  ],
};

// Same value as `git hash-object <file>` for LF files; CRLF is normalized so a Windows
// checkout with autocrlf gives the same hash as the recorded one.
export function hashContent(text) {
  const body = Buffer.from(text.replace(/\r\n/g, "\n"), "utf8");
  return createHash("sha1")
    .update(`blob ${body.length}\0`)
    .update(body)
    .digest("hex");
}

function currentState(root, covered) {
  const hashes = {};
  const anchorsGone = [];
  for (const [f, anchors] of Object.entries(covered)) {
    const abs = resolve(root, f);
    if (!existsSync(abs)) {
      anchorsGone.push(`FILE GONE: ${f}`);
      continue;
    }
    const text = readFileSync(abs, "utf8");
    hashes[f] = hashContent(text);
    for (const a of anchors) {
      if (!text.includes(a)) anchorsGone.push(`ANCHOR GONE in ${f}: ${a}`);
    }
  }
  return { hashes, anchorsGone };
}

function readRecord(root) {
  const path = resolve(root, SYNC_FILE);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")).files ?? {};
}

const REVIEW =
  "Re-read the model: follow 'When the code changed' in .claude/skills/save-safety-formal/SKILL.md, " +
  "then run `node formal/save-safety/run.mjs`.";
const UPDATE =
  "Only after the model matches the code and run.mjs passes: `node formal/save-safety/sync-check.mjs --update`.";

// Returns { ok, lines }. Pure over the files under `root`; no git needed.
export function checkSync({ root = defaultRoot, covered = COVERED } = {}) {
  const recorded = readRecord(root);
  const { hashes, anchorsGone } = currentState(root, covered);
  const lines = [];
  if (!recorded) {
    lines.push(`${SYNC_FILE} is missing. ${REVIEW}`, UPDATE);
    return { ok: false, lines };
  }
  for (const [f, hash] of Object.entries(hashes)) {
    if (!(f in recorded)) {
      lines.push(
        `NOT RECORDED: ${f} is covered now but has no hash in ${SYNC_FILE}.`,
      );
    } else if (recorded[f] !== hash) {
      lines.push(`CHANGED since last sync: ${f}`);
      lines.push(`  recorded ${recorded[f]}, now ${hash}`);
    }
  }
  for (const f of Object.keys(recorded)) {
    if (!(f in covered)) {
      lines.push(
        `NO LONGER COVERED: ${f} is in ${SYNC_FILE} but not in COVERED.`,
      );
    }
  }
  lines.push(...anchorsGone);
  if (lines.length) {
    lines.push(
      "",
      `The model may no longer describe the code. ${REVIEW}`,
      UPDATE,
    );
    return { ok: false, lines };
  }
  return {
    ok: true,
    lines: [
      `save-safety model is in sync with ${Object.keys(hashes).length} covered files (${SYNC_FILE}).`,
    ],
  };
}

// Records the current hashes. Refuses while an anchor is gone: the model is surely stale then.
export function updateSync({ root = defaultRoot, covered = COVERED } = {}) {
  const { hashes, anchorsGone } = currentState(root, covered);
  if (anchorsGone.length) return { ok: false, lines: anchorsGone };
  writeFileSync(
    resolve(root, SYNC_FILE),
    `${JSON.stringify({ files: hashes }, null, 2)}\n`,
  );
  return {
    ok: true,
    lines: [
      `Recorded ${Object.keys(hashes).length} file hashes in ${SYNC_FILE}.`,
    ],
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const update = process.argv.includes("--update");
  const { ok, lines } = update ? updateSync() : checkSync();
  console.log(lines.join("\n"));
  process.exit(ok ? 0 : 1);
}
