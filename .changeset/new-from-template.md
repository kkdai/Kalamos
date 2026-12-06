---
"kalamos": minor
---

**從範本新增文章**：新增「檔案 > 從範本新增…」，支援從設定目錄下的 `templates/`（首次使用自動建立並依介面語言附上示範範本）或偏好設定指定的自訂範本資料夾挑選並搜尋 `.md` 範本；支援 `{{title}}`、`{{slug}}`（保留中文與 Unicode 字元）、`{{date}}`、`{{datetime}}`、`{{year}}`、`{{month}}`、`{{day}}` 變數代換（未知變數保持原樣）及 front matter 的 `kalamos-filename` 檔名規則，建立後自動移除該欄位、開在新分頁並將游標置於 front matter 之後的第一行，同名檔案已存在時以 `create_new` 保護絕不覆蓋並建議加上 `-2` 後綴（#187）。
