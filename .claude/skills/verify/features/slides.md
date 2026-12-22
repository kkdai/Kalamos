# Markdown slides

1. `v write slides.md $'# Cover\n\n---\n\n## One\n\n```\n---\n```\n\n---\n\n## Two\n'`, then `v open slides.md`. Select part of the title and record `v read-doc`.
2. Choose **View → View Slides** (檢視 → 瀏覽投影片) or press F5. Wait for `[data-testid=slides] article`. The cover and `1 / 3` should appear.
3. Press Right and inspect the code block; its `---` is content. Click the next button. The last page reads `3 / 3` and Next is disabled. Home and End jump to the first and last pages. Capture `v screenshot slides`.
4. Press Esc. Check that the original selection is still present and `v read-doc` is unchanged. Repeat with unsaved edits and confirm the new content appears in the deck without an extra undo step.
5. Without top-level horizontal rules, each `##` starts a slide. Check a document with YAML front matter, a local image, a remote image (alt text only), a formula and a Mermaid diagram. Check that long pages scroll and the controls stay visible on a small window.
6. In Source Mode, open a saved note with a second slide containing `![diagram](../images/diagram.png)` (an existing sibling image) and a Mermaid flowchart with `A@{ img: "https://example.org/figure.png" }`. Without scrolling in the editor, press F5 and End. The local image should load, and the diagram should appear as code without a network request.
7. Open Insert Table and try F5 and View → View Slides. Neither should move focus out of the dialog. Cancel, then select `bc` in a live table cell containing `abcdef`. Press F5 and Esc, then type `X`. The cell should read `aXdef`.
8. Use the code block toolbar to mark one line added, one removed and one highlighted. Check that the slide shows three distinct line colors.
