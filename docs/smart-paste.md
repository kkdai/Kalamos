# 智慧貼上（Smart Paste）

從網頁、Google Docs、Microsoft Word 或 GitHub 複製一段內容貼進 Kalamos 時，Kalamos 會讀取剪貼簿裡的 HTML，自動轉成乾淨、標準的 GitHub Flavored Markdown（GFM），不會留下 `<span>`、`style`、`class` 這類雜訊，也不會把原始 HTML 塞進你的 `.md` 檔。轉換完全在本機進行，不會連上網路。

## 使用方式

- **一般貼上**：照常按 `Cmd+V`（macOS）／`Ctrl+V`（Windows），或選擇 **編輯 > 貼上**。剪貼簿裡有 HTML 時會自動轉成 Markdown；只有純文字時則原樣貼上。
- **貼上純文字**：**編輯 > 貼上純文字**（English: **Edit > Paste as Plain Text**），快捷鍵 `Cmd+Opt+Shift+V`（⇧⌥⌘V，macOS）／`Ctrl+Alt+Shift+V`（Windows）。不做任何轉換，直接貼上剪貼簿中的純文字；在表格儲存格、搜尋框等輸入欄位內也可以使用。
- **一次復原**：一次貼上的內容是一個復原步驟，按一次 `Cmd+Z`／`Ctrl+Z` 就能整段撤銷。
- **第一次使用才載入**：HTML 轉換模組在第一次貼上 HTML 時才載入，不會拖慢啟動速度。

## 支援的來源

| 來源 | 特別處理 |
| --- | --- |
| **一般網頁** | 移除指令碼、樣式、表單、按鈕、內嵌影音等非內容元素；辨識以 `<br>` 或連續段落排成的條列與全形項目符號 |
| **Google Docs** | 把以 CSS 標示的粗體、斜體、刪除線、等寬字型轉成對應的 Markdown 標記；拆掉 Google 的轉址連結（`https://www.google.com/url?q=…`），還原成原始網址；整理巢狀清單與空白段落 |
| **Google Sheets / Excel** | 將合併儲存格（`colspan`／`rowspan`）展開為對齊的二維表格並保留儲存格內換行（`<br>`） |
| **Microsoft Word** | 把 Word 的清單段落（`MsoListParagraph`）轉成真正的項目符號／編號清單（含巢狀層級與表格儲存格內清單），把「標題」「標題 1–6」樣式轉成 Markdown 標題；移除 Office 專用標籤 |
| **Notion / Confluence** | 保留表格合併儲存格對齊、儲存格內多段落換行與清單，以及巢狀清單與待辦清單 |
| **GitHub** | 從 `highlight-source-*` 等標記判斷程式碼區塊語言；略過程式碼旁的「複製」按鈕與標題旁的錨點連結；保留任務清單勾選狀態 |

## 會轉換的格式

- **標題**：`<h1>`–`<h6>`（以及 Word 標題樣式、`role="heading"`）轉成 `#`–`######`。
- **粗體、斜體、刪除線**：轉成 `**粗體**`、`*斜體*`、`~~刪除線~~`；以 CSS（`font-weight`、`font-style`、`text-decoration`）標示的文字也會辨識。
- **程式碼**：行內程式碼與以等寬字型（如 Consolas、Menlo、JetBrains Mono）顯示的文字轉成 `` `code` ``；程式碼區塊轉成 ```` ``` ```` 圍欄區塊，並盡量保留語言標記（例如 `ts`、`python`、`bash`）。
- **連結**：轉成 `[文字](網址)`，並自動移除常見的追蹤參數（`utm_*`、`fbclid`、`gclid`、`msclkid` 等），其他查詢參數保持不變。
- **圖片**：只保留 `http://`、`https://` 遠端圖片網址，轉成 `![替代文字](網址)`。
- **清單**：項目符號清單用 `- `，編號清單用 `1. ` 並保留原本的起始號碼，支援巢狀層級與 GFM 任務清單（`- [ ]`／`- [x]`）；由 `<br>` 或連續段落排成、且每行皆以 `- `、`* `、`・`、`•`、`●`、`1. ` 等項目符號開頭的條列（至少兩項）也會自動轉成標準 Markdown 清單。
- **引用**：轉成 `> ` 引用區塊。
- **表格**：轉成 GFM 表格，保留欄位對齊與儲存格內的粗斜體、連結等格式；合併儲存格（`colspan`／`rowspan`）會先展開成對齊的二維格線並於跨欄／跨列位置補空格，儲存格內的 `<br>`、多個段落與清單會以 `<br>` 保留換行；沒有表頭列的表格（Google Docs、Word 常見）會以第一列作為表頭。

