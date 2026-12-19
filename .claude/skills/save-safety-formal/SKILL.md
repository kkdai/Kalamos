---
name: save-safety-formal
description: Formal check (TLA+/TLC) of Kalamos save safety — save_file_checked, external-change state machine, autosave timer, version history. Use before or after changing save/autosave/external-change/history code, when someone asks whether a change can silently overwrite or lose text, or when sync-check says the model is stale.
---

# Save-safety formal verification

Run: `node formal/save-safety/run.mjs` (about 5 s; add `--trace` to print each counterexample as a step list).
Freshness: `node formal/save-safety/sync-check.mjs` (exit 1 = the model may be stale). It compares a content hash of each covered file with `formal/save-safety/sync.json`, so squash, rebase and cherry-pick cannot break it. There is no sync commit to maintain (#208); never write a commit SHA as the sync reference.

Needs Java 11+ (macOS: `brew install openjdk`; the runner also finds Homebrew's keg-only copy). The runner downloads `tla2tools.jar` v1.8.0 to `.tools/` (git-ignored) and checks its SHA-256. Read every TLC result with the `/statechart` skill. Do not commit the jar.

## What is promised, in one sentence each

| Property (TLA+ name) | Promise | Harm if broken |
| --- | --- | --- |
| `NoSilentOverwrite` | Kalamos overwrites a file whose content it has not seen only when the user chose "keep mine". | An external edit disappears with no banner. |
| `HistoryBeforeOverwrite` | Any external content that gets overwritten is already in version history. | An external edit cannot be recovered. |
| `NoAutosaveWhileConflict` | No autosave write while the tab shows a conflict or missing file. | Autosave overwrites the external version the banner is asking about. |
| `NoLostUnsavedEdit` | Auto reload never replaces unsaved typing. | The user's typing vanishes. |
| `NoSpuriousExternalChange` | A conflict/missing banner always has an external cause; Kalamos's own save never triggers it. | False conflict banners and paused autosave. |

## What the model covers (files and functions)

| Model action | Real code |
| --- | --- |
| `StartSave`, `ManualSave`, `AutoSave`, `KeepMine`, `ClientResult` | `src/main.ts` `persistFileToPath` (expectedHash = force ? null : `tab.external.baseline?.hash ?? null`), `scheduleNamedAutosave`, `src/external-changes/external-change-state.ts` `applySaveFileResult`, `canAutosave` |
| `RustCheck` | `src-tauri/src/files.rs` `save_file_checked_impl` (hash compare → `Conflict` / `Missing`) |
| `RustWrite` | `files.rs` `save_file_checked_impl` (`prepare_temp_file` write + `sync_all`, `before_write` closure with `history::snapshot_before_save_for_app` and `FileWatcherManager::record_self_write`, `recheck_disk_before_rename`, then `fs::rename`) |
| `CheckMissing`, `CheckSame`, `CheckBaseline`, `CheckDiverged` | `evaluateDiskCheck` in `external-change-state.ts`, called by `checkTabExternalChange` in `main.ts` (skipped while `tab.saving`) |
| `Init` (recovered branch) | `main.ts` `restoreRecovery` (#200): baseline from `entry.baselineHash` (`UNKNOWN_RECOVERY_BASELINE_HASH` when absent), then `checkTabExternalChange`, then `scheduleNamedAutosave` only if `canAutosave`; `src-tauri/src/recovery.rs` stores `baseline_hash` |
| `ApplyReload`, `AbortReload` | the `autoReload` branch of `checkTabExternalChange` (re-checks `isSessionDirty` after `openFileSnapshot`) |
| `UserReload` | banner "load disk version" |
| `ExtWrite`, `ExtRevert`, `ExtDelete`, `Tick`, `UserEdit` | other programs, history throttle window (5 min), typing |

Bounds: one tab, one file, 4 distinct contents (`MaxId = 4`: edits plus external writes), about 500 000 states. A pass covers every ordering of these actions inside those bounds, not larger histories.

## Assumptions and what is NOT covered

- Disk checks (`CheckXxx`) are atomic: the `statFileSnapshot` reply is not reordered past a later save. Real code awaits it; if the reply could arrive after a whole save, a stale snapshot could raise a false conflict. Not modeled.
- Saves of one tab never overlap (timer delay 1 s ≫ save time; manual saves await). `persistFileToPath` has no explicit lock.
- Watcher events and `record_self_write`/`should_suppress_self_write` are **not** in the model. The window-focus check can run at any time, so events add no new behavior to the five properties. `record_self_write` only cuts redundant checks; the safety comes from `tab.saving` + the baseline update (see `mutant-no-saving-guard`). Its suppression logic is tested in `src-tauri/src/watch.rs` tests.
- History is on (`HistoryPolicy.enabled`), dedupe is by content id, and the 5-minute autosave throttle is explicit (`recent`, `Tick`). Pruning by `max_versions`/`max_total_bytes` is not modeled.
- Close-tab and quit saves call the same `persistFileToPath` path and are covered as `ManualSave`/`AutoSave`. Restoring a history version calls `restoreContent` with `skipAutosave`; it is an ordinary edit here, so "skip autosave" itself is not verified.
- Link updates after a rename (#216, `src/sidebar/rename-links.ts`) add no model action: each unopened file is written with `save_file_checked` and the hash it was read with (= `StartSave` with a baseline; a `conflict`/`missing` reply is skipped, never retried with `force`), and an open tab is changed by an editor edit (= `UserEdit`) that the tab's own autosave writes. Several files are independent single-file runs of the same actions.
- Renames and moves of the open file, multiple tabs on one file, and Save As to another path are not modeled.
- Pre-rename re-check and `fs::rename` (`RustWrite`, #201) are modeled as one indivisible step. Neither macOS nor Windows provides an atomic compare-and-swap rename syscall, so a residual microsecond window (~70–150 µs for 10 KB–1 MB from hot page cache: `fs::read` + byte comparison + `fs::rename`) remains outside the model; the multi-millisecond window across temp-file `write_all`/`sync_all` and history snapshotting IS modeled (`AllowRaceInWrite`).

## Failure proofs (each property fails on a broken copy of the code)

`run.mjs` runs these every time and requires them to fail:

| Case | Broken variant | Fails on |
| --- | --- | --- |
| `mutant-no-expected-hash` | `save_file_checked` ignores `expected_hash` | `NoSilentOverwrite` |
| `mutant-no-history-snapshot` | no snapshot before overwrite | `HistoryBeforeOverwrite` |
| `mutant-no-autosave-guard` | autosave ignores `canAutosave`, timers survive conflict | `NoAutosaveWhileConflict` |
| `mutant-no-dirty-recheck` | autoReload skips the "user typed meanwhile" check | `NoLostUnsavedEdit` |
| `mutant-no-saving-guard` | disk check runs while `tab.saving` | `NoSpuriousExternalChange` |
| `mutant-recovered-tab-no-baseline` | `restoreRecovery` builds the tab with `baseline = null` (code before #200) | `NoSilentOverwrite` |
| `mutant-recovered-tab-no-baseline-history` | same, with the autosave inside the history throttle window | `HistoryBeforeOverwrite` |
| `mutant-no-pre-rename-recheck` | `save_file_checked_impl` skips `recheck_disk_before_rename` (code before #201) | `NoSilentOverwrite` |

`recovered-tab-checked-save` is a `pass` case with every property: the tab starts as a restored recovery copy (disk untouched, or changed by another program since the crash; entry with or without a hash).

`rust-check-then-write-rechecked` is a `pass` case with every property: another program may write, revert, or delete the file while `save_file_checked_impl` is between its initial hash check and its final rename (`AllowRaceInWrite = TRUE`).

## Findings: the current code breaks one property (product code was not changed)

`run.mjs` runs these as `finding-*` and expects them to fail. When a finding is fixed, the case starts passing and `run.mjs` reports BAD: move it to a `pass` case.

None open.

Fixed: **hash check and rename race window** (#201). `save_file_checked_impl` used to check the hash, run `before_write` (history snapshot), and then write/fsync a temp file and rename without re-checking disk content. Now it writes and fsyncs the temp file first (with a `TempFileGuard` that deletes the temp file on any early return), runs `before_write`, and calls `recheck_disk_before_rename` right before `fs::rename` (comparing raw bytes against the pre-check bytes so the happy path avoids a second SHA-256 pass and still catches same-size in-place edits within the same OS mtime tick). If the file changed or disappeared in that window, `Conflict` / `Missing` is returned, the external content is preserved, and the temp file is removed. Real-code checks: `external_write_after_hash_check_conflicts_keeps_external_content_and_cleans_temp_file`, `external_same_size_write_after_hash_check_conflicts_and_cleans_temp_file`, and `external_delete_after_hash_check_reports_missing_and_cleans_temp_file` in `src-tauri/tests/save_safety_findings.rs`.

Fixed: **restored recovery copies saved without a hash check** (#200). `restoreRecovery()` used to build the tab with `baseline = null`, so the first autosave sent no `expected_hash` and `evaluateDiskCheck` never raised a banner. Now recovery entries store `baselineHash` (the disk hash the draft was based on) and `restoreRecovery` uses it as the baseline, runs `checkTabExternalChange`, and arms autosave only while `canAutosave`. Entries written before the fix have no hash and get an unmatchable one: if the disk differs from the draft the conflict banner shows (an unchanged disk also shows it; accepted, only legacy entries; the model covers the changed-disk case only). Real-code checks: `src/external-changes/save-safety-findings.test.ts` and `recovered_autosave_with_baseline_hash_conflicts_and_keeps_external_content` in `src-tauri/tests/save_safety_findings.rs`.

## When the code changed

1. `node formal/save-safety/sync-check.mjs`. It lists each covered file whose hash differs from `sync.json` and each missing anchor. Read the change with `git diff origin/main -- <file>` (or `git log -p` on the file).
2. Decide per change: is a model action different now (new guard, new step, new participant)? Edit `formal/save-safety/SaveSafety.tla` so the action matches the code, keeping one TLA+ action = one indivisible code step.
3. `node formal/save-safety/run.mjs`. A failing `base` case is either a bug in the new code (read the trace with `/statechart` and translate it into the code's words) or an out-of-date model (the trace shows a step the code cannot take). Never weaken a property or add a constraint just to make `base` pass.
4. Add a `mutant-*` case for any new guard, and add the new file/anchor to `COVERED` in `sync-check.mjs`.
5. Only after steps 2-4 are done and `run.mjs` passes, run `node formal/save-safety/sync-check.mjs --update` and commit the new `sync.json` with the code. `--update` records whatever the files are now; it does not check the model. Running it without the review above makes the check lie. Merge conflicts in `sync.json`: rebase, re-run steps 1-3 against the merged code, then `--update` again.
