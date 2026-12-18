# Code block toolbar, file name, highlight, diff, copy (#224)

The cursor inside a fenced block shows a toolbar; every button writes the info string (`go title="main.go" {1-2}`) or a diff marker comment (`// [!code ++]`) as one undoable edit. The block shows a file name bar, highlighted lines and a hover copy button when the cursor is elsewhere.

## Sub-features

- `toolbar` language dropdown, file name, highlight, `+` / `−` diff, copy (`[data-testid=code-toolbar]`, buttons `[data-action=language|filename|highlight|diffAdd|diffDel|copy]`).
- `render` `[data-testid=code-title]`, `.k-codeblock-hl`, `.k-codeblock-diff-add|del`, marker hidden (`.k-code-diff-marker`).
- `copy` `[data-testid=code-copy]` (hover) or the toolbar button; status bar says the code was copied.
- `completion` typing a space after the fence language lists `title=""` and `{}`.

## How to get to it (user POV)

The user writes a fenced block, clicks into it, and uses the toolbar above it (or `Alt+F10` from the keyboard); with the caret elsewhere the block shows its file name bar, highlights and diff colours.

## Driving it with verify.mjs

`v click` does not move the CodeMirror caret, and the toolbar element is always in the DOM (`hidden` when the caret is outside a block). So start the document with the block, move the caret with `v shortcut ArrowDown`, and wait for the toolbar *without* `hidden`.

1. `v launch`, `v write blocks.md $'```\nfunc a() {}\nfunc b() {}\nfunc c() {}\n```\n\nend\n'`, `v open blocks.md`. The caret starts at offset 0, on the opening fence line, so the block is already active.
2. `v click --selector '.cm-content'` (focus only; the caret stays at offset 0), then `v wait --selector '[data-testid=code-toolbar]:not([hidden])'`. Move onto code lines with `v shortcut ArrowDown` (once = line 1, twice = line 2). Highlight and diff are disabled on the fence line, so press ArrowDown first.
3. Language: `v click --selector '[data-action=language]'`, `v type go` (the picker search has focus), `v shortcut Enter`.
4. File name: `v click --selector '[data-action=filename]'`, `v type main.go`, `v shortcut Enter`. A backtick in the name of a ``` block shows `[data-testid=code-filename-error]` and keeps the input open.
5. Highlight / diff: `v click --selector '[data-action=highlight]'` (the caret line), `v click --selector '[data-action=diffAdd]'`. In a `json` block the diff buttons are disabled (no comment syntax): use a `diff` block.
6. Line numbers: with the caret in a block every line shows a number; click one (`v click --selector '.k-codeblock-line-numbered'`) to start or toggle its highlight.
7. `v read-doc` shows the Markdown; `v screenshot code-block` shows the rendered block.
8. Copy: the message is transient, so wait for it right after the click: `v click --selector '[data-action=copy]'`, then `v wait --status-includes '已複製程式碼'` (zh-TW; `Code copied` in en; the app locale follows the system, so check the screenshot's status bar first). Take the screenshot immediately after the wait; a `v state` a second later already shows an empty status. The clipboard is the real OS pasteboard, so read it with `pbpaste` (run `pbpaste > backup` first and `pbcopy < backup` afterwards; it is the user's clipboard). Use a non-`diff` block (e.g. `go`) with a `// [!code --]` line and expect the copied text to omit the marker; in a `diff` block a leading `-`/`+` is real content and is copied.

## Gotchas

- Highlight and diff buttons are disabled while the caret is on a fence line.
- Line numbers show in the block that holds the caret (and in every block when the line number setting is on); clicking a number toggles that line.
- Not verifiable: IME composition (covered by the e2e test that sends keyCode 229).
