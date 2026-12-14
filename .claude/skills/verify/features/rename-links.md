# Update links after a rename (#216)

Renaming a note, an image or a folder in the sidebar lists the links in other notes that pointed at it (old → new) and rewrites the ones the user confirms.

## Sub-features

- `preview` dialog `[data-testid=rename-links-dialog]` with one `rename-links-file` per note and one `rename-links-link` per link; no dialog when nothing is affected.
- `update-disk` unopened notes are written through `save_file_checked` with the hash seen when read.
- `update-tab` an open note is edited in the editor (undoable), not written.
- `skip-changed` a note changed on disk after the preview is skipped and reported (`rename-links-result[data-status=skipped]`).

## How to get to it (user POV)

Open a folder, right-click a note or folder in the sidebar → Rename → type a name → Enter.

## Driving it with verify.mjs

Preconditions: `v write notes/target.md $'# T\n\n## 細節\n'`, `v write notes/index.md $'[a](target.md) [b](./target.md#細節)\n'`, `v write notes/sub/deep.md $'[d](../target.md)\n'`, `v write notes/other.md $'# other\n\n[x](sub/deep.md)\n'`.

- `v open-folder notes` (native dialog is stubbed; this passes the folder to the Open Folder menu action), `v open notes/other.md`.
- `v rename notes/target.md renamed.md`; `v wait --selector '[data-testid=rename-links-dialog]'`; `v query '[data-testid=rename-links-link]'` lists old → new; `v screenshot rename-links-preview`.
- Confirm: `v click --selector '[data-testid=rename-links-confirm]'`; `v wait --selector '[data-testid=rename-links-dialog]' --gone`.
- Disk side: `v read-disk notes/index.md` → `[a](renamed.md) [b](./renamed.md#細節)`, `v read-disk notes/sub/deep.md` → `[d](../renamed.md)`.
- Click-through: `v open notes/index.md`; `v state` → `brokenLinks` is empty; `v click --meta --selector '.cm-content .k-link' --text a` (Cmd+click on the link) opens `renamed.md`: `v state` → active tab `renamed.md`.
- Conflict: `v rename …`, wait for the dialog, `v external-write notes/index.md "changed"`, confirm → `rename-links-result[data-status=skipped]`, `v read-disk notes/index.md` still `changed`.

## Gotchas

- Paths passed to `v rename` are under the work dir; `v write` creates parent folders.
- Open tabs are changed in the editor and stay dirty until saved (autosave applies as usual).
