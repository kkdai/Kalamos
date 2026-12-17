# `/` Insert Menu (#226)

Typing `/` at the start of an empty line (or after leading whitespace) opens the insert menu with bilingual fuzzy search (zh-TW and English), icons, descriptions, and shortcuts. Accepting an item replaces `/` and the query in a single undoable transaction via the shared `menu-dispatch` actions.

## Sub-features

- `open-filter` Typing `/` on an empty line opens `.k-slash-tooltip`; typing zh-TW or English keywords filters items (`/表格`, `/code`, `/數學`, `/tbl`).
- `insert-structure` Accepting inserts the structure (table dialog for `/表格`, fenced code with cursor at language position for `/code`, math block for `/數學`, etc.) in one undoable transaction.
- `dismiss-preserve` Pressing `Esc` or typing a space closes the menu and preserves the typed `/` text.
- `no-midline-trigger` Typing `/` mid-line (`a/b`, URLs) or inside code, math, or front matter does not open the menu.
- `preference-toggle` Turning off「/ 插入選單」in Preferences > Editor disables the trigger.

## How to get to it (user POV)

- On an empty line in any document, type `/` followed by optional Chinese or English keywords, use `↑↓` and `Enter` (or click) to insert, or `Esc` to dismiss.

## Driving it with verify.mjs

Preconditions: a fresh document (`v write slash.md $'# 測試\n\n'` and `v open slash.md`).

- **Open and filter.** `v wait --doc-includes '# 測試'`; `v type --end '/'`; `v wait --selector '.k-slash-tooltip'`; `v state` → `autocompleteOptions` lists all 15 items with macOS shortcuts; `v screenshot slash-open`.
- **Insert code block & undo.** `v type --end 'code'`; `v wait --selector '.k-slash-option[aria-selected] [data-slash-id="codeBlock"]'`; `v shortcut Enter`; `v wait --doc-includes '```'`; `v read-doc` → contains ```` ```\n\n``` ```` and no `/code`. Then `v shortcut Cmd+z`; `v wait --doc-includes '/code'`; `v read-doc` → `/code` restored in one step.
- **Insert math block.** `v type --end $'\n/數學'`; `v wait --selector '.k-slash-option[aria-selected] [data-slash-id="mathBlock"]'`; `v shortcut Enter`; `v wait --doc-includes '$$'`.
- **Table dialog & save.** `v type --end $'\n\n/表格'`; `v wait --selector '.k-slash-option[aria-selected] [data-slash-id="table"]'`; `v shortcut Enter`; `v wait --selector '[data-testid="table-insert-dialog"]'`; `v screenshot slash-table-dialog`; `v click --selector '[data-testid="table-dialog-ok"]'`; `v wait --selector '[data-testid="table-insert-dialog"]' --gone`; `v query '[data-testid="table-widget"]'` → `count: 1`; `v menu file.save`; `v read-disk slash.md` → contains the formatted 3×3 Markdown table; `v screenshot slash-table-result`.

## Gotchas

- Native image picker (`para.image`) opens an OS file dialog which is stubbed in `smoke-test`; test image picking in vitest (`slash-menu.test.ts`).
- IME composition cannot be driven through synthetic `insertText`; verify IME suppression in vitest (`slash-menu.test.ts`).
