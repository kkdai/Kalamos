<p align="center">
  <img src="site/assets/kalamos-icon.svg" alt="Kalamos 圖示" width="96" height="96" />
</p>

<h1 align="center">Kalamos</h1>

<p align="center">
  <strong>Write, and it appears. ／ 落筆即成文</strong><br />
  Typora 風格的所見即所得（WYSIWYM）macOS / Windows Markdown 桌面編輯器，基於 Tauri 2 與 CodeMirror 6 打造。<br />
  免費、完全離線、免帳號、無遙測。
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <strong>繁體中文</strong> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="site/assets/screenshots/hero-live-preview-zh-TW.png" alt="Kalamos 在 Papyros 淺色主題下的即時預覽畫面" width="820" />
</p>

> **Kalamos**（*κάλαμος*，讀音 *KA-la-mos*）是古希臘文「蘆葦筆」的意思。介面如一張安靜的莎草紙，工具只在需要時出現，所有文件都以標準可攜的 GitHub Flavored Markdown（GFM）儲存於本機。

---

## 功能一覽

### 即時預覽編輯（WYSIWYM）
- **單一視窗即時渲染**（`ED-01`）：標題、**粗體**、*斜體*、~~刪除線~~、`行內程式碼`、連結、引用、水平線與清單在輸入結尾符號的當下立即渲染；游標移開時自動隱藏語法符號，回到該區塊時柔和浮現。
- **原始碼模式**（`ED-02`）：按 `Cmd+/` 隨時切換純 Markdown 原始碼，並保留游標位置。
- **中英混排與輸入法友善**：完整支援中文全形標點旁的粗斜體解析；CJK 輸入法組字期間凍結裝飾更新避免畫面跳動；未修改內容直接存檔時原樣保留 CRLF/LF 換行與 UTF-8 BOM。
- **清單與任務清單**（`ED-04`）：支援項目符號清單、編號清單與可點擊勾選的 GFM 任務清單（`- [ ]` / `- [x]`）；`Tab` / `Shift+Tab` 縮排調整層級，智慧 `Enter` / `Backspace` 延續或跳出清單與引用，並提供清單類型切換快捷鍵。
- **連結與標題書籤**（`ED-05`）：支援外部網址（`http://`、`https://`、`mailto:`）、相對路徑 `.md` 連結、文內 `#標題` 錨點跳轉，以及 `Cmd+Shift+C` 複製標題書籤連結。
- **連結自動完成**：輸入 `[文字](` 時列出側欄資料夾（沒有的話是目前檔案所在資料夾）內的 Markdown 檔，以模糊比對篩選並插入相對路徑；`](#` 會列出本文件的標題錨點（規則與標題書籤相同），`other.md#` 則列出該檔案的標題。以 `↑`／`↓`、`Enter`、`Tab`、`Esc` 操作；輸入法組字中，以及程式碼、數學、Front Matter 內不會觸發，未命名的文件只提供錨點。詳見 [docs/links-and-outline.md](docs/links-and-outline.md)。
- **失效連結提示**：在即時預覽中，相對路徑連到不存在的檔案、本檔（`#標題`）或其他檔案（`other.md#標題`）的標題錨點不存在、本機圖片找不到時，會以紅色虛線底線標示（圖片則顯示缺失框），滑鼠移上去會顯示原因。外部網址不檢查（不會連網），原始碼模式不標示；檔案在 Kalamos 以外被建立、刪除或改名後，標示會自動更新。詳見 [docs/links-and-outline.md](docs/links-and-outline.md)。
- **進階區塊與即時目錄 `[TOC]`**（`ED-06`、`ED-07`）：支援引用區塊、水平線、將 YAML Front Matter 顯示為文件資訊卡片（支援清單與巢狀欄位，點一下即可就地編輯原文）、滑鼠懸停預覽且可點擊跳轉的註腳，以及隨標題即時更新的 `[TOC]` 目錄。
- **Emoji 自動完成**（`ED-08`）：輸入 `:名稱` 離線提示 GitHub `gemoji` 候選清單（首次觸發才延遲載入）。
- **自動配對**（`ED-09`）：預設自動配對半形與中文全形括號引號（`() [] {} "" ''` 與 `「」『』（）【】《》“”‘’`，`Cmd+Opt+P` 切換）與 Markdown 符號 `* _ ` ~` 及程式碼圍欄（`Cmd+Opt+Shift+P` 切換）；補齊後按 `Cmd+Z` / `Ctrl+Z` 可只移除自動補上的結尾符號；修改既有文字時不會干擾（同一行前方已有未成對符號，或在程式碼、數學公式、Front Matter、連結網址、HTML 內時不補齊），行首輸入 ```` ``` ```` 後按 Enter 會自動補上結尾圍欄。可在偏好設定關閉。
- **`/` 插入選單**：在空白行開頭輸入 `/`，以中英文關鍵字模糊搜尋（`/表格`、`/code`、`/數學`、`/範本`、`/片段`），即可插入標題、清單、引言、表格、程式碼區塊、數學區塊、Mermaid 圖表、分隔線、註腳、圖片、範本與程式碼片段，不必記語法。按一次 `Cmd+Z` / `Ctrl+Z` 就能還原插入。可在偏好設定關閉。

