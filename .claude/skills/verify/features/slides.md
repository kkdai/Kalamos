# Markdown slides

## Sub-features

- Read-only preview of the current Markdown document, including unsaved edits.
- Top-level horizontal rules split slides. Without rules, each level-two heading starts a slide.
- Local images, formulas, offline diagrams and code line markers.
- The slide, its frame, controls and diagrams use the editor palette, including custom theme colors.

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

## Theme colors

Use the same note for each theme:

```bash
v write colors.md $'# Colors\n\n> Quote\n\n[Link](#colors)\n\n---\n\n```js\nconst n = 1;\n```\n\n```mermaid\nflowchart LR\nA --> B\n```'
v open colors.md
v menu view.setTheme nyx
v shortcut F5
v wait --selector '.k-slide-stage h1'
v screenshot nyx-text
v shortcut ArrowRight
v wait --selector '.k-slide-stage .k-diagram svg'
v screenshot nyx-diagram
v shortcut Escape
```

Repeat with `papyros` and `melan`. Check the paper, frame, buttons, code and diagram nodes against the editor colors. Export the same note to PDF from a dark theme and check that the PDF still uses light paper and light diagram nodes.

Repeat with a custom theme that sets `--k-surface: color-mix(in srgb, var(--k-bg) 90%, white)` and `--k-accent: oklch(50% 0 0)`. Check that the cover opens and the second slide shows the diagram with the custom fill and border.

With **Follow System** selected, switch the system appearance while viewing the second slide. Check that the paper and diagram change colors together, the page stays at `2 / 2`, and Esc returns to the editor.

## Gotchas

- In Source Mode, open a saved note with a second slide containing `![diagram](../images/diagram.png)` (an existing sibling image) and a Mermaid flowchart with `A@{ img: "https://example.org/figure.png" }`. Without scrolling in the editor, press F5 and End. The local image should load, and the diagram should appear as code without a network request. A plain flowchart should render as SVG.
- Open Insert Table and try F5 and View → View Slides. Neither should move focus out of the dialog. Cancel, then select `bc` in a live table cell containing `abcdef`. Press F5 and Esc, then type `X`. The cell should read `aXdef`.
- In a cell containing `ab`, insert a space before `a` and select only `a`. Press F5 and Esc, then type `X`. The cell must read `Xb`, not `aX`.
- Use the code block toolbar to mark one line added, one removed and one highlighted. Check that the slide shows three distinct line colors.
