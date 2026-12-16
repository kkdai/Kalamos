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

1. `v launch`, `v write blocks.md $'# T\n\n```\nfunc a() {}\nfunc b() {}\nfunc c() {}\n```\n'`, `v open blocks.md`.
2. Put the caret inside the block: `v click --selector '.cm-line' --text 'func b'`, then `v wait --selector '[data-testid=code-toolbar]'`.
3. Language: `v click --selector '[data-action=language]'`, `v type go` (the picker search has focus), `v shortcut Enter`.
4. File name: `v click --selector '[data-action=filename]'`, `v type main.go`, `v shortcut Enter`.
5. Highlight / diff: `v click --selector '[data-action=highlight]'` (the caret line), `v click --selector '[data-action=diffAdd]'`.
6. `v read-doc` shows the Markdown; `v screenshot code-block` shows the rendered block.
7. Copy: `v click --selector '[data-action=copy]'`, `v wait --status-includes <copied text>`. The real OS clipboard cannot be read by the harness: state only the status bar message.

## Gotchas

- Highlight and diff buttons are disabled while the caret is on a fence line.
- Line numbers appear in the active block only when it has highlighted lines (or the line number setting is on); clicking a number toggles that line.
