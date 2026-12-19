# Pasted image save folder (#248)

Configuring **Preferences > Images > Pasted image folder** (`imageSaveDir`) saves pasted and dropped images into the chosen folder (defaulting to `<doc dir>/assets/`), inserts a Markdown link relative to the document, and renders the inline preview immediately in WKWebView.

## Sub-features

- `imageSaveDir` preference (`../images`, absolute paths, `~`, or empty for `assets/`).
- Jekyll-style relative paste: `_posts/x.md` with `../images` writes to `images/pasted-…png`, inserts `![](../images/pasted-…png)`, and allows the file in the asset protocol scope for immediate preview.
- Non-overwrite naming (`write_unique` `-1`, `-2` suffix) and explicit validation error on invalid paths.

## How to get to it (user POV)

- Open **Preferences** (`Cmd+,` or menu `app.preferences`) → **Images** tab → edit **Pasted image folder**, click **Choose Folder…**, or click **Reset to Default (assets)**.
- Paste (`Cmd+V`) or drag-drop an image into a saved `.md` file (here: synthetic paste event carrying an image `File` via `v paste-image`).

## Driving it with verify.mjs

Preconditions: a Jekyll-style folder under the run's work dir (`site/_posts/x.md`, `site/images/`, and a PNG fixture `clip.png`).

- **Configure.** `v menu app.preferences`, `v wait --selector '[data-testid="preferences"]'`, `v click --selector '[data-testid="pref-tab-images"]'`, `v click --selector '[data-testid="pref-image-save-dir"]'`, `v type "../images"`, `v shortcut Enter`, `v wait --status-includes "../images"`, `v click --selector '[data-testid="pref-close"]'`.
- **Paste.** `v open site/_posts/x.md`, `v type --end ""`, `v paste-image clip.png`, `v wait --selector '[data-testid="image-widget"][data-state="loaded"]'`.
- **Check.** `v menu file.save`; `v read-disk site/_posts/x.md` contains `![](../images/pasted-…png)`; the PNG exists under `site/images/` (not `site/_posts/assets/`); `v screenshot jekyll-image-preview` shows the rendered image.

## Gotchas

- Live Preview replaces `![](...)` with an `<img>` widget whose text content is empty, so wait on `[data-testid="image-widget"][data-state="loaded"]` and verify the Markdown link with `v read-disk` after saving (not `v wait --doc-includes`).
- Unsaved documents cannot import images; save the file first.
