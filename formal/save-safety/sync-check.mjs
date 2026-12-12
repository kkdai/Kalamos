#!/usr/bin/env node
// Tells the next agent whether the save-safety model may be out of date.
//   node formal/save-safety/sync-check.mjs
// Exit 0: no covered file changed since the sync commit and every anchor still exists.
// Exit 1: re-read the model against the listed files (see .claude/skills/save-safety-formal/SKILL.md).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const skill = readFileSync(
  resolve(root, ".claude/skills/save-safety-formal/SKILL.md"),
  "utf8",
);
const sync = skill.match(/^Sync commit: ([0-9a-f]{7,40})/m)?.[1];
if (!sync) {
  console.error("SKILL.md has no `Sync commit: <sha>` line.");
  process.exit(2);
}

// Each anchor is a fragment of the real code that the model's step relies on.
const COVERED = {
  "src-tauri/src/files.rs": [
    "disk_hash != expected",
    "SaveFileResult::Missing",
    "before_write(&hash)",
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

const git = (...a) =>
  execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
const files = Object.keys(COVERED);
let stale = false;

const committed = git("diff", "--name-only", `${sync}..HEAD`, "--", ...files)
  .split("\n")
  .filter(Boolean);
const uncommitted = git("diff", "--name-only", "HEAD", "--", ...files)
  .split("\n")
  .filter(Boolean);
for (const f of new Set([...committed, ...uncommitted])) {
  stale = true;
  console.log(
    `CHANGED since ${sync}: ${f}${uncommitted.includes(f) ? " (uncommitted)" : ""}`,
  );
  console.log(`  git diff ${sync} -- ${f}`);
}
for (const [f, anchors] of Object.entries(COVERED)) {
  const text = readFileSync(resolve(root, f), "utf8");
  for (const a of anchors) {
    if (!text.includes(a)) {
      stale = true;
      console.log(`ANCHOR GONE in ${f}: ${a}`);
    }
  }
}
if (stale) {
  console.log(
    "\nThe model may no longer describe the code. Follow 'When the code changed' in the skill.",
  );
  process.exit(1);
}
console.log(
  `save-safety model is in sync with ${files.length} covered files (sync commit ${sync}).`,
);
