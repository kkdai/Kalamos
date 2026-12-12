# Link autocomplete and broken links (#180, #186)

Typing inside `[text](` suggests relative `.md` files and heading anchors; links whose target file or heading does not exist are marked as broken.

## Sub-features

- `file-complete` `](` lists Markdown files next to the current file.
- `anchor-complete` `](#` lists headings of the document.
- `broken-marker` missing file/anchor gets `data-broken-link`.

## How to get to it (user POV)

- Type `[x](` in a saved document; hover/inspect a link to a missing file.

## Driving it with verify.mjs

Preconditions: a saved file with siblings. `v write other.md $'# 其他\n\n## 小節\n'`; `v write linkdoc.md $'# 連結\n\n[a](' `; `v open linkdoc.md`.

- **Autocomplete.** `v wait --doc-includes '[a]('`; `v type --end o`; wait ~1 s; `v state` → `autocompleteOptions` includes `other.md`.
- **Broken link.** `v type --end $'\n\n[壞](missing.md) [好](other.md)'`; `v state` → `brokenLinks` has one entry `kind: missing-file`, `text: 壞`, none for `好`.
- **Proof.** `v screenshot links`.

## Gotchas

- Untitled documents have no base folder: only anchors are offered.
- Autocomplete is suppressed inside code, math, HTML and during IME composition.
- Broken-link marking is debounced; `wait` on `[data-broken-link]` rather than sleeping.
