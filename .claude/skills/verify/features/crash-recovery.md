# Crash recovery restore (#200)

After a crash, the recovery banner offers the unsaved draft of a named file. Restoring it must not overwrite a file another program changed during the crash.

## Sub-features

- `restore-conflict` file changed after the crash → restore shows the #145 conflict banner; autosave stays paused; disk keeps the external text.
- `restore-clean` file unchanged since the crash → restore autosaves the draft after about 1 s, no banner.

## How to get to it (user POV)

Kalamos crashes with unsaved edits in a named file, the file may be edited elsewhere, then Kalamos restarts and the user clicks Restore (`#recovery-restore-btn`).

## Driving it with verify.mjs

The harness cannot crash by itself, so build the crash by hand:

1. `v launch`, `v write notes.md $'# Disk at crash time\n'`.
2. `v write-recovery doc-1 notes.md $'# My unsaved draft\n' --baseline-from-disk` (the entry a crash leaves; `baselineHash` = hash of the disk file).
3. `v crash` (SIGKILL; scratch and appdata stay).
4. Conflict case only: `v external-write notes.md $'# EXTERNAL EDIT during crash\n'`.
5. `v launch --keep-data`, `v wait --selector '#recovery-banner[data-visible=true]'`, `v click --selector '#recovery-restore-btn'`, then `sleep 2.5` (autosave delay is 1 s).
6. `v state` → `banner.kind` is `conflict` (case A) or `hidden` (case B). `v read-disk notes.md` is the external text (A) or the draft (B).
7. `v screenshot recovery-conflict`.

## Gotchas

- Omit `--baseline-from-disk` to simulate an entry written by an older Kalamos: any difference between disk and draft shows the banner.
- `launch` without `--keep-data` wipes appdata, so the recovery entry would be lost.
