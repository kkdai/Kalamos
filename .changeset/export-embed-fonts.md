---
"kalamos": patch
---

**PDF 匯出嵌入內建字型**：匯出 HTML／PDF 時依文件實際字元與字重（400／700）以 `data:font/woff2` 嵌入內建的 Source Serif 4、Noto Serif TC、Inter、Noto Sans TC 與 JetBrains Mono 字型子集，並移除打包中未使用的舊格式 `.woff` 檔，同時在 macOS 列印前等待字型載入完成，修正 PDF 書籤與標題文字並確保跨機器匯出字型一致（#157）。
