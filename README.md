<p align="center">
  <img src="site/assets/kalamos-icon.svg" alt="Kalamos icon" width="96" height="96" />
</p>

<h1 align="center">Kalamos</h1>

<p align="center">
  <strong>Write, and it appears.</strong><br />
  A Typora-style WYSIWYM live-preview Markdown desktop editor for macOS & Windows, built with Tauri 2 and CodeMirror 6.<br />
  Free, offline, no account, no telemetry.
</p>

<p align="center">
  <strong>English</strong> ·
  <a href="README.zh-TW.md">繁體中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="site/assets/screenshots/hero-live-preview.png" alt="Kalamos live preview in the Papyros light theme" width="820" />
</p>

> **Kalamos** (*κάλαμος*, pronounced *KA-la-mos*) is the Ancient Greek word for the reed pen used to write on papyrus. The interface stays out of your way until you need a tool, keeping your documents in standard, portable GitHub Flavored Markdown (GFM).

---

## Features

### Live Preview Editing (WYSIWYM)
- **Single-pane live preview** (`ED-01`): Headings, **bold**, *italic*, ~~strikethrough~~, `inline code`, links, blockquotes, horizontal rules, and lists render immediately as soon as the closing mark is typed; syntax markers hide when the cursor moves away and fade back in when you return.
- **Source Mode** (`ED-02`): Switch to raw Markdown anytime with `Cmd+/` while preserving your cursor position.
- **CJK & IME friendly**: CJK emphasis flanking works naturally next to full-width punctuation, and decorations freeze during IME composition to prevent layout jumps. Preserves original CRLF/LF line endings and UTF-8 BOM on unmodified saves.
- **Lists & Task Lists** (`ED-04`): Bullet, ordered, and interactive GFM task lists (`- [ ]` / `- [x]`) with clickable checkboxes, `Tab` / `Shift+Tab` indent and outdent, smart `Enter` / `Backspace` continuation and exit, and keyboard toggles.
- **Links & Heading Bookmarks** (`ED-05`): External URLs (`http://`, `https://`, `mailto:`), relative `.md` links, internal `#heading` anchor jumps, and `Cmd+Shift+C` to copy a heading bookmark link.
- **Link Autocomplete**: Typing `[text](` lists the Markdown files in the sidebar folder (or the current file's folder) with fuzzy filtering and inserts a relative path; `](#` lists this document's heading anchors (same rules as heading bookmarks), and `other.md#` lists that file's headings. Use `↑` / `↓`, `Enter`, `Tab`, and `Esc`. It stays out of the way during IME composition and inside code, math, and front matter; untitled documents get anchors only. See [docs/links-and-outline.md](docs/links-and-outline.md) (Traditional Chinese).
- **Broken Link Indicators**: In Live Preview, a relative link to a file that does not exist, a heading anchor (`#heading` in this document or `other.md#heading` in another file) that does not exist, or a local image that cannot be found is marked with a red dashed underline (images show a missing-image placeholder), and hovering shows the reason. External URLs are never checked (no network access), Source Mode shows no marks, and the marks update automatically when files are created, deleted, or renamed outside Kalamos. See [docs/links-and-outline.md](docs/links-and-outline.md) (Traditional Chinese).
- **Rich Blocks & Live `[TOC]`** (`ED-06`, `ED-07`): Blockquotes, horizontal rules, YAML front matter rendered as a clickable document info card (supporting lists and nested fields) for in-place editing, footnotes with hover tooltips and click-to-jump navigation, and `[TOC]` auto-updating table of contents.
- **Emoji Autocomplete** (`ED-08`): Offline GitHub `gemoji` shortcode completion when typing `:name`, loaded lazily on first use.
- **Auto-Pairing** (`ED-09`): Automatic pairing of ASCII and CJK full-width brackets and quotes (`() [] {} "" ''` and `「」『』（）【】《》“”‘’`, `Cmd+Opt+P`) and Markdown symbols `* _ ` ~` plus fenced code blocks (`Cmd+Opt+Shift+P`), both enabled by default; press `Cmd+Z` / `Ctrl+Z` right after pairing to remove only the auto-inserted closing symbol. It stays out of the way when you edit existing text (an unpaired symbol earlier on the line, inside code, math, front matter, link URLs, or HTML), and typing ```` ``` ```` at the start of a line then pressing Enter adds the closing fence. Turn it off in Preferences.
- **Slash Insert Menu**: Type `/` at the start of an empty line and search in English or Chinese (`/table`, `/code`, `/math`, `/template`, `/snippet`, or `/表格`, `/數學`) to insert headings, lists, quotes, tables, code blocks, math blocks, Mermaid diagrams, dividers, footnotes, images, templates, and code snippets, so you never have to remember the syntax. One `Cmd+Z` undoes the insertion. Turn it off in Preferences.

### Smart Paste
- **Paste Web Content as Markdown**: Copy from a web page, Google Docs, Microsoft Word, or GitHub and paste as usual (`Cmd+V` / `Ctrl+V`); Kalamos converts the clipboard HTML into clean GFM Markdown: headings, bold, italic, strikethrough, inline code and fenced code blocks (keeping the language when it can be detected), links (with tracking parameters such as `utm_*` removed), remote image URLs, lists and task lists, blockquotes, and tables. Tables copied from Google Sheets or Excel keep their structure: merged cells are padded with spaces so every value stays in its original column, and line breaks inside a cell are kept. Bullets laid out with `・` or `-` (separated by line breaks or paragraphs) become a Markdown list. Pastes inside code blocks, inline code, math, YAML front matter, or tables, and Markdown copied from Kalamos itself, stay plain text. A single `Cmd+Z` / `Ctrl+Z` undoes the whole paste.
- **Paste as Plain Text** (`Cmd+Opt+Shift+V` / `Ctrl+Alt+Shift+V`, **Edit > Paste as Plain Text**): Pastes the clipboard text without any conversion. To turn Smart Paste off, uncheck **Convert pasted web content to Markdown** in **Preferences → Editor**. See [docs/smart-paste.md](docs/smart-paste.md) (Traditional Chinese).

### Tables
- **Visual GFM Tables** (`BL-01`): Edit cells directly in place with `Tab`, `Shift+Tab`, and `Enter`; press `Cmd+Enter` to leave the table.
- **Fast Creation**: Press `Cmd+Opt+T` to open the Insert Table dialog (with grid picker and row/column inputs), or type `|a|b|` and press `Enter` to turn a pipe row into a table.
- **Floating Toolbar & Context Menu**: A non-overlapping toolbar floats above the active table (with scroll compensation so the current cell never jumps), plus a matching right-click menu.
- **Structure & Alignment**: Add/delete rows and columns, drag borders to resize columns, toggle left/center/right alignment, move columns left/right, delete tables, and revert any operation in a single Undo step. Automatically pads Markdown columns with double-width CJK support. See [docs/tables.md](docs/tables.md).
- **Column Sorting**: Sort a table by a column, ascending or descending, from the table toolbar or the context menu. Numbers, dates, and text (including Chinese stroke order and natural number order, so "Chapter 2" comes before "Chapter 10") are supported; blank cells always stay last, equal rows keep their order, and one `Cmd+Z` undoes the sort.

<p align="center">
  <img src="site/assets/screenshots/table-editor.png" alt="Kalamos visual table editor with floating toolbar" width="760" />
</p>

### Math, Diagrams & Code Blocks
- **Code Blocks** (`BL-02`): Syntax highlighting for 100+ languages via `@codemirror/language-data` with low-saturation theme-matched colors and toggleable line numbers (`Cmd+Opt+L`).
- **Code Block Toolbar**: When the cursor enters a code block, a toolbar lets you search and switch the language, set a file name (shown above the block once the cursor leaves), highlight the selected lines (or click a line number), mark lines as added or removed (green and red), and copy the code in one click (the copy contains clean code, without the markers). The syntax is written for you, every action undoes with one `Cmd+Z`, and PDF export keeps the file name and highlights.
- **Quote Local Source Snippets**: **Paragraph > Insert Code Snippet…** (or `/snippet`) searches the files in your folder; drag across lines in the preview, or type a range such as `40-62`, to insert those lines and remember the file and range. When the source file changes later, the block shows "Source file changed" and you can press "Update from source" (undoable) to refresh it. Kalamos never rewrites your document on its own: you decide whether to update. Local files only, nothing goes online.
- **Math Formulas** (`BL-03`): Offline MathJax 3 SVG rendering for inline `$...$` and display `$$...$$` equations with `ams`, `mhchem` (chemistry), `bbox`, and `newcommand` packages; lazy viewport-only rendering; live preview below the active block; optional AMS auto-numbering (`Cmd+Opt+N`).
- **Diagrams** (`BL-04`): Offline SVG rendering for `mermaid`, `flow` (flowchart.js syntax), and `sequence` (js-sequence-diagrams syntax) styled to match the active theme, with debounced live preview and line-numbered syntax error messages.

<p align="center">
  <img src="site/assets/screenshots/math-diagrams.png" alt="Kalamos rendering MathJax formulas and Mermaid diagrams" width="760" />
</p>

### Images & Custom Upload
- **Inline Image Preview** (`IM-01`): Displays both local and remote images inline.
- **Drag-and-Drop & Clipboard Paste** (`IM-02`): Dropping or pasting images saves them into an `assets/` folder beside the document (or a custom **Pasted image folder** in **Preferences > Images**) and inserts clean relative links that the editor previews right away. The folder can be relative to the document (such as `../images` for a Jekyll post in `_posts/`), an absolute path (such as `/path/to/blog/images`), or start with `~`; leave it empty to use `assets/`. When a folder is set, pasted or dropped images are not uploaded automatically; run **Upload Images** manually when you need it. See [docs/image-upload.md](docs/image-upload.md).
- **Image Sizing** (`IM-03`): Supports HTML `<img>` tags with `width`, `height`, and `style="zoom: ...%"`.
- **Image Root Folder** (`IM-04`): Resolve `/`-rooted paths for static site generators using `Cmd+Opt+R` (`Cmd+Opt+Shift+R` to clear) or YAML Front Matter `typora-root-url`.
- **Custom CLI Uploader** (`IM-05`): Press `Cmd+Opt+U` (or enable `uploadOnInsert`) to upload local images through any CLI tool such as PicGo CLI, configured exclusively via `settings.json` for security. See [docs/image-upload.md](docs/image-upload.md).

### Export & Import
- **Copy as Rich Text / HTML** (`Cmd+Opt+Shift+C` / `Ctrl+Alt+Shift+C`, **Edit > Copy as Rich Text**): Copies the current selection or entire document (excluding YAML front matter) as clean rich-text HTML plus plain Markdown to the clipboard for pasting directly into Gmail, Google Docs, Medium, Notion, or Facebook. Rasterizes MathJax formulas and Mermaid diagrams to PNG, uploads local images when a CLI uploader is configured, or embeds them as size-limited `data:` URIs offline. See [docs/rich-text-copy.md](docs/rich-text-copy.md).
- **Native PDF Export** (`EX-01`, `Cmd+Shift+E`): Paginates to A4 and embeds a nested PDF outline bookmark tree matching heading hierarchy, including rendered math and diagrams (uses `WKWebView` + `NSPrintOperation` + `PDFKit` on macOS, and headless Microsoft Edge or Google Chrome on Windows).
- **Pandoc Export** (`EX-02`, `Cmd+Opt+E`): Export to **DOCX**, **ODT** (OpenOffice / LibreOffice), **LaTeX**, **MediaWiki**, and **EPUB** (requires optional Pandoc). Resolves `[TOC]`, local image paths, and `<img>` sizes automatically.
- **Pandoc Import** (`EX-03`, `Cmd+Opt+I`): Import **DOCX**, **ODT**, **EPUB**, **LaTeX**, **HTML**, and **MediaWiki** into clean GFM Markdown with `$...$` / `$$...$$` math and extracted media (requires Pandoc 2.15+ for `--sandbox`).
- **Reveal in Finder / File Explorer**: When a PDF or Pandoc export, or a Pandoc import, finishes, the status bar shows a **Reveal in Finder** button (**Show in File Explorer** on Windows) next to the message. Click it or activate it from the keyboard to open the containing folder with the file selected; the button disappears with the message after a few seconds.

<p align="center">
  <img src="site/assets/screenshots/copy-rich-text.png" alt="Kalamos after Copy as Rich Text, with the status bar confirming the copy" width="760" />
</p>

### Writing Modes
- **View Slides** (`F5`): Browse the current Markdown document, including unsaved edits. Slides, diagrams, and controls use the current editor colors, including custom themes. Separate slides with a blank line followed by `---`. If there are no top-level horizontal rules, each `##` heading starts a slide. Use `←` / `→` to navigate and `Esc` to return to editing. Remote images appear as text. Diagrams with URLs or Mermaid node metadata appear as source code so the viewer can stay offline. See [docs/slides.md](docs/slides.md) (Traditional Chinese).
- **Ataraxia Focus Mode** (`WM-01`, `F8`): Softly dims every block outside the active paragraph, list item, or selection.
- **Stichos Typewriter Mode** (`WM-02`, `F9`): Keeps the active cursor line vertically centered while typing.

### Themes
- **Built-in Themes** (`TH-01`): **Papyros** (warm papyrus light), **Melan** (warm ink dark), **Nyx** (near-black dark), and **System** auto-switching (`prefers-color-scheme`, configurable in **Preferences → Appearance** to use Melan or Nyx in dark mode), paired with bundled open-source typography (`Source Serif 4`, `Noto Serif TC`, `Inter`, `Noto Sans TC`, `JetBrains Mono`).
- **Custom CSS Themes**: Place `.css` files in `~/Library/Application Support/io.kalamos.app/themes/` (macOS) or `%APPDATA%\io.kalamos.app\themes\` (Windows) to customize `--k-*` variables, typography, paragraph alignment, or automatic heading counters. Switch via the theme menu or `Ctrl+Cmd+T` (`Ctrl+Alt+Shift+T` on Windows). See [docs/themes.md](docs/themes.md).

<p align="center">
  <img src="site/assets/screenshots/dark-theme-melan.png" alt="Kalamos Melan dark theme" width="760" />
</p>

### Version History & External Changes
- **Local Version History** (**File > Browse Version History…**): Before each save, Kalamos keeps the previous on-disk version locally. Compare any version with the current content line by line and restore it into the current tab (nothing is written to disk until you save, and `Cmd+Z` / `Ctrl+Z` undoes the restore). Autosaves keep at most one version per file every 5 minutes. By default each file keeps 50 versions with a 200 MB total cap; turn it on or off, change the limits, or clear all history in **Preferences → General**. History stays in the local app data folder (`history/`). See [docs/version-history.md](docs/version-history.md) (Traditional Chinese).
- **External Change Detection**: Watches every open file. When you have no unsaved edits, changes made by other apps are reloaded automatically, keeping your cursor and scroll position. With unsaved edits, a non-blocking banner lets you **Keep My Version** or **Load Disk Version**; if the file is deleted or renamed elsewhere, you can **Save As…** or **Recreate at Original Path**. Autosave pauses until you decide, and every save checks the disk first so external edits are never silently overwritten. See [docs/external-changes.md](docs/external-changes.md) (Traditional Chinese).

<p align="center">
  <img src="site/assets/screenshots/version-history.png" alt="Kalamos Version History window with the version list on the left and a line-by-line diff against the current content on the right" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/external-change.png" alt="Kalamos conflict banner after an external change, offering Keep My Version and Load Disk Version" width="760" />
</p>

### Quick Open, Tabs, Search & Files
- **Quick Open & Recent Files** (`Cmd+P` / `Ctrl+P`): Fuzzy-search Markdown files across the open folder with highlighted match characters (prioritizing filename, prefix, and consecutive hits). With an empty input, lists up to 20 recently opened files across folders; press `Enter` to open following tab rules or `Cmd+Enter` / `Ctrl+Enter` to always open in a new tab. Also available under **File > Open Recent** (with **Clear Recent**) on macOS and Windows.
- **Multi-Document Tabs**: Work on multiple files in one window (`Cmd+T` / `Ctrl+T` new tab, `Cmd+Shift+T` / `Ctrl+Shift+T` reopen closed tab, `Cmd+W` / `Ctrl+W` close tab, `Ctrl+Tab` / `Ctrl+Shift+Tab` switch tabs, drag to reorder), each preserving independent undo history, cursor, and scroll position, with unsaved-change prompts before closing.
- **Restore & Reopen Tabs**: When **On startup** is set to **Reopen the last folder and tabs** in **Preferences → General** (the default), Kalamos remembers your saved tabs' paths, order, active tab, cursor, and scroll position and reopens them on launch. Background tabs load only when you switch to them, and files that are missing or unreadable are skipped with a status-bar notice. **File > Reopen Closed Tab** (`Cmd+Shift+T` / `Ctrl+Shift+T`) brings back up to 20 recently closed saved tabs, most recently closed first, at their original position with cursor and scroll position restored.
- **Remembers Window Size & Position**: Kalamos restores the main window's size, position, and maximized or full-screen state on the next launch. If the display it was on has been disconnected, the window reopens centered on the main display.
- **Find, Replace & Folder Search**: Search within the active document (`Cmd+F` / `Ctrl+F`), find and replace (`Cmd+Opt+F` / `Ctrl+Alt+F`), or search across every Markdown file in the open folder (`Cmd+Shift+F` / `Ctrl+Shift+F`) directly from the sidebar.
- **Native Menu Bar & Preferences**: Native application menu bar on both macOS and Windows, plus a Preferences window (`Cmd+,` / `Ctrl+,`) for general, editor, appearance, and image settings.
- **Interface Language**: Follows your system language on first launch or when not set (Traditional Chinese when the OS language starts with `zh`, English otherwise). You can switch between Traditional Chinese and English anytime in **Preferences → General → Interface language** (**偏好設定 → 一般 → 介面語言**). Choose **Restart Now** to apply it to the app and its native menu, or **Later** to apply it the next time you launch Kalamos.
- **Automatic Updates**: Checks for signed updates in the background shortly after launch (configurable in **Preferences → General**) or manually via **Kalamos > Check for Updates…** (macOS) / **Help > Check for Updates…** (Windows). Kalamos always asks before downloading, verifies cryptographic signatures, and prompts about unsaved documents before installing and restarting. *(Users on version `0.7.0` or earlier need to update manually once from GitHub Releases to enable in-app updates. Because macOS builds use ad-hoc signing, macOS Gatekeeper may ask you to re-authorize **Kalamos.app** after an update.)*
- **Interface Zoom**: Hold `Ctrl` and scroll the mouse wheel to zoom in or out smoothly (on both macOS and Windows), sharing the same zoom level with **View > Zoom In / Zoom Out / Actual Size** (`Cmd+Shift+=` / `-` / `0` or `Ctrl+Shift+=` / `-` / `0`).
- **Sidebar** (`NV-01`, `NV-02`): Toggle with `Cmd+Shift+L` / `Ctrl+Shift+L` and open folders with `Cmd+Shift+O` / `Ctrl+Shift+O`. Switch between **File Tree**, **File List** (with excerpts), **Outline** (`Cmd+Shift+1` / `Ctrl+Shift+1`), and **Folder Search**. Create, rename, and move files to Trash; watches external filesystem changes (compatible with iCloud Drive and Dropbox folders).
- **Update Links When Renaming**: After you rename a note, image, or folder in the sidebar, Kalamos lists every affected link in other notes (old → new) for you to confirm before updating. Open tabs are updated as undoable edits; files that were modified externally are skipped and reported, never overwritten.
- **New from Template**: **File > New from Template…** creates a document from a `.md` template in your templates folder (`templates/` in the app data folder by default, created with a sample template on first use; change it or open it from Preferences). Templates support the variables `{{title}}`, `{{slug}}`, `{{date}}`, `{{datetime}}`, `{{year}}`, `{{month}}`, and `{{day}}`, and a `kalamos-filename: "{{date}}-{{slug}}.md"` line in the front matter sets the file name (the line is removed from the new document). Without it, the result opens as an untitled tab. An existing file is never overwritten; Kalamos suggests a `-2` suffix instead. See [docs/templates.md](docs/templates.md) (Traditional Chinese).
- **Drag to Reorder Sections**: Drag a heading in the sidebar Outline to move the whole section, including its subsections and content, with an insertion line showing where it will land. A section cannot be dropped into its own subsections, heading levels never change, and a single `Cmd+Z` undoes the move. With an Outline item focused, `Opt+↑` / `Opt+↓` (`Alt+↑` / `Alt+↓` on Windows) swaps it with the sibling section. See [docs/links-and-outline.md](docs/links-and-outline.md) (Traditional Chinese).
- **Word Count** (`NV-03`): Live status-bar count of reader-visible words (CJK + Latin), grapheme characters, lines, and estimated reading time, with automatic selection stats when text is highlighted.
- **Safe Saving & Crash Recovery**: Atomic temp-file + rename writes that check the disk first so external edits are not overwritten (it checks the disk once more right before replacing the file, so changes another program just wrote are kept), 1-second debounced autosave for saved files, and 5-second crash-recovery snapshots for untitled drafts with a one-click restore banner on relaunch. If the file was changed outside Kalamos after a crash, restoring the recovery file shows the external-change conflict banner first instead of overwriting it.
- **Keyboard Shortcuts Cheat Sheet** (`⌥⌘/` on macOS, `Ctrl+Alt+/` on Windows, **Help > Keyboard Shortcuts…**): Browse every shortcut by category and search by command name or key, with keys shown for your platform.
- **Welcome Document**: On the very first launch after a fresh install, Kalamos opens an untitled welcome document that tours its features (never written to disk; available in Traditional Chinese and English). Reopen it anytime from **Help > Welcome Document**.
- **Faster Startup**: Math (MathJax), diagrams (Mermaid and friends), and export modules now load the first time you need them, shrinking the main bundle loaded at startup from about 970 kB to about 390 kB.

<p align="center">
  <img src="site/assets/screenshots/quick-open.png" alt="Kalamos Cmd+P Quick Open with fuzzy search highlights and recent file badges" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/shortcuts.png" alt="Kalamos keyboard shortcuts cheat sheet listing shortcuts by category with a search field" width="760" />
</p>

---

## Keyboard Shortcuts

| Category | Action | macOS | Windows |
| --- | --- | --- | --- |
| **File & Tabs** | New document | `Cmd+N` | `Ctrl+N` |
| | New tab | `Cmd+T` | `Ctrl+T` |
| | Reopen closed tab | `Cmd+Shift+T` | `Ctrl+Shift+T` |
| | Open file | `Cmd+O` | `Ctrl+O` |
| | Quick Open (fuzzy search & recent files) | `Cmd+P` | `Ctrl+P` |
| | Open folder in sidebar | `Cmd+Shift+O` | `Ctrl+Shift+O` |
| | Save / Save As | `Cmd+S` / `Cmd+Shift+S` | `Ctrl+S` / `Ctrl+Shift+S` |
| | Close tab | `Cmd+W` | `Ctrl+W` |
| | Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| | Preferences | `Cmd+,` | `Ctrl+,` |
| **Search** | Find in document | `Cmd+F` | `Ctrl+F` |
| | Find and replace | `Cmd+Opt+F` | `Ctrl+Alt+F` |
| | Find next / previous | `Cmd+G` / `Cmd+Shift+G` | `Ctrl+G` / `Ctrl+Shift+G` |
| | Find in folder | `Cmd+Shift+F` | `Ctrl+Shift+F` |
| **View & Modes** | Toggle Source Mode | `Cmd+/` | `Ctrl+/` |
| | Toggle Sidebar | `Cmd+Shift+L` | `Ctrl+Shift+L` |
| | Toggle Outline | `Cmd+Shift+1` | `Ctrl+Shift+1` |
| | Outline: move section up / down (when an Outline item is focused) | `Opt+↑` / `Opt+↓` | `Alt+↑` / `Alt+↓` |
| | Cycle Theme | `Ctrl+Cmd+T` | `Ctrl+Alt+Shift+T` |
| | View Slides | `F5` | `F5` |
| | Ataraxia Focus Mode | `F8` | `F8` |
| | Stichos Typewriter Mode | `F9` | `F9` |
| | Zoom in / out / actual size | `Cmd+Shift+=` / `-` / `0` | `Ctrl+Shift+=` / `-` / `0` |
| | Zoom with mouse wheel | `Ctrl` + wheel | `Ctrl` + wheel |
| **Edit** | Paste as plain text | `Cmd+Opt+Shift+V` | `Ctrl+Alt+Shift+V` |
| **Formatting** | Heading 1–6 / Paragraph | `Cmd+1`–`6` / `Cmd+0` | `Ctrl+1`–`6` / `Ctrl+0` |
| | Bold / Italic / Strikethrough | `Cmd+B` / `Cmd+I` / `Cmd+Shift+D` | `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+D` |
| | Inline code | `Cmd+Shift+`` ` `` | `Ctrl+Shift+`` ` `` |
| | Insert / toggle link | `Cmd+K` | `Ctrl+K` |
| | Ordered / Bullet / Task list | `Cmd+Shift+[` / `Cmd+Shift+]` / `Cmd+Shift+X` | `Ctrl+Shift+[` / `Ctrl+Shift+]` / `Ctrl+Shift+X` |
| | Indent / Outdent list item | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | Copy heading bookmark link | `Cmd+Shift+C` | `Ctrl+Shift+C` |
| **Blocks & Code** | Code block / Math block / Blockquote | `Cmd+Opt+C` / `B` / `Q` | `Ctrl+Alt+C` / `B` / `Q` |
| | Toggle code line numbers | `Cmd+Opt+L` | `Ctrl+Alt+L` |
| | Toggle math auto-numbering | `Cmd+Opt+N` | `Ctrl+Alt+N` |
| | Toggle bracket / Markdown auto-pairing | `Cmd+Opt+P` / `Cmd+Opt+Shift+P` | `Ctrl+Alt+P` / `Ctrl+Alt+Shift+P` |
| **Tables** | Insert table dialog | `Cmd+Opt+T` | `Ctrl+Alt+T` |
| | Next / previous cell | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | Leave table | `Cmd+Enter` | `Ctrl+Enter` |
| | Insert row above / below | `Cmd+Opt+↑` / `Cmd+Opt+↓` | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| | Insert column left / right | `Cmd+Opt+←` / `Cmd+Opt+→` | `Ctrl+Alt+←` / `Ctrl+Alt+→` |
| | Delete row / column | `Cmd+Shift+Backspace` / `Cmd+Opt+Backspace` | `Ctrl+Shift+Backspace` / `Ctrl+Alt+Backspace` |
| | Align column left / center / right | `Cmd+Opt+Shift+←` / `↑` / `→` | `Ctrl+Alt+Shift+←` / `↑` / `→` |
| **Images** | Set / clear image root folder | `Cmd+Opt+R` / `Cmd+Opt+Shift+R` | `Ctrl+Alt+R` / `Ctrl+Alt+Shift+R` |
| | Upload local images | `Cmd+Opt+U` | `Ctrl+Alt+U` |
| **Export & Import** | Copy as Rich Text / HTML | `Cmd+Opt+Shift+C` | `Ctrl+Alt+Shift+C` |
| | Export PDF (with bookmarks) | `Cmd+Shift+E` | `Ctrl+Shift+E` |
| | Export via Pandoc (DOCX/ODT/LaTeX/Wiki/EPUB) | `Cmd+Opt+E` | `Ctrl+Alt+E` |
| | Import via Pandoc | `Cmd+Opt+I` | `Ctrl+Alt+I` |
| **Help** | Keyboard Shortcuts Cheat Sheet | `Cmd+Opt+/` | `Ctrl+Alt+/` |

> **Full shortcut list**: Press `Cmd+Opt+/` (`Ctrl+Alt+/` on Windows) or choose **Help > Keyboard Shortcuts…** in the app to browse and search every shortcut by category.

> **Inside Quick Open**: use `↑` / `↓` (or `Ctrl+N` / `Ctrl+P` on macOS) to navigate, `Enter` to open, `Cmd+Enter` / `Ctrl+Enter` to always open in a new tab, and `Esc` to close.

> **macOS wheel zoom note**: if **Accessibility → Zoom → Use scroll gesture with modifier keys to zoom** is enabled (the default modifier is `Control`), macOS will intercept `Ctrl` + wheel before it reaches Kalamos.

---

## System Requirements

- **macOS**: Apple Silicon (`aarch64`, M1 / M2 / M3 / M4) or Intel (`x64`).
- **Windows (Experimental)**: **Windows 10 / 11 (x64)** with **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11; automatically installed by the `.exe` / `.msi` installer bootstrapper on Windows 10). Headless A4 PDF export with bookmarks uses **Microsoft Edge** (or Google Chrome as fallback).
- **Optional**: **Pandoc** (2.15+ required for sandboxed import) for DOCX / ODT / LaTeX / MediaWiki / EPUB export and import.

## Installation

### macOS (Apple Silicon / Intel)

1. Download the `.dmg` for your Mac from [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest):
   - **Apple Silicon (M1 / M2 / M3 / M4)**: `Kalamos_<version>_aarch64.dmg`
   - **Intel Mac**: `Kalamos_<version>_x64.dmg`
   - *(Optional)* Verify checksums against `SHA256SUMS.txt`.
2. Open the `.dmg` and drag **Kalamos.app** into `/Applications`.
3. **Opening an unnotarized build**: Release builds use ad-hoc signing and are currently not Apple-notarized. On first launch, macOS Gatekeeper may block the app. To open it:
   - **Option A (Finder)**: Right-click (or Control-click) **Kalamos.app** → **Open** → confirm **Open** (or go to **System Settings → Privacy & Security** and click **Open Anyway**).
   - **Option B (Terminal)**: Clear the quarantine attribute:
     ```bash
     xattr -cr /Applications/Kalamos.app
     ```
4. **Make Kalamos the default for Markdown**: in Finder, select any `.md` file → **Get Info** (⌘I) → **Open with: Kalamos** → **Change All…**. Double-clicking a `.md` file, dropping one on the Dock icon, or `open -a Kalamos file.md` then opens it in Kalamos.

### Windows (x64 — Experimental)

> **Experimental & Unsigned**: Windows builds are currently **experimental** and **unsigned**. When running the installer, Windows Defender SmartScreen may display a warning — click **More info** → **Run anyway**.

1. Download a Windows installer from [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest):
   - **NSIS installer (recommended, no admin privileges required)**: `Kalamos_<version>_x64-setup.exe`
   - **MSI installer**: `Kalamos_<version>_x64_en-US.msi`
   - *(Optional)* Verify checksums against `SHA256SUMS.txt`.
2. Run the installer. If Windows Defender SmartScreen shows a warning, click **More info** → **Run anyway**.
3. **WebView2 & PDF export**: Windows 11 ships with **WebView2** and **Microsoft Edge**. On Windows 10 (especially LTSC or older builds), WebView2 may not be pre-installed — the `.exe` / `.msi` installers include the WebView2 bootstrapper to download and install it automatically. Headless A4 PDF export with document outline bookmarks uses Microsoft Edge (or Google Chrome as fallback).
4. **File associations**: The installer registers `.md`, `.markdown`, `.mdown`, `.mkd`, `.mkdn`, `.mdwn`, and `.mdtxt`; double-clicking or choosing **Open with Kalamos** in File Explorer opens the file in the running window.
5. **Settings & custom themes**: Stored in `%APPDATA%\io.kalamos.app\` (`settings.json` and `themes\*.css`).

---

## Building from Source

### Prerequisites
- **macOS** with Xcode Command Line Tools (`xcode-select --install`), or **Windows 10/11** with Visual Studio 2022 C++ Build Tools and WebView2
- **Node.js** 22+ and npm
- **Rust** stable toolchain (`rustup`)
- **Pandoc** *(optional)* — only needed for DOCX / ODT / LaTeX / MediaWiki / EPUB export and import (2.15+ required for import):
  ```bash
  # macOS
  brew install pandoc
  # Windows
  winget install JohnMacFarlane.Pandoc
  ```

### Build Commands
```bash
npm ci
npm run tauri build
```

The built installers will be generated under `src-tauri/target/release/bundle/` (`.app` and `.dmg` on macOS; `msi/*.msi` and `nsis/*-setup.exe` on Windows, with the standalone binary at `src-tauri/target/release/kalamos.exe`).

---

## Releases

See [docs/release.md](docs/release.md) for the release process.

---

## Development & Testing

```bash
# Run the frontend Vite dev server (port 1420, uses in-memory IPC mock in browser)
npm run dev

# Run the full Tauri desktop app in development mode
npm run tauri dev

# Type-check and build frontend assets
npm run build

# Frontend unit tests (Vitest)
npm test

# End-to-end tests (Playwright, headless Chromium against IPC mock)
npm run test:e2e

# Rust backend tests & linter
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# 10,000-line document performance benchmark
npm run bench
```

### Development Tools (Biome & prek)

#### Formatting & Linting (Biome)

[Biome](https://biomejs.dev/) is pinned in `devDependencies` (installed by `npm ci`) and configured in [biome.json](biome.json):

```bash
# Check formatting and lint diagnostics
npm run lint

# Apply formatting and safe lint fixes
npm run format
```

#### Git Hooks (`prek`)

Install [prek](https://prek.j178.dev/installation/), run `npm ci` so the local `biome` and `tsc` hooks can resolve project binaries, and then run:

```bash
prek install                         # Install pre-commit hooks
prek install --hook-type pre-push    # Optional: install pre-push hooks (cargo clippy)
prek run                             # Check staged files now
prek run --all-files                 # Check all tracked files
```

[prek.toml](prek.toml) configures built-in file hygiene checks, [zizmor](https://docs.zizmor.sh/) for GitHub Actions security checks, local Biome checks (`npx biome check`), local TypeScript type checking (`npx tsc --noEmit`), and Rust Clippy on `pre-push`.

> **Existing hooks & git worktrees**: When `prek install` finds an existing `.git/hooks/pre-commit` hook (for example, a local privacy-scanning hook), it is expected to preserve the existing hook as `.git/hooks/pre-commit.legacy` and chain it alongside prek's hooks. **Do not pass `--overwrite` (or `-f`)**, which would delete the existing hook instead of chaining it. Note also that all `git worktree` checkouts share the same `.git/hooks` directory, so installing hooks in one worktree affects the main repository and every other worktree.

---

## Known Limitations

- **macOS & Windows (experimental)**: macOS uses `WKWebView`, `NSPrintOperation`, and `PDFKit` for bookmarked PDF export; Windows uses headless Microsoft Edge (or Google Chrome) to paginate onto A4 and build PDF outline bookmarks from `<h1>`–`<h6>`.
- **Preferences & CLI uploader config**: Preferences (`Cmd+,` / `Ctrl+,`) manage general, editor, appearance, and image settings and persist to `~/Library/Application Support/io.kalamos.app/settings.json` (`%APPDATA%\io.kalamos.app\settings.json` on Windows); for security, CLI image uploader commands (`uploadCommand`, `uploadArgs`) are edited directly in `settings.json`.
- **Pandoc is external**: Multi-format export (`EX-02`) and import (`EX-03`) require installing Pandoc separately (2.15+ for sandboxed import).
- **Unnotarized / unsigned builds**: Prebuilt macOS `.dmg` releases are not Apple-notarized (right-click **Kalamos.app** → **Open** on first launch); Windows builds are experimental and unsigned, triggering Windows SmartScreen (**More info** → **Run anyway**).
- **iPic preset**: macOS iPic is not built in as a preset; any CLI image uploader matching the stdout URL contract can be configured as `uploadCommand`.
- **Out of scope by design**: No accounts, cloud sync service (use local iCloud/Dropbox folders), real-time collaboration, plugin marketplace, or built-in AI assistant.

---

## Documentation

- Product Requirements: [docs/PRD.md](docs/PRD.md)
- Visual Tables Guide: [docs/tables.md](docs/tables.md)
- Code Blocks & Snippets Guide: [docs/code-blocks.md](docs/code-blocks.md)
- Slash Insert Menu Guide: [docs/slash-menu.md](docs/slash-menu.md)
- Copy as Rich Text Guide: [docs/rich-text-copy.md](docs/rich-text-copy.md)
- Smart Paste Guide: [docs/smart-paste.md](docs/smart-paste.md)
- Links & Outline Guide: [docs/links-and-outline.md](docs/links-and-outline.md)
- Templates Guide: [docs/templates.md](docs/templates.md)
- Slides Guide: [docs/slides.md](docs/slides.md)
- Local Version History Guide: [docs/version-history.md](docs/version-history.md)
- External Change Detection Guide: [docs/external-changes.md](docs/external-changes.md)
- Custom CSS Themes Guide: [docs/themes.md](docs/themes.md)
- Custom Image Upload Guide: [docs/image-upload.md](docs/image-upload.md)

---

## Support

Kalamos is free and open source. If you enjoy using it, consider buying me a coffee to support the continued development of free software.

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/evanlin)

---

## License

Released under the [MIT License](LICENSE).
