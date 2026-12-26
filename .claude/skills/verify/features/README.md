# Kalamos verification map

Maintained source for verifying user-facing behavior in the real app. Read [../SKILL.md](../SKILL.md) first (launch, doctor, commands), then the matching file.

## Baseline preconditions

- `v launch` succeeded and `v doctor` reports no problems. Empty app data, only the Welcome tab.
- All fixtures are created with `v write` under `/tmp/kalamos-test/verify/work`.
- Never drive an instance this run did not launch. Never touch `/Applications` or real settings.

## Driving conventions

- `v` = `node .claude/skills/verify/verify.mjs`. Treat every command literally; use `wait` instead of sleeping.
- Prefer `data-testid` handles and `state` over coordinates.
- Run `v cleanup` at the end; evidence stays in `.verify-evidence/<run-id>/`.

## Proof and skip reporting

- Record the feature ID, the entry point used, the action and the resulting state (`state`, `read-doc`, `read-disk`, screenshot).
- Report an unreachable path with the command tried and the unmet precondition. Don't claim a different entry point as verified.

## Features

- [Editor and sidebar scrollbars](./scrollbars.md): themed Windows scrollbars and native fallbacks.
- [Open and save](./open-save.md): open `.md`, edit, save, disk content.
- [External change banner (#145)](./external-change.md): file modified behind the app's back.
- [Version history restore (#148)](./version-history.md)
- [Smart paste tables and lists (#194)](./smart-paste.md)
- [Export PDF and fonts (#157)](./export-pdf.md)
- [Tab restore and reopen closed tab (#169, #170)](./tabs.md)
- [Link autocomplete and broken links (#180, #186)](./links.md)
- [Crash recovery restore (#200)](./crash-recovery.md): restore a recovered draft; external edit during the crash.
- [Update links after a rename (#216)](./rename-links.md): preview and rewrite links to a renamed note, image or folder.
- [Code block toolbar, file name, highlight, diff, copy (#224)](./code-blocks.md): toolbar writes the info string; rendered title, highlight, diff and copy.
- [Code snippets from local source files (#225)](./code-snippets.md): insert dialog, sync hint, update from source, reselect lines.
- [`/` insert menu (#226)](./slash-menu.md): type `/` at the start of an empty line to search and insert Markdown structures.
- [Pasted image save folder (#248)](./image-save-dir.md): set `imageSaveDir` (e.g. `../images` for Jekyll) in Preferences > Images, paste an image in `_posts/x.md`, verify disk file, relative link, and live preview.
- [Markdown slides](./slides.md): browse the current document in a read-only deck, then return to the editor.
