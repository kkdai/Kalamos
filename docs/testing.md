# 自動化測試與真實 App 煙霧測試

Kalamos 的自動化測試分為兩層：

1. **單元與 Mock E2E（`.github/workflows/ci.yml`）**：Vitest、Node 腳本測試、Rust `cargo test` 與約 250 個 Playwright 瀏覽器 E2E（使用 IPC mock，涵蓋絕大多數編輯器與介面邏輯）。
2. **真實 App 煙霧測試（`.github/workflows/smoke.yml`）**：實際建置並啟動 Tauri 桌面 App，驗證 Rust 與 WebView 的真實 IPC 串接、磁碟讀寫、PDF 匯出與內建字型嵌入（#157），以及重開後的視窗位置與分頁還原（#163、#169）。

## 涵蓋項目

每個平台（macOS 與 Windows）都會連跑兩次啟動（Phase 1 → 正常關閉 → Phase 2 重開），驗證以下 6 項：

1. **啟動與主視窗**：App 正常啟動、主視窗具正尺寸，全程沒有未捕捉的 JS 錯誤或 `unhandledrejection`。
2. **開啟 `.md` 檔案**：透過真實 `open_with` 管線開啟測試用 `.md` 檔，編輯器正確顯示中英文、粗體與程式碼區塊。
3. **編輯與存檔**：在編輯器插入內容並觸發 `file.save`（走真實 `save_file_checked` IPC），驗證磁碟上的 `.md` 檔內容一致。
4. **智慧貼上（Lazy Chunk）**：在真實 App 編輯器派發含合併儲存格（`colspan`）、儲存格內 `<br>` 與全形項目符號清單的 `ClipboardEvent`／`DataTransfer` 貼上事件，驗證正式 build 中延遲載入的轉換器能正常執行並將正確的 Markdown 寫回磁碟（#194）。
5. **匯出 PDF 與內嵌字型**：觸發 `file.exportPdf`（走真實 `buildExportHtml` 與 Rust `export_pdf` IPC），驗證產生的 PDF 存在、結構可解析（`%PDF-`、`%%EOF`、頁數 ≥ 1），並嵌入內建字型（Source Serif 4 / Noto Serif TC / Inter / Noto Sans TC / JetBrains Mono）。
6. **關閉後重開還原**：開啟第二個分頁並移動／縮放視窗後正常關閉（觸發 `CloseRequested` 與 `RunEvent::Exit`），以同一個隔離的 app data 目錄重開，驗證視窗位置／大小還原、兩個分頁與作用中分頁還原，以及點擊延遲載入分頁能正確讀取先前存檔的編輯內容。

## 設計與取捨

| 面向 | 做法 | 原因 |
| --- | --- | --- |
| **Windows 驅動** | 官方 `tauri-driver`（固定版本 `2.1.0`）+ `msedgedriver` + 零依賴 Node W3C WebDriver 客戶端（`scripts/smoke-windows.mjs`） | 採用官方 WebDriver 方案，不引入額外 npm 套件，避免拖慢所有 CI job 的 `npm ci`。 |
| **macOS 驅動** | 僅在 Cargo feature `smoke-test` 啟用時編譯的 `src-tauri/src/smoke.rs` + `smoke_macos_driver.js`（由 `scripts/smoke-macos.mjs` 啟動並驗證） | `tauri-driver` 不支援 macOS 的 `WKWebView`。 |
| **建置組態** | `cargo build --features smoke-test,tauri/custom-protocol`（debug profile 內嵌正式 `dist/`） | 內嵌與正式版相同的 Vite 產物、保留 WebView2 遠端除錯能力供 `tauri-driver` 連線，且建置速度快、可共用 Rust cache。 |
| **資料隔離** | `KALAMOS_SMOKE_DATA_DIR` 透過 Tauri `app_directories_override` 指向暫存目錄，並將 identifier 改為 `io.kalamos.app.smoke`（macOS 額外啟用 `incognito`） | 絕不碰觸使用者本機設定、歷史、恢復檔、單一實例鎖或 `/Applications/Kalamos.app`。 |
| **正式版零測試碼保證** | 三重防護：① 預設不啟用 `smoke-test` feature；② `smoke.rs` 內含 `#[cfg(not(debug_assertions))] compile_error!(...)` 禁止在 release 編譯；③ `ci.yml` 與 `release.yml` 皆執行 `scripts/check-no-smoke-in-binary.mjs` 掃描二進位檔確認不含任何 smoke 標記。 | 確保 `dist/` 與正式版二進位檔完全不含任何測試程式碼或 hook。 |

## 在本機執行煙霧測試

### macOS

> **安全提醒**：腳本會直接從 Cargo `target` 目錄啟動建置產物，並把測試檔案與隔離的 app data 放在 `/tmp/kalamos-test/` 底下（通過後自動清理）。**不會**動到 `/Applications`，也不會影響正在執行的 Kalamos。

```bash
# 1. 建置前端 dist/
npm run build

# 2. 建置含 smoke-test feature 的 debug binary（內嵌 dist/）
cargo build --manifest-path src-tauri/Cargo.toml --features smoke-test,tauri/custom-protocol

# 3. 執行 macOS 真實 App 煙霧測試
node scripts/smoke-macos.mjs
```

