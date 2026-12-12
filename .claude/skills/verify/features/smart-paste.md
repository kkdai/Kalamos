# Smart paste tables and lists (#194)

Pasting HTML (from web pages/Word/Excel) converts to clean Markdown: tables (merged cells, `<br>` inside cells) and lists, with no stray HTML except `<br>`.

## Sub-features

- `table` colspan header + `<br>` in a cell → GFM table.
- `list` full-width bullets (・) → `- ` list.

## How to get to it (user POV)

- ⌘V with HTML on the clipboard (here: synthetic paste event carrying `text/html`; the real OS clipboard is not used).

## Driving it with verify.mjs

Preconditions: a file open and the caret in the editor.

- **Seed.** `v write paste.html '<table><thead><tr><th colspan="2">合併欄</th><th>數值</th></tr></thead><tbody><tr><td>第一行<br>第二行</td><td>項目甲</td><td>100</td></tr></tbody></table><p>・清單一</p><p>・清單二</p>'`; `v write paste.txt $'合併欄 數值\n・清單一\n・清單二'`.
- **Paste.** `v type --end $'\n\n'`, `v paste-html paste.html paste.txt`, `v wait --doc-includes 清單二`.
- **Check.** `v menu file.save`; `v read-disk notes.md` contains `| 合併欄 |  | 數值 |`, `| 第一行<br>第二行 | 項目甲 | 100 |` and `- 清單一\n- 清單二`.

## Gotchas

- This exercises the lazily loaded converter in the production bundle, the part Playwright mocks can't prove.
- Pasting into a non-empty line merges text; type blank lines first.
- New supported sources need a fixture in `src/editor/__fixtures__/smart-paste/` (AGENTS.md).
