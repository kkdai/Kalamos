# Open and save

A user opens a Markdown file, edits it in the WYSIWYG editor and saves it; the `.md` on disk matches.

## Sub-features

- `open` opens a file into a tab with its content rendered.
- `edit` typing marks the tab dirty.
- `save` ⌘S writes the exact Markdown to disk and clears dirty.

## How to get to it (user POV)

- Open via Finder/Dock/`open -a` (here: `v open`), File > Open (native dialog, not drivable).
- Save with ⌘S or File > Save (`file.save`).

## Driving it with verify.mjs

Preconditions: launched, doctor clean.

- **Seed.** `v write notes.md $'# 驗證文件\n\n原始內容 ORIGINAL\n'`.
- **Open.** `v open notes.md`; `v wait --doc-includes ORIGINAL`. `v state` shows a tab labelled `notes.md`, `active: true`.
- **Edit.** `v type --end $'\nTYPED-199'`; `v wait --doc-includes TYPED-199`. Tab has `dirty: true` until saved.
- **Save.** `v menu file.save`. `v read-disk notes.md` returns text ending in `TYPED-199`; `v state` has `status.isError: false`.
- **Proof.** `v screenshot open-save` after saving.

## Gotchas

- Saving also writes a history snapshot (see version-history).
- `v type` without `--end` types at the caret; after `open` the caret may be at the start.