## 不會轉換、只貼純文字的情況

以下情況 Kalamos 不做轉換，直接貼上剪貼簿中的純文字：

- **游標在特定語法內**：程式碼區塊、行內程式碼、行內與區塊數學公式（`$...$`、`$$...$$`）、YAML Front Matter、表格（包括視覺化表格的儲存格）。
- **剪貼簿只有純文字**：例如從終端機或純文字編輯器複製的內容。
- **從 Kalamos 編輯器自己複製或剪下的內容**：用 `Cmd+C`／`Ctrl+C`、`Cmd+X`／`Ctrl+X` 在 Kalamos 裡複製的 Markdown 會原樣貼回，不會被再轉一次。
- **已關閉智慧貼上**：見下方〈關閉智慧貼上〉。
- **轉換失敗或結果為空**：自動改貼剪貼簿中的純文字，內容不會遺失。

另外，剪貼簿裡如果是圖片檔（例如截圖），會走原本的圖片貼上流程：存進文件旁的 `assets/` 資料夾並插入相對路徑連結（見 README 的「拖放與剪貼簿貼上」）。

## 安全性

- 剪貼簿的 HTML 只在不會執行任何程式的環境中解析，`<script>`、`<iframe>`、`<form>`、`<svg>` 等元素一律移除。
- `javascript:`、`vbscript:`、`data:`、`file:` 開頭的連結與圖片網址會被丟棄；本機圖片路徑與內嵌的 `data:` 圖片不會寫進文件。
- 輸出只有 Markdown 文字，除了表格儲存格內換行使用的 `<br>` 之外，不會產生其他原始 HTML。

## 關閉智慧貼上

在 **偏好設定 → 編輯器 → 貼上**（**Preferences → Editor → Paste**）取消勾選「**貼上網頁內容時轉成 Markdown**」。關閉後一般貼上一律貼純文字；設定預設為開啟。

如果只是偶爾需要原樣貼上，不必關掉這個設定，改用 **編輯 > 貼上純文字**（`Cmd+Opt+Shift+V`／`Ctrl+Alt+Shift+V`）即可。

<p align="center">
  <img src="../site/assets/screenshots/smart-paste-prefs.png" alt="Kalamos 偏好設定的「編輯器」分頁，「貼上」區塊勾選了「貼上網頁內容時轉成 Markdown」" width="600" />
</p>

## 與「複製為富文字」的關係

兩者方向相反、彼此互補：

| | 智慧貼上 | [複製為富文字](rich-text-copy.md) |
| --- | --- | --- |
| **方向** | 外部富文字 → Kalamos 的 Markdown | Kalamos 的 Markdown → 外部富文字 |
| **觸發方式** | 一般貼上（`Cmd+V`／`Ctrl+V`） | **編輯 > 複製為富文字**（`Cmd+Opt+Shift+C`／`Ctrl+Alt+Shift+C`） |
| **純文字替代** | **編輯 > 貼上純文字**（`Cmd+Opt+Shift+V`／`Ctrl+Alt+Shift+V`） | 剪貼簿同時附上純 Markdown（`text/plain`） |

「複製為富文字」會把數學公式與圖表轉成 PNG `data:` 圖片，而智慧貼上基於安全考量不接受 `data:` 圖片。所以如果要把「複製為富文字」的內容貼回 Kalamos，請用 **貼上純文字**：它會取回剪貼簿中的原始 Markdown，數學公式與圖表的原始碼都會完整保留。
