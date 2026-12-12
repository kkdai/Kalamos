# Export PDF and fonts (#157)

File > Export PDF renders the document through the real export pipeline and embeds the built-in fonts.

## Sub-features

- `export` PDF file created and status bar reports its path.
- `fonts` Source Serif 4 / Noto Serif TC / Noto Sans TC / Inter / JetBrains Mono embedded when used.

## How to get to it (user POV)

- File > Export PDF (`file.exportPdf`); the save dialog is stubbed.

## Driving it with verify.mjs

Preconditions: a document with CJK and Latin text is open.

- **Export.** `v set-save-path out.pdf`; `v menu file.exportPdf`; `v wait --status-includes 已匯出 PDF --timeout 60000`.
- **Check.** `v inspect-pdf out.pdf` → `pageCount >= 1`, `embeddedFonts` non-empty (names like `SourceSerif4-Regular`, `NotoSerifTC…`). `head -c 8` of the file is `%PDF-`.

## Gotchas

- The status text is the Traditional Chinese UI string; the harness runs in the app's default locale.
- Font names carry subset prefixes (`AAAAAE+`); `inspect-pdf` strips them for matching.