### 智慧貼上
- **網頁內容自動轉成 Markdown**：從網頁、Google Docs、Microsoft Word 或 GitHub 複製內容後照常貼上（`Cmd+V` / `Ctrl+V`），Kalamos 會把剪貼簿中的 HTML 轉成乾淨的 GFM Markdown：標題、粗體、斜體、刪除線、行內程式碼與程式碼區塊（能判斷時保留語言標記）、連結（自動移除 `utm_*` 等追蹤參數）、遠端圖片網址、清單與任務清單、引用及表格。從 Google Sheets、Excel 貼上的表格會保留結構：合併儲存格以空格補齊，每個值都留在原本的欄，儲存格內的換行也會保留；以「・」「-」等符號分行或分段排成的條列會轉成 Markdown 清單。游標在程式碼區塊、行內程式碼、數學公式、YAML Front Matter 或表格內，或是貼上從 Kalamos 本身複製的 Markdown 時，一律貼上純文字。按一次 `Cmd+Z` / `Ctrl+Z` 即可復原整段貼上的內容。
- **貼上純文字**（`Cmd+Opt+Shift+V` / `Ctrl+Alt+Shift+V`，**編輯 > 貼上純文字**）：不做任何轉換，直接貼上剪貼簿中的文字。若要完全關閉智慧貼上，請在 **偏好設定 → 編輯器** 取消勾選「**貼上網頁內容時轉成 Markdown**」。詳見 [docs/smart-paste.md](docs/smart-paste.md)。

### 表格
- **所見即所得 GFM 表格**（`BL-01`）：直接在表格儲存格內編輯文字，支援 `Tab` / `Shift+Tab` / `Enter` 移動游標，按 `Cmd+Enter` 跳出表格。
- **快速插入**：按 `Cmd+Opt+T` 開啟「插入表格」對話框（支援格線預覽選取或輸入列數與欄數），或在段落行尾輸入 `|a|b|` 後按 `Enter` 直接轉成表格。
- **浮動工具列與右鍵選單**：游標進入表格時，上方自動保留空間顯示浮動工具列（不遮擋文字、捲動位置不跳動），並提供完整右鍵選單。
- **結構與對齊操作**：支援增刪列與欄、拖曳欄界調整寬度、靠左／置中／靠右切換、左右移動欄位、刪除表格，所有操作皆為單一步驟復原，並依中文全形字寬（寬度 2）自動對齊原始碼管線。詳見 [docs/tables.md](docs/tables.md)。
- **表格欄位排序**：在表格工具列或右鍵選單，依此欄遞增或遞減排序。支援數字、日期與依介面語言排序（含中文筆畫與自然數字順序，「第2章」會排在「第10章」前面）；空白格固定排在最後，值相同的列維持原順序，按一次 `Cmd+Z` / `Ctrl+Z` 即可還原。

<p align="center">
  <img src="site/assets/screenshots/table-editor.png" alt="Kalamos 視覺化表格編輯與浮動工具列" width="760" />
</p>

### 數學公式、圖表與程式碼區塊
- **程式碼區塊**（`BL-02`）：內建 100 種以上程式語言語法高亮（`@codemirror/language-data`），搭配低飽和度主題配色，並可隨時切換行號顯示（`Cmd+Opt+L`）。
- **程式碼區塊工具列**：游標進入程式碼區塊時出現工具列，可搜尋並切換語言、設定檔名（游標離開後顯示在區塊上方）、高亮選取的行（也可以點行號）、把某些行標成新增或刪除（綠色、紅色），以及一鍵複製（複製出來的是乾淨的程式碼，不含標記）。語法由 Kalamos 幫你寫，每個操作都能用一次 `Cmd+Z` / `Ctrl+Z` 還原，匯出 PDF 時會保留檔名與高亮。
- **引用本機原始碼片段**：用 **段落 > 插入程式碼片段…**（或 `/片段`）搜尋資料夾中的程式檔，在預覽中拖選行數（或直接輸入 `40-62`），就會插入那幾行，並記住檔案與行數。之後原始檔改了，區塊會提示「原始檔已變更」，由你按「從原始檔更新」才會更新（可還原）；Kalamos 不會自動改寫你的文件。只讀取本機檔案，不會連網。
- **數學公式**（`BL-03`）：離線 MathJax 3 SVG 渲染行內 `$...$` 與區塊 `$$...$$` 公式，內建 `ams`、`mhchem`（化學式）、`bbox` 與 `newcommand` 擴充；僅渲染視口內可見公式；編輯區塊公式時於下方即時預覽；可切換 AMS 自動連續編號（`Cmd+Opt+N`）。
- **圖表渲染**（`BL-04`）：支援 `mermaid`、`flow`（flowchart.js 語法）與 `sequence`（js-sequence-diagrams 語法），離線渲染為與主題色票一致的淨化 SVG，並提供即時預覽與附帶行號的語法錯誤提示。

<p align="center">
  <img src="site/assets/screenshots/math-diagrams.png" alt="Kalamos 渲染 MathJax 公式與 Mermaid 圖表" width="760" />
</p>

