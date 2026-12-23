# Markdown slides

## Sub-features

- Read-only preview of the current Markdown document, including unsaved edits.
- Top-level horizontal rules split slides. Without rules, each level-two heading starts a slide.
- Local images, formulas, offline diagrams and code line markers.

## How to get to it (user POV)

Choose **View → View Slides** (檢視 → 瀏覽投影片) or press F5. Use the arrows, Page Up / Page Down, or the buttons to change slides. Home and End jump to the first and last slides. Esc returns to the editor.

## Driving it with verify.mjs

```bash
v write slides.md $'# Cover\n\n---\n\n## One\n\n```\n---\n```\n\n---\n\n## Two\n'
v open slides.md
v read-doc
v menu view.slides
v wait --selector '[data-testid=slides] article'
v query '[data-testid=slides] output' # 1 / 3
v shortcut ArrowRight
v query '[data-testid=slides] code'   # --- is content, not a slide break
v shortcut End
v wait --selector '[data-testid=slides] output' --text '3 / 3'
v screenshot slides
v shortcut Escape
v wait --selector '[data-testid=slides]' --gone
v read-doc
```

Compare the two document snapshots. Repeat with unsaved edits and a selection. Check that the deck includes the edits, Next is disabled on the last slide, and Esc restores the selection without adding an undo step. Try a long slide in a small window: the slide should scroll while the controls stay visible.

## Gotchas

- In Source Mode, open a saved note with a second slide containing `![diagram](../images/diagram.png)` (an existing sibling image) and a Mermaid flowchart with `A@{ img: "https://example.org/figure.png" }`. Without scrolling in the editor, press F5 and End. The local image should load, and the diagram should appear as code without a network request. A plain flowchart should render as SVG.
- Open Insert Table and try F5 and View → View Slides. Neither should move focus out of the dialog. Cancel, then select `bc` in a live table cell containing `abcdef`. Press F5 and Esc, then type `X`. The cell should read `aXdef`.
- In a cell containing `ab`, insert a space before `a` and select only `a`. Press F5 and Esc, then type `X`. The cell must read `Xb`, not `aX`.
- Use the code block toolbar to mark one line added, one removed and one highlighted. Check that the slide shows three distinct line colors.
