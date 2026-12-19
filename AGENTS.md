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
- **Summary language & format**: Write the summary in Traditional Chinese (Taiwan usage), matching `CHANGELOG.md`: `**標題**：說明（#編號）`. Always end with the issue number the change closes (use the PR number when there is no issue); the maintainer only adds the PR number afterwards. `npm run check:rules` fails a changeset without it. Put only one change per changeset file (split multiple changes into separate files so `CHANGELOG.md` does not end up with nested lists), and do not create empty or placeholder changesets.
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

### 規則 ↔ 強制機制（`/correct`，#197）

下列錯誤都曾發生至少兩次。每一列都選了「做得到的最高層級」，並有測試重放過去的真實錯誤，證明檢查會失敗。**在本機與 CI 用同一個指令**：`npm run check:rules`（原始碼規則與 changeset）、`node --test tests/*.test.mjs`（含上述規則的測試）、`npm run check:bundle`（需先 `npm run build`）、`npm run check:privacy`（對 `origin/main` 的新增行做隱私掃描）。

| 錯誤類型（證據） | 強制機制 | 層級與為什麼不能更高 |
| --- | --- | --- |
| changeset 少了 issue 編號（0.12.0 的 #169、#170；0.13.0 的 #174） | `scripts/check-changesets.mjs`（檢查 `.changeset/*.md` 格式、單一變更、結尾 `（#編號）`，以及 0.12.0 起的 `CHANGELOG.md`）；重放：`tests/check-changesets.test.mjs` | 檢查（lint）。changeset 是自由文字，型別無法約束；編號要等人寫，無法由架構消除。 |
| 測試依賴時間（#131、#139、#167） | `tests/e2e/time.ts` 是唯一能等待牆鐘時間的地方（`settleLayout`、`quietPeriod`、`waitRealTime`）；`check-rules.mjs` 的 `no-wall-clock-wait` 擋下其他 `waitForTimeout`／`setTimeout`，錯誤訊息指向這三個 helper | 架構加檢查：能用狀態斷言（`expect.poll`）的地方不需要等，剩下的情形集中到一個檔案、必須說明意圖。vitest 的 `setTimeout(…, 0)` 只是讓出事件迴圈，不在規則內。 |
| e2e 用小寫 `Shift+<字母>` 按鍵，Windows 上 Mod-Shift-z 變成再復原一次（#227、#231） | `check-rules.mjs` 的 `e2e-shift-lowercase` 擋下 e2e 字串中的 `Shift+<小寫字母>`，錯誤訊息說明 Playwright 送出的 key 與真實鍵盤不同；刻意要測小寫的情形只能用 `helpers.ts` 的 `pressLowercaseShiftChord()`；重放：`tests/check-rules.test.mjs` | 檢查。按鍵字串是自由文字，型別無法約束。 |
| 用主機平台規則處理路徑或換行（#175、#144、Windows 的 `/` 絕對路徑） | `scripts/platform-path.mjs` 的 `pathFor(platform)`；`host-path-in-platform-function` 擋下在帶 `platform` 參數的函式內直接用 `node:path` 的 `resolve`／`join` 等；`clipboard-eol` 要求讀剪貼簿文字的 e2e 使用 `helpers.ts` 的 `normalizeEol` | 檢查。「目標平台」與「主機平台」在型別上都是字串路徑，型別區分不出來。 |
| 測試 fixture 用真實家目錄路徑（#145、#157、#164） | `scripts/privacy_scan.py`（與本機 pre-commit 同一份規則，加上 Windows 家目錄規則）由 CI 的 `repo-rules` job 對 PR 新增行執行；`tests/privacy-scan.test.mjs` 若規則與本機版不同步會失敗 | 檢查。內容是任意字串，型別無法約束。fixture 路徑請只用 `/tmp/kalamos-test` 或 `C:/Temp/Kalamos-Test`。 |
| formal 同步依賴 commit SHA（#205、#213：squash 合併後 sync commit 不存在，卡住 0.15.3） | **已結構化**：`formal/save-safety/sync.json` 記錄涵蓋檔案的內容 hash，`sync-check.mjs` 只比對目前檔案內容（不讀 git 歷史）；錯誤訊息指出變更的檔案、重新檢查與 `--update` 的指令；重放：`tests/formal-sync-check.test.mjs` | 架構。同步依據改成內容後，squash／rebase／cherry-pick 不影響結果。`--update` 是否在檢查模型之後才執行無法由程式判斷，由 SKILL.md 流程規範（判斷題）。 |
| 截圖截到其他 App 或整個螢幕（#219：`screencapture`） | `check-rules.mjs` 的 `no-screen-capture` 擋下 `scripts/`、`.claude/skills/` 的 `screencapture`，錯誤訊息指向 `v screenshot`／`smoke_capture_webview`／WebDriver `captureScreenshot`；重放：`tests/check-rules.test.mjs`；`smoke_capture_webview` 在 `check-no-smoke-in-binary.mjs` 標記中 | 檢查。截圖由 App 內 WKWebView 自己渲染（架構），但「有人又呼叫螢幕擷取工具」只能靠檢查擋。 |
| 驗證腳本用 AppleScript 切前景搶走使用者焦點（#244：`osascript` + `activate`／`frontmost`，造成 #238 誤報） | `check-rules.mjs` 的 `no-osascript-focus` 擋下 `scripts/`、`.claude/skills/`（含 `.md`）裡搭配 `activate` 或 `frontmost` 的 `osascript`，錯誤訊息指向 `v focus`／`v blur`；重放：`tests/check-rules.test.mjs` | 檢查。聚焦觸發已改由 WebView 內合成 `focus`／`visibilitychange`／`blur` 事件（架構），但「有人又呼叫 `osascript` 搶前景」只能靠檢查擋。 |
| 主 chunk 一直變大（#146 之後 340 kB → 455 kB） | `scripts/check-bundle-size.mjs` + `scripts/bundle-budget.json`（ratchet：基準值＋容許成長；調高基準必須在同一個 PR 的 `history` 寫明原因，否則失敗）；CI 在 build 後執行 | 檢查。大小是 build 結果，只有建置後才知道。 |
| 只在正式 build 才會壞的呼叫（#192 `markdown()` 被 build plugin 換成會 throw 的 stub） | **已結構化**：`check-rules.mjs` 的 `lang-markdown-stub` 只允許已知安全的 `@codemirror/lang-markdown` 匯出，並擋下 `import *`、動態 `import()`、re-export；`tests/no-markdown-stub-call.test.mjs` 執行它；plugin 的 `buildEnd` 在套件版本變動時讓 build 失敗；真實 App smoke 驗證正式 build 能啟動 | 檢查。plugin 在 build 時才替換，dev 與 vitest 看不到 stub，所以型別與單元測試都抓不到。其他 plugin 沒有替換程式碼（`kalamos-strip-fontsource-woff` 只改 CSS、`kalamos-export-fonts` 是虛擬模組）。 |

