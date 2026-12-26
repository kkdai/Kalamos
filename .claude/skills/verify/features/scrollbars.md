# Editor and sidebar scrollbars

## Sub-features

- Theme-aware Windows scrollbars in the sidebar and main editor.
- Native scrollbars on macOS and in Windows forced colors mode.

## How to get to it (user POV)

Use a test folder with enough Markdown files to scroll the sidebar. Open a
long document that includes a table wider than the editor.

1. In Papyros, Melan and Nyx, check both vertical scrollbars. The track is
   transparent at rest. Moving the pointer over the track shows a thin guide.
2. Hover over the thumb and drag it. The thumb widens from 4 to 8 to 10 CSS
   pixels and uses the theme accent while pressed. The text must not reflow.
3. Start a drag just beside the visible thumb, within the 14 CSS pixel gutter.
   Only the target pane should scroll. Check wheel scrolling and confirm that
   the table still has its own horizontal scrollbar.
4. Expand a deeply nested folder until the sidebar scrolls horizontally.
   Hover over the horizontal thumb and drag it. Its length must stay fixed.
5. With a Windows contrast theme enabled, check that both panes use system
   scrollbars instead. Restore the original contrast setting after the check.

## Driving it with verify.mjs

In the isolated macOS verification app, run:

```bash
v write long.md "$(jot 300)"
v open long.md
v query .cm-scroller
v query .k-sidebar-body
```

Neither element should have the `k-windows-scrollbar` class. Scroll the document
and confirm that the scrollbar follows the macOS system setting.

## Gotchas

The driver does not control WebView2. Run the Windows checks manually.
On macOS the system can hide scrollbars until you scroll.