### 圖片與圖床上傳
- **行內圖片預覽**（`IM-01`）：直接於文內顯示本機與遠端圖片。
- **拖放與剪貼簿貼上**（`IM-02`）：拖入或貼上圖片時自動複製到文件旁的 `assets/` 資料夾（或於 **偏好設定 > 圖片** 設定「貼上圖片存放資料夾」）並寫入相對路徑連結，編輯器立即預覽。資料夾可填相對於文件的路徑（例如 Jekyll 文章在 `_posts/` 時填 `../images`）、絕對路徑（如 `/path/to/blog/images`）或以 `~` 開頭；留空則存到 `assets/`。設定了資料夾時，貼上或拖放的圖片不會自動上傳，需要時再手動執行「上傳圖片」。詳見 [docs/image-upload.md](docs/image-upload.md)。
- **圖片尺寸調整**（`IM-03`）：支援以 HTML `<img>` 標籤指定 `width`、`height` 或 `style="zoom: ...%"` 縮放比例。
- **圖片根目錄**（`IM-04`）：按 `Cmd+Opt+R` 設定（`Cmd+Opt+Shift+R` 清除）或在 YAML Front Matter 設定 `typora-root-url`，讓 `/img/a.png` 這類根路徑在靜態部落格寫作時正確解析。
- **自訂上傳指令**（`IM-05`）：按 `Cmd+Opt+U`（或開啟 `uploadOnInsert`）呼叫外部 CLI 工具（如 PicGo CLI）上傳本機圖片並自動替換為遠端網址；基於安全考量，上傳指令僅能透過 `settings.json` 設定。詳見 [docs/image-upload.md](docs/image-upload.md)。

### 匯出與匯入
- **複製為富文字 / HTML**（`Cmd+Opt+Shift+C` / `Ctrl+Alt+Shift+C`，**編輯 > 複製為富文字**）：一鍵將選取範圍或整份文件（自動排除 YAML front matter）以精簡富文字 HTML 與純文字 Markdown 寫入剪貼簿，直接貼到 Gmail、Google Docs、Medium、Notion 或 Facebook。數學公式與 Mermaid 圖表自動轉為 PNG 圖片；本機圖片於有設定圖床時自動上傳取網址，未設定時於離線以大小受限的 `data:` URI 內嵌。詳見 [docs/rich-text-copy.md](docs/rich-text-copy.md)。
- **原生 PDF 匯出**（`EX-01`，`Cmd+Shift+E`）：自動進行 A4 分頁並寫入對應標題層級的巢狀 PDF 書籤，完整保留數學公式與圖表（macOS 使用 `WKWebView`、`NSPrintOperation` 與 `PDFKit`；Windows 使用無頭 Microsoft Edge 或 Google Chrome）。
- **Pandoc 多格式匯出**（`EX-02`，`Cmd+Opt+E`）：支援匯出 **DOCX**、**ODT**（OpenOffice / LibreOffice）、**LaTeX**、**MediaWiki** 與 **EPUB**（需選用安裝 Pandoc），自動轉換 `[TOC]`、本機圖片路徑與 `<img>` 尺寸。
- **Pandoc 匯入**（`EX-03`，`Cmd+Opt+I`）：可將 **DOCX**、**ODT**、**EPUB**、**LaTeX**、**HTML** 與 **MediaWiki** 匯入為乾淨的 GFM Markdown，保留 `$...$` / `$$...$$` 數學公式並提取內嵌媒體（需 Pandoc 2.15 以上以啟用 `--sandbox`）。
- **在 Finder／檔案總管中顯示**：匯出 PDF、Pandoc 格式或匯入文件完成時，狀態列會在完成訊息旁顯示「**在 Finder 中顯示**」（Windows 為「**在檔案總管中顯示**」）按鈕，點一下或用鍵盤操作即可開啟所在資料夾並選取該檔案；按鈕會在幾秒後隨訊息一起消失。

<p align="center">
  <img src="site/assets/screenshots/copy-rich-text.png" alt="Kalamos 複製為富文字後，狀態列顯示「已複製為富文字」" width="760" />
</p>

### 寫作模式
- **瀏覽投影片**（`F5`）：將目前的 Markdown 文件（含未儲存的修改）逐頁顯示。投影片、圖表和控制列沿用編輯器目前的配色，也支援自訂主題。先空一行，再輸入 `---` 即可分頁。若全文沒有最外層的水平分隔線，則以 `##` 二級標題分頁。按 `←` / `→` 換頁，按 `Esc` 回到編輯器。遠端圖片只顯示替代文字。為了讓投影片保持離線，含網址或 Mermaid 節點中繼資料的圖表會顯示原始碼。詳見 [docs/slides.md](docs/slides.md)。
- **Ataraxia 專注模式**（`WM-01`，`F8`）：柔和淡化當前段落、清單項目或選取範圍以外的所有區塊。
- **Stichos 打字機模式**（`WM-02`，`F9`）：打字與移動游標時始終讓當前行維持於畫面垂直中央。