**例外**：規則允許在違規行（或上一行）加註解 `rule-exception(<規則 id>): reason="…" expires=YYYY-MM-DD approved-by="…"`，三個欄位都必填且不可過期。**`approved-by` 必須是真人維護者；agent 不得代填**，需要例外時請留空並回報 PM，檢查會一直失敗直到維護者填寫。目前沒有任何例外。

### Formal verification: save safety

Changes to `save_file_checked`, `record_self_write`, history snapshots, `src/external-changes/`, or autosave / `persistFileToPath` in `src/main.ts` must keep the TLA+ model in step. Run `node formal/save-safety/sync-check.mjs` and `node formal/save-safety/run.mjs` (about 5 s, needs Java); after re-checking the model, record it with `sync-check.mjs --update` (content hashes in `sync.json`, no commit SHA); the workflow is in `.claude/skills/save-safety-formal/SKILL.md`. Never weaken a property to make `base` pass.
### Verifying changes in the real app

- **Real-app verification**: for changes that touch Rust IPC, file I/O, the file watcher, smart paste, PDF export or tabs, drive the real macOS app with the `verify` skill (`.claude/skills/verify/SKILL.md`; map in `features/`) instead of relying on IPC-mock Playwright alone. Evidence goes to the gitignored `.verify-evidence/`. When you add a user-facing feature, add or update its file in `.claude/skills/verify/features/`.
