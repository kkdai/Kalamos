# Version history restore (#148)

Each save snapshots the previous content. File > Version History lists snapshots with a diff preview; restoring loads that version into the tab (unsaved, undoable).

## Sub-features

- `snapshot` saves create entries.
- `list` modal shows items with timestamp and size.
- `restore` loads the chosen version into the editor without writing disk.

## How to get to it (user POV)

- File menu > Version History (`file.versionHistory`).

## Driving it with verify.mjs

Preconditions: a file opened; saved at least twice with different content (open-save).

- **Open modal.** `v menu file.versionHistory`; `v wait --selector '[data-testid=history-item]'`; `v query '[data-testid=history-item]'` lists items (`data-version-id`, newest first) and `v state` → `historyModalOpen: true`.
- **Select + restore.** `v click --selector '[data-version-id="<id of the oldest>"]'`, then `v click --selector '[data-testid=history-restore]'`. `v state` → `status.text` says the version was restored and not yet written; `v read-doc` shows the old content; `v read-disk` still shows the newer content.
- **Proof.** `v screenshot history-modal` before restoring.

## Gotchas

- History is per-file and requires `historyEnabled` (default on).
- The oldest item is the last element of the list.