### 主題系統
- **內建主題**（`TH-01`）：提供 **Papyros（莎草紙，淺色）**、**Melan（墨，溫潤深色）**、**Nyx（夜，近黑深色）** 與 **跟隨系統外觀**（可在 **偏好設定 → 外觀** 指定系統深色模式使用 Melan 或 Nyx），並內建開源中英文字體（`Source Serif 4`、`Noto Serif TC`、`Inter`、`Noto Sans TC`、`JetBrains Mono`）。
- **自訂 CSS 主題**：將 `.css` 檔案放入 `~/Library/Application Support/io.kalamos.app/themes/`（macOS）或 `%APPDATA%\io.kalamos.app\themes\`（Windows）即可覆寫 `--k-*` 色彩與排版變數、兩端對齊或標題自動編號，可由主題選單或 `Ctrl+Cmd+T`（Windows 為 `Ctrl+Alt+Shift+T`）循環切換。詳見 [docs/themes.md](docs/themes.md)。

<p align="center">
  <img src="site/assets/screenshots/dark-theme-melan.png" alt="Kalamos Melan 深色主題畫面" width="760" />
</p>

### 版本歷史與外部修改
- **本機版本歷史**（**檔案 > 瀏覽版本歷史…**）：每次存檔前自動在本機保留磁碟上的舊版本；可逐行比對所選版本與目前內容的差異，並將舊版本還原到目前分頁（不會直接寫入磁碟，可按 `Cmd+Z` / `Ctrl+Z` 復原）。自動存檔對同一檔案每 5 分鐘最多保留一版；預設每個檔案保留 50 版、總容量上限 200 MB，可在 **偏好設定 → 一般** 開關、調整上限或清除所有歷史。歷史只存在本機的應用程式資料目錄（`history/`）。詳見 [docs/version-history.md](docs/version-history.md)。
- **外部修改偵測**：監看所有已開啟的檔案。沒有未儲存的變更時，外部修改會自動重新載入並保留游標與捲動位置；有未儲存的變更時，以不阻斷編輯的橫幅讓你選擇「保留我的版本」或「載入磁碟版本」；檔案在外部被刪除或改名時會提示「另存新檔」或「在原路徑重新建立」。發生衝突時自動儲存會暫停，存檔前也會比對磁碟內容，避免覆寫外部修改。詳見 [docs/external-changes.md](docs/external-changes.md)。

<p align="center">
  <img src="site/assets/screenshots/version-history.png" alt="Kalamos 版本歷史視窗，左側為版本列表，右側為所選版本與目前內容的逐行差異" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/external-change.png" alt="Kalamos 偵測到外部修改時顯示的衝突橫幅，提供「保留我的版本」與「載入磁碟版本」" width="760" />
</p>

### 快速開檔、多分頁、搜尋與檔案管理
- **快速開檔與最近開啟**（`Cmd+P` / `Ctrl+P`）：模糊搜尋目前開啟資料夾內的 Markdown 檔並標亮命中字元（優先排序檔名、字首與連續命中）。輸入框為空時列出最多 20 筆最近開啟的檔案（不限資料夾）；按 `Enter` 依分頁規則開啟、`Cmd+Enter` / `Ctrl+Enter` 一律開在新分頁，原生選單列亦提供「**檔案 > 打開最近使用**」（含清除清單）。
- **多文件分頁**：在同一視窗同時開啟多份文件（`Cmd+T` / `Ctrl+T` 開新分頁、`Cmd+Shift+T` / `Ctrl+Shift+T` 重新開啟關閉的分頁、`Cmd+W` / `Ctrl+W` 關閉分頁、`Ctrl+Tab` / `Ctrl+Shift+Tab` 切換分頁、支援拖曳排序），各分頁獨立保留復原紀錄、游標與捲動位置，關閉視窗或結束前會檢查所有未儲存變更。
- **還原與重新開啟分頁**：在 **偏好設定 → 一般** 的「啟動時」選擇「**還原上次的資料夾與分頁**」（預設值）時，Kalamos 會記住已命名分頁的路徑、順序、作用中分頁以及游標與捲動位置，下次啟動時依序還原；非作用中的分頁等到切換過去時才載入，檔案不存在或無法讀取時會略過並在狀態列提示。**檔案 > 重新開啟關閉的分頁**（`Cmd+Shift+T` / `Ctrl+Shift+T`）會依「最後關閉、最先重開」的順序，還原最近關閉的最多 20 個已命名分頁，並回到原本的分頁位置、游標與捲動位置。
- **記住視窗大小與位置**：下次開啟時自動還原主視窗的大小、位置與最大化／全螢幕狀態；如果原本所在的外接螢幕已經拔掉，視窗會回到主螢幕並置中顯示。
- **文件內尋找取代與資料夾搜尋**：支援目前文件內尋找（`Cmd+F` / `Ctrl+F`）、尋找與取代（`Cmd+Opt+F` / `Ctrl+Alt+F`），以及在側欄對整個資料夾進行跨檔全文搜尋（`Cmd+Shift+F` / `Ctrl+Shift+F`）。
- **原生選單列與偏好設定**：macOS 與 Windows 皆提供原生系統選單列，並可按 `Cmd+,` / `Ctrl+,` 開啟偏好設定視窗調整一般、編輯器、外觀與圖片設定。
- **介面語言**：初次啟動或尚未指定語言時預設跟隨系統語言（系統語言為 `zh` 開頭時使用繁體中文，其餘使用英文）。可隨時在 **偏好設定 → 一般 → 介面語言**（**Preferences → General → Interface language**）切換繁體中文或英文；選擇 **立即重啟** 即可讓 App 介面與原生選單套用所選語言，或選擇 **稍後** 於下次開啟 Kalamos 時套用。
- **自動更新**：啟動後會在背景檢查經簽章驗證的新版本（可於 **偏好設定 → 一般** 開關），亦可隨時透過 **Kalamos > 檢查更新…**（macOS）或 **說明 > 檢查更新…**（Windows）手動檢查。有新版本時一律先詢問使用者並顯示更新摘要與下載進度，下載完成並確認所有未儲存文件後才會安裝並重啟。*（`0.7.0` 及更早版本需先從 GitHub Releases 手動更新一次才能使用自動更新；macOS 因採 ad-hoc 簽章，更新後若系統要求重新授權，請在 Finder 對 **Kalamos.app** 按右鍵選擇「打開」或執行 `xattr -cr /Applications/Kalamos.app`。）*
- **介面縮放**：按住 `Ctrl` 滾動滑鼠滾輪即可放大或縮小介面（macOS 與 Windows 皆適用），與「**檢視 > 放大／縮小／實際大小**」（`Cmd+Shift+=` / `-` / `0` 或 `Ctrl+Shift+=` / `-` / `0`）共用縮放比例。
- **側欄導覽**（`NV-01`、`NV-02`）：`Cmd+Shift+L` / `Ctrl+Shift+L` 切換側欄、`Cmd+Shift+O` / `Ctrl+Shift+O` 開啟資料夾，內建**檔案樹**、**檔案列表**（含摘要）、**大綱**（`Cmd+Shift+1` / `Ctrl+Shift+1`）與**資料夾搜尋**；支援新增、重新命名與移至垃圾桶，並監聽外部檔案變更（相容 iCloud Drive 與 Dropbox 資料夾）。
- **改名時更新其他筆記的連結**：在側欄為筆記、圖片或資料夾改名後，若有其他筆記的連結指向舊位置，會先列出每條連結的「舊 → 新」供勾選確認，再一併更新；已開啟的分頁以可復原的編輯修改，其餘檔案若已被外部修改則略過並回報，不會覆寫。
- **從範本新增文章**：**檔案 > 從範本新增…** 會依範本資料夾裡的 `.md` 範本建立文件（預設為 app data 下的 `templates/`，第一次使用時自動建立並附上示範範本；可在偏好設定中更改或打開資料夾）。範本支援 `{{title}}`、`{{slug}}`、`{{date}}`、`{{datetime}}`、`{{year}}`、`{{month}}`、`{{day}}` 變數，並可在 front matter 用 `kalamos-filename: "{{date}}-{{slug}}.md"` 指定檔名（建立後這一行會從新文件中移除）；沒有指定時會開成未命名分頁。同名檔案絕不覆蓋，會建議加上 `-2`。詳見 [docs/templates.md](docs/templates.md)。
- **大綱拖曳重排章節**：在側欄大綱拖曳標題，整個章節（含子章節與內容）會一起移動，並顯示插入線標示落點；不能拖進自己的子章節，標題層級不會改變，按一次 `Cmd+Z` 即可復原。聚焦在大綱項目時，按 `Opt+↑` / `Opt+↓`（Windows：`Alt+↑` / `Alt+↓`）可與同級章節互換位置。詳見 [docs/links-and-outline.md](docs/links-and-outline.md)。
- **即時字數統計**（`NV-03`）：狀態列顯示讀者可見字數（CJK 字元 + 英文單字）、字元數、行數與預估閱讀時間，框選文字時即時切換為選取範圍統計。
- **安全存檔與異常救回**：採用暫存檔原子更名寫入，存檔前會比對磁碟內容避免覆寫外部修改（取代原檔前會再確認一次，避免覆寫其他程式剛寫入的修改）；已命名文件停止輸入 1 秒後自動存檔；未命名草稿每 5 秒寫入救回快照，異常關閉重開後可一鍵還原。還原救回檔時，若檔案在外部被改過，會先跳出衝突提示，不會覆寫。
- **鍵盤快捷鍵速查表**（macOS `⌥⌘/`、Windows `Ctrl+Alt+/`，**說明 > 鍵盤快捷鍵…**）：依分類列出所有快捷鍵，並可輸入功能名稱或按鍵搜尋，按鍵標示會依平台顯示。
- **歡迎文件**：全新安裝後第一次開啟時，會自動在未命名分頁載入一份示範 Kalamos 功能的歡迎文件（不會寫入磁碟，支援繁體中文與英文）；之後可隨時從 **說明 > 歡迎文件** 重新開啟。
- **啟動更快**：數學公式（MathJax）、圖表（Mermaid 等）與匯出相關模組改為第一次用到時才載入，啟動時載入的主程式由約 970 kB 降至約 390 kB。

<p align="center">
  <img src="site/assets/screenshots/quick-open.png" alt="Kalamos Cmd+P 快速開檔面板，顯示模糊搜尋字元標亮與最近開啟標籤" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/shortcuts.png" alt="Kalamos 鍵盤快捷鍵速查表，依分類列出快捷鍵並提供搜尋欄" width="760" />
</p>

---

## 快捷鍵一覽

| 分類 | 功能 | macOS | Windows |
| --- | --- | --- | --- |
| **檔案與分頁** | 新增文件 | `Cmd+N` | `Ctrl+N` |
| | 新增分頁 | `Cmd+T` | `Ctrl+T` |
| | 重新開啟關閉的分頁 | `Cmd+Shift+T` | `Ctrl+Shift+T` |
| | 開啟檔案 | `Cmd+O` | `Ctrl+O` |
| | 快速開檔（模糊搜尋與最近開啟） | `Cmd+P` | `Ctrl+P` |
| | 開啟資料夾至側欄 | `Cmd+Shift+O` | `Ctrl+Shift+O` |
| | 儲存 / 另存新檔 | `Cmd+S` / `Cmd+Shift+S` | `Ctrl+S` / `Ctrl+Shift+S` |
| | 關閉分頁 | `Cmd+W` | `Ctrl+W` |
| | 下一個 / 上一個分頁 | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| | 偏好設定 | `Cmd+,` | `Ctrl+,` |
| **搜尋** | 在目前文件中尋找 | `Cmd+F` | `Ctrl+F` |
| | 尋找與取代 | `Cmd+Opt+F` | `Ctrl+Alt+F` |
| | 找下一個 / 找上一個 | `Cmd+G` / `Cmd+Shift+G` | `Ctrl+G` / `Ctrl+Shift+G` |
| | 在資料夾中搜尋 | `Cmd+Shift+F` | `Ctrl+Shift+F` |
| **檢視與模式** | 切換原始碼模式 | `Cmd+/` | `Ctrl+/` |
| | 顯示 / 隱藏側欄 | `Cmd+Shift+L` | `Ctrl+Shift+L` |
| | 顯示 / 隱藏大綱 | `Cmd+Shift+1` | `Ctrl+Shift+1` |
| | 大綱：移動章節（大綱聚焦時） | `Opt+↑` / `Opt+↓` | `Alt+↑` / `Alt+↓` |
| | 循環切換主題 | `Ctrl+Cmd+T` | `Ctrl+Alt+Shift+T` |
| | 瀏覽投影片 | `F5` | `F5` |
| | Ataraxia 專注模式 | `F8` | `F8` |
| | Stichos 打字機模式 | `F9` | `F9` |
| | 放大 / 縮小 / 實際大小 | `Cmd+Shift+=` / `-` / `0` | `Ctrl+Shift+=` / `-` / `0` |
| | 滾輪縮放 | `Ctrl` + 滾輪 | `Ctrl` + 滾輪 |
| **編輯** | 貼上純文字 | `Cmd+Opt+Shift+V` | `Ctrl+Alt+Shift+V` |
| **行內與清單** | 標題 1–6 / 內文段落 | `Cmd+1`–`6` / `Cmd+0` | `Ctrl+1`–`6` / `Ctrl+0` |
| | 粗體 / 斜體 / 刪除線 | `Cmd+B` / `Cmd+I` / `Cmd+Shift+D` | `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+D` |
| | 行內程式碼 | `Cmd+Shift+`` ` `` | `Ctrl+Shift+`` ` `` |
| | 插入 / 切換超連結 | `Cmd+K` | `Ctrl+K` |
| | 編號 / 項目符號 / 任務清單 | `Cmd+Shift+[` / `Cmd+Shift+]` / `Cmd+Shift+X` | `Ctrl+Shift+[` / `Ctrl+Shift+]` / `Ctrl+Shift+X` |
| | 列表縮排 / 反縮排 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | 複製標題書籤連結 | `Cmd+Shift+C` | `Ctrl+Shift+C` |
| **區塊與輸入** | 程式碼區塊 / 數學區塊 / 引用 | `Cmd+Opt+C` / `B` / `Q` | `Ctrl+Alt+C` / `B` / `Q` |
| | 切換程式碼行號 | `Cmd+Opt+L` | `Ctrl+Alt+L` |
| | 切換公式自動編號 | `Cmd+Opt+N` | `Ctrl+Alt+N` |
| | 切換括號 / Markdown 符號自動配對 | `Cmd+Opt+P` / `Cmd+Opt+Shift+P` | `Ctrl+Alt+P` / `Ctrl+Alt+Shift+P` |
| **表格** | 開啟插入表格對話框 | `Cmd+Opt+T` | `Ctrl+Alt+T` |
| | 移至下一格 / 上一格 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | 跳出表格 | `Cmd+Enter` | `Ctrl+Enter` |
| | 上方 / 下方插入列 | `Cmd+Opt+↑` / `Cmd+Opt+↓` | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| | 左側 / 右側插入欄 | `Cmd+Opt+←` / `Cmd+Opt+→` | `Ctrl+Alt+←` / `Ctrl+Alt+→` |
| | 刪除列 / 刪除欄 | `Cmd+Shift+Backspace` / `Cmd+Opt+Backspace` | `Ctrl+Shift+Backspace` / `Ctrl+Alt+Backspace` |
| | 欄靠左 / 置中 / 靠右對齊 | `Cmd+Opt+Shift+←` / `↑` / `→` | `Ctrl+Alt+Shift+←` / `↑` / `→` |
| **圖片** | 設定 / 清除圖片根目錄 | `Cmd+Opt+R` / `Cmd+Opt+Shift+R` | `Ctrl+Alt+R` / `Ctrl+Alt+Shift+R` |
| | 上傳本機圖片至圖床 | `Cmd+Opt+U` | `Ctrl+Alt+U` |
| **匯出與匯入** | 複製為富文字 / HTML | `Cmd+Opt+Shift+C` | `Ctrl+Alt+Shift+C` |
| | 匯出 PDF（含書籤） | `Cmd+Shift+E` | `Ctrl+Shift+E` |
| | 透過 Pandoc 匯出（DOCX/ODT/LaTeX/Wiki/EPUB） | `Cmd+Opt+E` | `Ctrl+Alt+E` |
| | 透過 Pandoc 匯入文件 | `Cmd+Opt+I` | `Ctrl+Alt+I` |
| **說明** | 鍵盤快捷鍵速查表 | `Cmd+Opt+/` | `Ctrl+Alt+/` |

> **完整快捷鍵清單**：在 App 內按 `Cmd+Opt+/`（Windows 為 `Ctrl+Alt+/`）或選擇 **說明 > 鍵盤快捷鍵…**，即可依分類瀏覽並搜尋所有快捷鍵。

> **快速開檔面板內操作**：以 `↑` / `↓`（macOS 亦支援 `Ctrl+N` / `Ctrl+P`）移動選取、`Enter` 開啟、`Cmd+Enter` / `Ctrl+Enter` 一律開在新分頁、`Esc` 關閉並回到原本編輯位置。

> **macOS 滾輪縮放提醒**：若已開啟 macOS 的 **輔助使用 → 縮放 → 使用捲動手勢與修飾鍵縮放**（預設修飾鍵為 `Control`），該手勢會先被系統攔截。

---

## 系統需求

- **macOS**：Apple Silicon（`aarch64`，M1 / M2 / M3 / M4）或 Intel（`x64`）。
- **Windows（實驗性）**：**Windows 10 / 11（x64）**，需具備 **Microsoft Edge WebView2 Runtime**（Windows 11 已內建；Windows 10 若未預載，安裝程式內的 bootstrapper 會自動下載並安裝）。無頭 A4 PDF 匯出與書籤生成會使用 **Microsoft Edge**（或以 Google Chrome 作為備援）。
- **選用相依**：**Pandoc**（匯入需 2.15 以上），僅在使用 DOCX / ODT / LaTeX / MediaWiki / EPUB 匯出與匯入時需要。

## 安裝方式

### macOS（Apple Silicon / Intel）

1. 前往 [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest) 下載對應架構的 `.dmg` 安裝檔：
   - **Apple Silicon（M1 / M2 / M3 / M4）**：`Kalamos_<版本>_aarch64.dmg`
   - **Intel Mac**：`Kalamos_<版本>_x64.dmg`
   - *（選用）* 可比對 `SHA256SUMS.txt` 驗證檔案校驗碼。
2. 開啟 `.dmg`，將 **Kalamos.app** 拖曳至 `/Applications`（應用程式）資料夾。
3. **開啟未公證的應用程式**：目前發佈版採用 ad-hoc 簽章，尚未經過 Apple 公證，首次開啟時可能會遇到 macOS Gatekeeper 阻擋，請用以下任一方式放行：
   - **方法一（Finder）**：在 **Kalamos.app** 上按右鍵（或 Control+點擊）→ 選擇「**打開**」→ 確認打開（或至 **系統設定 → 隱私權與安全性** 點選「**仍要打開**」）。
   - **方法二（終端機）**：移除隔離屬性：
     ```bash
     xattr -cr /Applications/Kalamos.app
     ```
4. **設為 .md 預設應用程式**：在 Finder 選取任一 `.md` 檔 →「**取得資訊**」（⌘I）→「**打開檔案的應用程式**」選 **Kalamos** →「**全部更改…**」。之後雙擊 `.md`、拖到 Dock 圖示或 `open -a Kalamos 檔案.md` 都會用 Kalamos 開啟。

### Windows（x64，實驗性）

> **實驗性、未簽章**：Windows 版目前為**實驗性**且**未簽章**（尚未進行 Windows 程式碼簽章）。執行安裝程式時若出現 Windows Defender SmartScreen 警告，請點選「**其他資訊**」→「**仍要執行**」。

1. 前往 [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest) 下載 Windows 安裝檔：
   - **NSIS 安裝程式（建議，免系統管理員權限）**：`Kalamos_<版本>_x64-setup.exe`
   - **MSI 安裝程式**：`Kalamos_<版本>_x64_en-US.msi`
   - *（選用）* 可比對 `SHA256SUMS.txt` 驗證檔案校驗碼。
2. 執行安裝程式；若 Windows Defender SmartScreen 跳出警告，請點選「**其他資訊**」→「**仍要執行**」。
3. **WebView2 與 PDF 匯出**：Windows 11 已內建 **WebView2** 與 **Microsoft Edge**；部分 Windows 10 環境（例如 LTSC 或較舊版本）若未預載 WebView2，`.exe`／`.msi` 安裝程式已內含 WebView2 bootstrapper，會自動下載並安裝。無頭 A4 PDF 匯出與書籤生成會使用 Microsoft Edge（或以 Google Chrome 作為備援）。
4. **檔案關聯**：安裝程式會自動註冊 `.md`、`.markdown`、`.mdown`、`.mkd`、`.mkdn`、`.mdwn`、`.mdtxt` 檔案關聯；在檔案總管雙擊或選擇「以 Kalamos 開啟」即可直接於執行中的視窗開啟。
5. **設定檔與自訂主題**：儲存於 `%APPDATA%\io.kalamos.app\`（`settings.json` 與 `themes\*.css`）。

---

## 從原始碼建置

### 環境需求
- **macOS**（Xcode Command Line Tools：`xcode-select --install`）或 **Windows 10/11**（Visual Studio 2022 C++ Build Tools 與 WebView2）
- **Node.js** 22 以上與 npm
- **Rust** stable 工具鏈（`rustup`）
- **Pandoc** *（選用）* —— 僅在使用 DOCX / ODT / LaTeX / MediaWiki / EPUB 匯出與匯入時需要（匯入需 2.15 以上）：
  ```bash
  # macOS
  brew install pandoc
  # Windows
  winget install JohnMacFarlane.Pandoc
  ```

### 建置指令
```bash
npm ci
npm run tauri build
```

建置完成後，安裝包會輸出在 `src-tauri/target/release/bundle/`（macOS 為 `.app` / `.dmg`；Windows 為 `msi/*.msi` 與 `nsis/*-setup.exe`，可直接執行的主程式在 `src-tauri/target/release/kalamos.exe`）。

---

## 開發與測試指令

```bash
# 啟動前端 Vite 開發伺服器（port 1420，瀏覽器中使用記憶體 IPC mock）
npm run dev

# 啟動完整 Tauri 桌面應用程式（開發模式）
npm run tauri dev

# TypeScript 型別檢查與前端建置
npm run build

# 前端單元測試（Vitest）
npm test

# 端對端測試（Playwright，使用 IPC mock）
npm run test:e2e

# Rust 後端測試與靜態檢查
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# 1 萬行大型文件效能基準測試
npm run bench
```

---

## 已知限制

- **平台支援（macOS 與實驗性 Windows）**：macOS 使用 `WKWebView`、`NSPrintOperation` 與 `PDFKit` 匯出含書籤的 PDF；Windows 使用系統內建的無頭 Microsoft Edge（或 Google Chrome）渲染 A4 PDF 並自動由 `<h1>`–`<h6>` 產生 PDF 書籤大綱。
- **偏好設定與圖床上傳設定**：多數一般、編輯器、外觀與圖片設定皆可在偏好設定視窗（`Cmd+,` / `Ctrl+,`）調整並自動儲存於 `~/Library/Application Support/io.kalamos.app/settings.json`（Windows 為 `%APPDATA%\io.kalamos.app\settings.json`）；基於安全考量，圖床上傳指令（`uploadCommand`、`uploadArgs`）仍需直接編輯該檔案。
- **Pandoc 為外部選用相依**：多格式匯出（`EX-02`）與匯入（`EX-03`）需自行安裝 Pandoc（匯入需 2.15 以上以支援 `--sandbox`）。
- **未公證／未簽章建置**：macOS `.dmg` 尚未經過 Apple 公證，首次開啟時請對 App 按右鍵選「打開」；Windows 版目前為實驗性且未簽章，執行時會觸發 SmartScreen 警告（請點「其他資訊」→「仍要執行」）。
- **iPic 預設整合**：尚未內建 macOS iPic 預設設定；任何符合 stdout 網址輸出規則的命令列上傳工具皆可作為 `uploadCommand` 使用。
- **刻意不納入的範疇**：不設帳號、不內建雲端同步（請搭配 iCloud / Dropbox 本機資料夾）、不做多人協作、外掛市集或內建 AI 寫作輔助。

---

## 相關文件

- 產品規格書：[docs/PRD.md](docs/PRD.md)
- 表格操作說明：[docs/tables.md](docs/tables.md)
- 程式碼區塊與片段說明：[docs/code-blocks.md](docs/code-blocks.md)
- `/` 插入選單說明：[docs/slash-menu.md](docs/slash-menu.md)
- 複製為富文字說明：[docs/rich-text-copy.md](docs/rich-text-copy.md)
- 智慧貼上說明：[docs/smart-paste.md](docs/smart-paste.md)
- 連結與大綱說明：[docs/links-and-outline.md](docs/links-and-outline.md)
- 範本說明：[docs/templates.md](docs/templates.md)
- 瀏覽投影片說明：[docs/slides.md](docs/slides.md)
- 本機版本歷史說明：[docs/version-history.md](docs/version-history.md)
- 外部修改偵測說明：[docs/external-changes.md](docs/external-changes.md)
- 自訂 CSS 主題指南：[docs/themes.md](docs/themes.md)
- 圖床上傳設定說明：[docs/image-upload.md](docs/image-upload.md)

---

## 支持

Kalamos 是免費、開源的產品。如果你喜歡它，歡迎請我喝杯咖啡，支持我繼續開發免費的產品。

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/evanlin)

---

## 授權

以 [MIT 授權](LICENSE) 釋出。
