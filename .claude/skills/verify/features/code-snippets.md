# Code snippets from local source files (#225)

A fenced block can quote lines of a source file (` ```go file="src/main.go" lines="40-62" `). 「段落 > 插入程式碼片段…」 picks the file and the lines; when the source changes the block says 「原始檔已變更」 and the toolbar offers 「從原始檔更新」. The document is never rewritten on its own.

## Sub-features

- `dialog` menu `para.codeSnippet`: step 1 fuzzy file search (`[data-testid=snippet-search]`, items `snippet-file-item`) or 瀏覽…; step 2 preview (`snippet-line`, drag to select) and range field (`snippet-range`, "40-62"), 插入 (`snippet-insert`).
- `refuse` files over 1 MB and binary files show a message and cannot be inserted.
- `status` `[data-testid=snippet-hint]` in the block's file name bar (changed, missing, fewer lines, unreadable); nothing when in sync.
- `toolbar` caret in the block: `[data-action=snippetUpdate]` (only when changed) and `[data-action=snippetReselect]`; the update is one ⌘Z.
- `drop` a text file dropped on the window opens the dialog on its line step (Finder drag cannot be driven by the harness: say so in the report).

## How to get to it (user POV)

Menu 段落 > 插入程式碼片段… (or the `/` insert menu), choose a file, drag the lines, press 插入. Later, after editing the source file and returning to Kalamos, the block shows the hint; click into the block and press 從原始檔更新.

## Driving it with verify.mjs

1. `v launch`, then write `src/main.go` (20+ lines) and `notes.md` under the scratch dir with `v write`, `v open notes.md`. The document must be saved (a relative `file=` needs its folder).
2. `v menu para.codeSnippet`, `v wait --selector '[data-testid=snippet-dialog]'`. No folder is open: use the path in the search (`v type`) only after `v menu file.openFolder`-style opening, or edit the info string by hand: `v write notes.md` with a block ` ```go file="src/main.go" lines="3-6" ` and the 4 lines.
3. Change the source: `v external-write src/main.go <new text>` (a saved file under the work dir; `v write` also works). The check runs on the window `focus` event or `visibilitychange`, and `v shortcut` is only a keydown, so it never triggers it. Make a real focus change: `osascript -e 'tell application "Finder" to activate'`, then `osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is <pid>) to true"` (the pid is in `v doctor`). Before that, check `stat -f '%m %z'` on the document: it must not change until you press update. With the caret inside the block the hint shows in the toolbar (`code-toolbar` text 「原始檔已變更」 plus `[data-action=snippetUpdate]`), not as `[data-testid=snippet-hint]`; `snippet-hint` only exists when the caret is outside the block. Missing / out-of-range blocks need no trigger: `v write` a document whose info strings say `file="src/nope.go"` or `lines="30-40"` and `v open` it, then `v query '[data-testid=snippet-hint]'` → `data-snippet-status` `missing` / `out-of-range`.
4. Caret into the block (`v shortcut ArrowDown`), `v click --selector '[data-action=snippetUpdate]'`, `v read-doc`.
5. `v screenshot snippet-hint` for evidence (never `screencapture`).

## Gotchas

- The hint appears after the window gets focus, a save, or a folder change; an in-app edit of an open source tab does not count until it is saved.
- A diff marker comment (`// [!code ++]`) on a snippet line is ignored when comparing, and 從原始檔更新 removes it.
