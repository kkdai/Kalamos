# External change banner (#145)

When a file open in Kalamos is modified or deleted by another program, a banner offers to keep the user's version, load the disk version, save as, or recreate the file; autosave pauses on conflict.

## Sub-features

- `conflict` unsaved local edits + external change → banner `data-kind=conflict`.
- `load-disk` replaces the editor content with the disk version.
- `keep-mine` overwrites the disk with the editor content.
- `missing` file deleted externally → `data-kind=missing` with recreate / save-as.

## How to get to it (user POV)

- Edit a file in another editor/`git checkout` while Kalamos has it open (here: `v external-write`).

## Driving it with verify.mjs

Preconditions: `notes.md` seeded and opened (open-save).

- **Conflict.** `v type --end ' LOCAL-UNSAVED'`, then `v external-write notes.md $'# 驗證文件\n\nEXTERNAL-CHANGE\n'`. `v wait --selector '[data-testid=external-change-banner][data-visible=true]'`; `v state` → `banner.kind: "conflict"`, message mentions `notes.md`.
- **Proof of banner.** `v screenshot external-banner` (shows the warning bar with both buttons).
- **Load disk.** `v click --selector '[data-testid=external-change-load-disk]'`; `v read-doc` equals the external text; banner hidden (`wait --selector '[data-testid=external-change-banner][data-visible=true]' --gone`).
- **Keep mine.** Repeat the conflict, click `external-change-keep-mine`; `v read-disk notes.md` now contains `LOCAL-UNSAVED`.
- **Missing.** `v` has no delete command: `rm /tmp/kalamos-test/verify/work/notes.md`, then `v wait --selector '[data-testid=external-change-banner][data-kind=missing]'`.

## Gotchas

- The watcher needs a changed mtime; `external-write` bumps it +2 s on purpose.
- Without local edits the app may silently reload instead of showing a conflict banner; type first.