若有自訂 `CARGO_TARGET_DIR`，請於步驟 2 與 3 加上相同環境變數，或用 `--binary <路徑>` 指定執行檔；若失敗或需保留暫存檔案與 log 除錯，可加上 `--keep-artifacts` 或設定 `KALAMOS_SMOKE_ARTIFACT_DIR=/tmp/kalamos-test/smoke-artifacts`。

### Windows（PowerShell）

```powershell
# 1. 安裝固定版本的 tauri-driver（首次執行）
cargo install tauri-driver --version "=2.1.0" --locked

# 2. 確認本機有與 WebView2 主版本相符的 msedgedriver.exe
$edgeDriver = .\scripts\setup-msedgedriver.ps1 | Select-Object -Last 1

# 3. 建置前端 dist/ 與含 smoke-test feature 的 debug binary
npm run build
cargo build --manifest-path src-tauri\Cargo.toml --features smoke-test,tauri/custom-protocol

# 4. 執行 Windows 真實 App 煙霧測試
node scripts\smoke-windows.mjs --native-driver "$edgeDriver"
```

> **Windows 權限提醒（WebView2 Runtime ≥ 150）**：WebView2 Runtime 150 起在高權限（系統管理員 / High Integrity）行程中會忽略 `msedgedriver` 注入的 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`（見 `tauri-apps/wry#1782`、`MicrosoftEdge/WebView2Feedback#5645`），導致連線逾時並報 `DevToolsActivePort file doesn't exist`。在本機請使用一般使用者權限（Medium Integrity）的終端機執行；GitHub Actions `windows-latest` 預設為系統管理員，因此 `.github/workflows/smoke.yml` 會以 SHA-256 校驗後的固定版本 `gsudo v2.6.1 --integrity Medium` 降權執行。

## 互動式驗證（`/verify` skill，#199）

固定的 6 步煙霧測試無法驗證 agent 剛改的功能。`.claude/skills/verify/` 以同一套 `smoke-test` feature 提供**逐步驅動**介面：`KALAMOS_SMOKE_MODE=interactive` 時，WebView 內的 `smoke_interactive_driver.js` 輪詢 `KALAMOS_SMOKE_CTL_DIR` 的指令檔，由 `node .claude/skills/verify/verify.mjs <launch|doctor|open|type|paste-html|menu|shortcut|read-doc|read-disk|external-write|screenshot|cleanup …>` 一次執行一步並回傳結果。證據（log、截圖、文件內容）寫入被 gitignore 的 `.verify-evidence/<run-id>/`，`cleanup` 之後仍保留。Feature map 見 `.claude/skills/verify/features/`。僅支援 macOS；Windows 仍使用上述 WebDriver 煙霧測試。新增的 `smoke_ctl_*` 指令也列入 `check-no-smoke-in-binary.mjs` 的標記，正式版不會包含。

## 驗證正式版不含測試碼

```bash
# 預設建置（未啟用 smoke-test）必須通過檢查
cargo build --manifest-path src-tauri/Cargo.toml --bin kalamos
node scripts/check-no-smoke-in-binary.mjs src-tauri/target/debug/kalamos
```

若嘗試以 `--release --features smoke-test` 建置，Rust 會在編譯階段直接以 `compile_error!` 中止。

## 驗證煙霧測試能抓到 IPC 破壞

若想在本機確認煙霧測試對真實 IPC 錯誤敏感，可暫時在 `src-tauri/src/files.rs` 的 `save_file_checked`（主程式存檔呼叫的 IPC command）開頭回傳 `Err(AppError::new(ErrorKind::Io, "simulated save failure"))`，重新建置 smoke binary 後執行 `node scripts/smoke-macos.mjs`（或 `smoke-windows.mjs`），Step 3 會立即偵測到狀態列錯誤並以非零結束碼失敗，同時保留失敗 log 與截圖。測試完畢記得還原該暫時修改。

**截圖只擷取 App 自己的內容（#219）**：verify 的 `v screenshot` 與 macOS 煙霧測試失敗時的截圖，都是由 App 內的 `smoke_capture_webview`（`src-tauri/src/smoke_snapshot.rs`，`WKWebView takeSnapshot`）把 WebView 內容存成 PNG，不是螢幕擷取：疊在 Kalamos 上的其他 App 視窗、整個桌面都不會入鏡，也不需要「螢幕錄影」權限；原生選單、標題列與系統對話框不在圖內（這些只存 state）。macOS 煙霧測試若逾時或程序已結束，App 無法自拍，artifact 裡就沒有 PNG（只有 log 與報告）。Windows 煙霧測試用 WebDriver 的 `takeScreenshot`（msedgedriver 擷取 WebView2 頁面本身，只有瀏覽器內容，不含桌面或其他視窗）。`scripts/` 與 `.claude/skills/` 禁止呼叫 `screencapture`，由 `npm run check:rules` 的 `no-screen-capture` 規則擋下；`smoke_capture_webview` 也列入 `check-no-smoke-in-binary.mjs` 的標記，正式版不會包含。
