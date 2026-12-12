# Kalamos guidelines

## Product principles

Every change must fit both principles (see `docs/PRD.md` §0):

1. **Single-machine**: a local, offline desktop editor for plain `.md` files on macOS and Windows. No web or mobile versions, no accounts, servers or built-in cloud sync. Network access is only allowed for features the user explicitly triggers (image upload, update check), and those must be possible to turn off.
2. **Usable and simple**: polish the core writing experience before adding platform features such as extension marketplaces or external control APIs. Prefer good defaults over new settings.

Proposals that do not fit get a reply and the `not-planned: 不符合產品精神` label. Keep them open, but do not implement them.

## Changesets

- **Scope**: Include a `.changeset/<name>.md` file in the same PR for any user-visible app change (new features, bug fixes, or behavior changes; see the [release guide](docs/release.md)). Do not proactively add a changeset for documentation, product page, CI, or internal refactoring changes—the maintainer decides whether to include those in the release notes.
- **External contributors**: A missing changeset on an external-contributor PR does not block review or merge; the maintainer adds it when needed.
- **Bump type**: Use `minor` for new features and `patch` for bug fixes and small improvements. There is currently no need for `major` bumps.
- **Summary language & format**: Write the summary in Traditional Chinese (Taiwan usage), matching `CHANGELOG.md`: `**標題**：說明（#PR）`. Omit `（#PR）` when the PR number is unknown; the maintainer will add it. Put only one change per changeset file (split multiple changes into separate files so `CHANGELOG.md` does not end up with nested lists), and do not create empty or placeholder changesets.
- **Writing files as an agent**: `npm run changeset` is interactive, so write the file directly using a kebab-case filename (e.g., `.changeset/ctrl-wheel-zoom.md`) with `"kalamos"` quoted in the YAML front matter:

```md
---
"kalamos": minor
---

**Ctrl + 滾輪縮放**：按住 Ctrl 滾動滑鼠滾輪即可縮放介面（#112）。
```

## Development checks & conventions

- **Checks**: Run the relevant checks before finishing:
  - `npx biome ci`
  - `npx tsc --noEmit`
  - `npx vitest run`
  - `CI=1 npx playwright test`
- **READMEs**: Keep all four README files in sync (`README.md`, `README.zh-TW.md`, `README.ja.md`, `README.ko.md`) when updating user-facing documentation.
- **Cross-platform**: Kalamos targets both macOS and Windows—account for platform-specific shortcuts, menus, file paths, and native behavior when making changes.

### Structural invariants & automated checks

| 關注點 | 強制驗證機制 | 說明 |
| --- | --- | --- |
| 智慧貼上的結構正確性 | fixture 語料（`src/editor/__fixtures__/smart-paste/`）加上不變量與屬性測試（`src/editor/smart-paste-invariants.test.ts`） | 透過 `createMarkdownSupport()` 驗證表格二維格線（含 `colspan`／`rowspan`、`<br>`、儲存格清單）、清單結構與 `<br>` 以外無 HTML 標籤；**新增支援來源或修補貼上結構問題時，必須在 `src/editor/__fixtures__/smart-paste/` 補上對應的表格與清單 fixture**。 |

### Formal verification: save safety

Changes to `save_file_checked`, `record_self_write`, history snapshots, `src/external-changes/`, or autosave / `persistFileToPath` in `src/main.ts` must keep the TLA+ model in step. Run `node formal/save-safety/sync-check.mjs` and `node formal/save-safety/run.mjs` (about 5 s, needs Java); the workflow is in `.claude/skills/save-safety-formal/SKILL.md`. Never weaken a property to make `base` pass.
