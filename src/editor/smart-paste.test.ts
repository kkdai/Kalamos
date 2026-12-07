import { undo } from "@codemirror/commands";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emitMockMenuAction,
  resetMockState,
  setMockClipboardText,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import { createEditor, type KalamosEditor } from "./index";
import {
  insertPastedText,
  isInsidePlainTextContext,
  KALAMOS_CLIPBOARD_MIME,
  loadSmartPasteConverter,
  resetInternalCopyTracker,
} from "./smart-paste";
import { cleanUrl, convertHtmlToMarkdown } from "./smart-paste-convert";

// ---------------------------------------------------------------------------
// Realistic HTML fixtures from real-world sources
// ---------------------------------------------------------------------------

const GOOGLE_DOCS_HTML = `
<meta charset="utf-8">
<b style="font-weight:normal;" id="docs-internal-guid-7f3a12bc-7fff-9012-a123-456789abcdef">
  <h1 dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;">
    <span style="font-size:20pt;font-family:Arial,sans-serif;color:#000000;font-weight:700;">專案規格書</span>
  </h1>
  <p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">
    <span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;">這是一段包含 </span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700;">重要粗體</span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;">、</span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;font-style:italic;">斜體文字</span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;">、</span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;text-decoration:line-through;">已刪除項目</span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;">、</span>
    <span style="font-size:10pt;font-family:'Courier New',monospace;">npm test</span>
    <span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;"> 與 </span>
    <a href="https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fdocs%3Fpage%3D2%26utm_source%3Dgdocs&amp;sa=D&amp;source=editors&amp;ust=1700000000000&amp;usg=AOvVaw0xyz" style="text-decoration:none;">
      <span style="font-size:11pt;color:#1155cc;text-decoration:underline;">參考文件</span>
    </a>
    <span style="font-size:11pt;font-family:Arial,sans-serif;">。</span>
  </p>
  <p dir="ltr" style="line-height:1.38;"><br></p>
  <p dir="ltr" style="line-height:1.38;"><span>&nbsp;</span></p>
  <ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">
    <li dir="ltr" aria-level="1"><p dir="ltr"><span>第一項</span></p></li>
    <ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">
      <li dir="ltr" aria-level="2"><p dir="ltr"><span>巢狀子項 A</span></p></li>
      <li dir="ltr" aria-level="2"><p dir="ltr"><span>巢狀子項 B</span></p></li>
    </ul>
    <li dir="ltr" aria-level="1"><p dir="ltr"><span>第二項</span></p></li>
  </ul>
  <div dir="ltr" style="margin-left:0pt;" align="left">
    <table style="border:none;border-collapse:collapse;">
      <colgroup><col width="200"><col width="200"></colgroup>
      <tbody>
        <tr>
          <td style="border:solid #000 1pt;padding:5pt;"><p dir="ltr"><span style="font-weight:700;">欄位</span></p></td>
          <td style="border:solid #000 1pt;padding:5pt;"><p dir="ltr" style="text-align:right;"><span style="font-weight:700;">數值</span></p></td>
        </tr>
        <tr>
          <td style="border:solid #000 1pt;padding:5pt;"><p dir="ltr"><span>延遲</span></p></td>
          <td style="border:solid #000 1pt;padding:5pt;"><p dir="ltr" style="text-align:right;"><span>12ms</span></p></td>
        </tr>
      </tbody>
    </table>
  </div>
</b>
<br class="Apple-interchange-newline">
`;

const WORD_HTML = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]-->
<style>p.MsoNormal { margin: 0cm; font-family: Calibri; }</style>
</head>
<body>
<!--StartFragment-->
<p class="MsoTitle" style="mso-style-name:Title">會議記錄<o:p></o:p></p>
<p class="MsoHeading2">重點摘要<o:p></o:p></p>
<p class="MsoNormal">請確認 <b>發布日期</b> 與 <i>負責人</i>，並移除 <s>舊版流程</s>。<o:p></o:p></p>
<p class="MsoNormal"><o:p>&nbsp;</o:p></p>
<p class="MsoListParagraph" style="margin-left:36.0pt;mso-list:l0 level1 lfo1">
  <![if !supportLists]><span style="font-family:Symbol"><span style="mso-list:Ignore">·<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>
  完成單元測試<o:p></o:p>
</p>
<p class="MsoListParagraph" style="margin-left:72.0pt;mso-list:l0 level2 lfo1">
  <![if !supportLists]><span style="font-family:'Courier New'"><span style="mso-list:Ignore">o<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>
  涵蓋 Google Docs 與 Word<o:p></o:p>
</p>
<p class="MsoListParagraph" style="margin-left:36.0pt;mso-list:l0 level1 lfo1">
  <![if !supportLists]><span style="font-family:Symbol"><span style="mso-list:Ignore">·<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>
  更新 release notes<o:p></o:p>
</p>
<p class="MsoListParagraph" style="margin-left:36.0pt;mso-list:l1 level1 lfo2">
  <![if !supportLists]><span><span style="mso-list:Ignore">1.<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>
  第一步<o:p></o:p>
</p>
<p class="MsoListParagraph" style="margin-left:36.0pt;mso-list:l1 level1 lfo2">
  <![if !supportLists]><span><span style="mso-list:Ignore">2.<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>
  第二步<o:p></o:p>
</p>
<table class="MsoTableGrid" border="1" cellspacing="0" cellpadding="0">
  <tbody>
    <tr>
      <td><p class="MsoNormal"><b>項目</b><o:p></o:p></p></td>
      <td><p class="MsoNormal"><b>狀態</b><o:p></o:p></p></td>
    </tr>
    <tr>
      <td><p class="MsoNormal">Smart Paste<o:p></o:p></p></td>
      <td><p class="MsoNormal">進行中<o:p></o:p></p></td>
    </tr>
  </tbody>
</table>
<!--EndFragment-->
</body>
</html>
`;

const GENERAL_WEBPAGE_HTML = `
<article class="post-body" style="max-width: 700px;">
  <h2 class="article-title">網頁文章標題</h2>
  <p class="lead">這是一段 <strong>粗體</strong>、<em>斜體</em>、<del>刪除線</del> 與 <code>inlineCode()</code>，還有 <a href="https://blog.example.com/posts/1?lang=zh&amp;utm_source=twitter&amp;fbclid=abc123#intro" class="ext-link">文章連結</a>。</p>
  <figure>
    <img src="https://cdn.example.com/img/photo.png?width=800&amp;utm_medium=referral" alt="風景照片" class="hero-img">
  </figure>
  <blockquote style="border-left: 3px solid #ccc;">
    <p>寫作就是思考的延伸。</p>
  </blockquote>
  <ol>
    <li>準備環境
      <ul>
        <li>安裝 Node.js</li>
        <li>安裝 Rust</li>
      </ul>
    </li>
    <li>執行測試</li>
  </ol>
  <pre><code class="language-javascript">function add(a, b) {
  return a + b;
}
</code></pre>
  <hr class="divider">
  <table>
    <thead>
      <tr>
        <th align="left">名稱</th>
        <th align="center">類型</th>
        <th align="right">大小</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>a | b</td>
        <td><code>string</code></td>
        <td>12 KB</td>
      </tr>
    </tbody>
  </table>
</article>
`;

const GITHUB_HTML = `
<div class="markdown-body">
  <div class="markdown-heading" dir="auto">
    <h2 tabindex="-1" class="heading-element" dir="auto">Quick Start</h2>
    <a id="user-content-quick-start" class="anchor" aria-label="Permalink: Quick Start" href="#quick-start">
      <svg class="octicon octicon-link" viewBox="0 0 16 16" width="16" height="16"><path d="M0 0"></path></svg>
    </a>
  </div>
  <p dir="auto">Check the <a href="https://github.com/kkdai/Kalamos?utm_source=readme">repository</a> and tasks:</p>
  <ul class="contains-task-list">
    <li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled="" checked=""> Parse HTML safely</li>
    <li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled=""> Add E2E tests</li>
  </ul>
  <div class="snippet-clipboard-content notranslate position-relative overflow-auto">
    <div class="highlight highlight-source-ts notranslate position-relative overflow-auto">
      <pre><span class="pl-k">const</span> <span class="pl-s1">greeting</span>: <span class="pl-smi">string</span> = <span class="pl-s">"hello"</span>;
<span class="pl-en">console</span>.<span class="pl-en">log</span>(<span class="pl-s1">greeting</span>);</pre>
    </div>
    <div class="zeroclipboard-container">
      <clipboard-copy aria-label="Copy" value="const greeting = 'hello';">Copy</clipboard-copy>
    </div>
  </div>
  <div class="highlight highlight-source-python">
    <pre><span class="pl-k">def</span> <span class="pl-en">fib</span>(n):
    <span class="pl-k">return</span> n</pre>
  </div>
</div>
`;

// ---------------------------------------------------------------------------
// Helpers for editor paste/copy event testing in jsdom
// ---------------------------------------------------------------------------

function createMockClipboardData(
  entries: Record<string, string>,
  files: File[] = [],
): DataTransfer {
  const store = new Map<string, string>(Object.entries(entries));
  const items = files.map((file) => ({
    kind: "file",
    type: file.type,
    getAsFile: () => file,
  }));
  return {
    get types() {
      return Array.from(store.keys());
    },
    getData: (type: string) => store.get(type) ?? "",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    clearData: (type?: string) => {
      if (type) store.delete(type);
      else store.clear();
    },
    files: files as unknown as FileList,
    items: items as unknown as DataTransferItemList,
  } as unknown as DataTransfer;
}

function dispatchPaste(
  target: EventTarget,
  entries: Record<string, string>,
  files: File[] = [],
): ClipboardEvent {
  const event = new Event("paste", {
    bubbles: true,
    cancelable: true,
  }) as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", {
    value: createMockClipboardData(entries, files),
  });
  target.dispatchEvent(event);
  return event;
}

function dispatchCopy(target: EventTarget): {
  event: ClipboardEvent;
  data: DataTransfer;
} {
  const data = createMockClipboardData({});
  const event = new Event("copy", {
    bubbles: true,
    cancelable: true,
  }) as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", { value: data });
  target.dispatchEvent(event);
  return { event, data };
}

function createTestEditor(
  initialContent = "",
  extra?: Partial<Parameters<typeof createEditor>[0]>,
): { editor: KalamosEditor; container: HTMLElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const editor = createEditor({
    parent: container,
    initialContent,
    handlers: {
      onOpenFile: () => {},
      onSaveFile: () => {},
      onSaveFileAs: () => {},
      onNewFile: () => {},
    },
    ...extra,
  });
  return { editor, container };
}

// ---------------------------------------------------------------------------
// 1. HTML -> Markdown conversion unit tests
// ---------------------------------------------------------------------------

describe("#174 HTML → Markdown conversion", () => {
  it("converts Google Docs HTML cleanly without docs-internal-guid, spans, or empty paragraphs", () => {
    const md = convertHtmlToMarkdown(GOOGLE_DOCS_HTML);

    expect(md).toContain("# 專案規格書");
    expect(md).not.toContain("# **專案規格書**");
    expect(md).toContain("**重要粗體**");
    expect(md).toContain("*斜體文字*");
    expect(md).toContain("~~已刪除項目~~");
    expect(md).toContain("`npm test`");
    // Google redirect unwrapped + utm_source stripped while keeping page=2.
    expect(md).toContain("[參考文件](https://example.com/docs?page=2)");
    expect(md).not.toContain("google.com/url");
    expect(md).not.toContain("utm_source");

    // Nested list fixed from Google Docs sibling <ul>.
    expect(md).toContain("- 第一項\n  - 巢狀子項 A\n  - 巢狀子項 B\n- 第二項");

    // Headerless Google Docs table converted to GFM table with right alignment.
    expect(md).toContain("| **欄位** | **數值** |");
    expect(md).toContain("| --- | ---: |");
    expect(md).toContain("| 延遲 | 12ms |");

    // Zero leftover HTML / styles / spans.
    expect(md).not.toMatch(/<(?:span|b|p|div|table|br|meta)\b/i);
    expect(md).not.toContain("docs-internal-guid");
    expect(md).not.toContain("font-weight");
  });

  it("converts Microsoft Word HTML (MsoTitle, MsoHeading, mso-list, MsoTableGrid) cleanly", () => {
    const md = convertHtmlToMarkdown(WORD_HTML);

    expect(md).toContain("# 會議記錄");
    expect(md).toContain("## 重點摘要");
    expect(md).toContain("**發布日期**");
    expect(md).toContain("*負責人*");
    expect(md).toContain("~~舊版流程~~");

    // Nested unordered list + ordered list reconstructed from mso-list paragraphs.
    expect(md).toContain(
      "- 完成單元測試\n  - 涵蓋 Google Docs 與 Word\n- 更新 release notes",
    );
    expect(md).toContain("1. 第一步\n2. 第二步");

    // Headerless Word table converted to GFM table.
    expect(md).toContain("| **項目** | **狀態** |");
    expect(md).toContain("| --- | --- |");
    expect(md).toContain("| Smart Paste | 進行中 |");

    // Zero Word XML / Mso artifacts.
    expect(md).not.toContain("WordDocument");
    expect(md).not.toContain("MsoNormal");
    expect(md).not.toContain("o:p");
    expect(md).not.toContain("StartFragment");
  });

  it("converts general web page HTML (headings, inline styles, remote image, quote, lists, code, hr, table)", () => {
    const md = convertHtmlToMarkdown(GENERAL_WEBPAGE_HTML);

    expect(md).toContain("## 網頁文章標題");
    expect(md).toContain("**粗體**");
    expect(md).toContain("*斜體*");
    expect(md).toContain("~~刪除線~~");
    expect(md).toContain("`inlineCode()`");
    expect(md).toContain(
      "[文章連結](https://blog.example.com/posts/1?lang=zh#intro)",
    );
    expect(md).not.toContain("utm_source");
    expect(md).not.toContain("fbclid");
    expect(md).toContain(
      "![風景照片](https://cdn.example.com/img/photo.png?width=800)",
    );
    expect(md).not.toContain("utm_medium");
    expect(md).toContain("> 寫作就是思考的延伸。");
    expect(md).toContain(
      "1. 準備環境\n   - 安裝 Node.js\n   - 安裝 Rust\n2. 執行測試",
    );
    expect(md).toContain(
      "```js\nfunction add(a, b) {\n  return a + b;\n}\n```",
    );
    expect(md).toContain("---");
    expect(md).toContain("| 名稱 | 類型 | 大小 |");
    expect(md).toContain("| :--- | :---: | ---: |");
    expect(md).toContain("| a \\| b | `string` | 12 KB |");
  });

  it("converts GitHub HTML (heading permalink stripped, task list, syntax-highlighted code with language)", () => {
    const md = convertHtmlToMarkdown(GITHUB_HTML);

    expect(md).toContain("## Quick Start");
    expect(md).not.toContain("(#quick-start)");
    expect(md).toContain("[repository](https://github.com/kkdai/Kalamos)");
    expect(md).toContain("- [x] Parse HTML safely");
    expect(md).toContain("- [ ] Add E2E tests");
    expect(md).toContain(
      '```ts\nconst greeting: string = "hello";\nconsole.log(greeting);\n```',
    );
    expect(md).toContain("```python\ndef fib(n):\n    return n\n```");
    expect(md).not.toContain("Copy");
    expect(md).not.toContain("pl-k");
  });

  it("strips scripts, dangerous URLs, forms, iframes, and never emits raw HTML", () => {
    const hostile = `
      <style>body { color: red; }</style>
      <script>window.__pwned = true;</script>
      <p>Safe text <a href="javascript:alert(1)">Click me</a></p>
      <img src="javascript:alert(2)" alt="xss">
      <img src="data:image/svg+xml,<svg onload=alert(3)>" alt="svg">
      <img src="file:///etc/passwd" alt="local">
      <iframe src="https://evil.example"></iframe>
      <svg onload="alert(4)"><text>svg</text></svg>
      <form><input type="text" value="secret"><button>Submit</button></form>
    `;
    const md = convertHtmlToMarkdown(hostile);

    expect(md).toBe("Safe text Click me");
    expect(md).not.toContain("javascript:");
    expect(md).not.toContain("<script");
    expect(md).not.toContain("<img");
    expect(md).not.toContain("<iframe");
    expect(md).not.toContain("<svg");
    expect(
      (window as unknown as Record<string, unknown>).__pwned,
    ).toBeUndefined();
  });

  it("cleanUrl strips tracking params while preserving normal params and rejects dangerous schemes", () => {
    expect(
      cleanUrl(
        "https://example.com/path?a=1&utm_source=x&utm_campaign=y&gclid=123&b=2#top",
        true,
      ),
    ).toBe("https://example.com/path?a=1&b=2#top");
    expect(cleanUrl("https://youtu.be/abc123?si=trackme", true)).toBe(
      "https://youtu.be/abc123",
    );
    expect(cleanUrl("javascript:alert(1)", true)).toBeNull();
    expect(cleanUrl("  JaVaScRiPt:alert(1)", true)).toBeNull();
    expect(cleanUrl("data:text/html,<script>1</script>", true)).toBeNull();
    expect(cleanUrl("data:image/png;base64,abc", false)).toBeNull();
    expect(cleanUrl("mailto:hi@example.com", true)).toBe(
      "mailto:hi@example.com",
    );
    expect(cleanUrl("#heading-1", true)).toBe("#heading-1");
  });

  it("#194 expands colspan and rowspan into an aligned 2D grid with empty spanned cells", () => {
    const html = `
      <table>
        <thead>
          <tr><th colspan="2">合併</th><th>c</th></tr>
        </thead>
        <tbody>
          <tr><td rowspan="2">1</td><td>a</td><td>b</td></tr>
          <tr><td>2</td><td>3</td></tr>
        </tbody>
      </table>
    `;
    const md = convertHtmlToMarkdown(html);
    expect(md).toBe(
      [
        "| 合併 |  | c |",
        "| --- | --- | --- |",
        "| 1 | a | b |",
        "|  | 2 | 3 |",
      ].join("\n"),
    );
  });

  it("#194 preserves in-cell <br>, multiple <p>, and <ul>/<ol> lists using <br>", () => {
    const html = `
      <table>
        <thead><tr><th>項目</th><th>內容</th></tr></thead>
        <tbody>
          <tr><td>換行</td><td>第一行<br>第二行</td></tr>
          <tr><td>多段</td><td><p>段一</p><p>段二</p></td></tr>
          <tr><td>無序清單</td><td><ul><li>x</li><li>y</li></ul></td></tr>
          <tr><td>有序清單</td><td><ol start="2"><li>甲</li><li>乙</li></ol></td></tr>
          <tr><td>管線與程式</td><td><code>a | b</code></td></tr>
        </tbody>
      </table>
    `;
    const md = convertHtmlToMarkdown(html);
    expect(md).toBe(
      [
        "| 項目 | 內容 |",
        "| --- | --- |",
        "| 換行 | 第一行<br>第二行 |",
        "| 多段 | 段一<br>段二 |",
        "| 無序清單 | • x<br>• y |",
        "| 有序清單 | 2. 甲<br>3. 乙 |",
        "| 管線與程式 | `a \\| b` |",
      ].join("\n"),
    );
  });

  it("#194 converts <br>-separated and consecutive-paragraph pseudo-lists while preserving normal paragraphs", () => {
    expect(convertHtmlToMarkdown("<div>- 一<br>- 二</div>")).toBe("- 一\n- 二");
    expect(convertHtmlToMarkdown("<p>・項目一</p><p>・項目二</p>")).toBe(
      "- 項目一\n- 項目二",
    );
    expect(convertHtmlToMarkdown("<div>1. 第一步<br>2. 第二步</div>")).toBe(
      "1. 第一步\n2. 第二步",
    );
    // Inline formatting inside pseudo-list items is preserved.
    expect(
      convertHtmlToMarkdown("<p>● <strong>重要</strong>一</p><p>● 二</p>"),
    ).toBe("- **重要**一\n- 二");

    // Negative cases: must NOT be misclassified as lists.
    expect(convertHtmlToMarkdown("<p>- 單獨段落照舊跳脫</p>")).toBe(
      "\\- 單獨段落照舊跳脫",
    );
    expect(convertHtmlToMarkdown("<div>- 標題<br>一般內文</div>")).toContain(
      "\\- 標題",
    );
    expect(
      convertHtmlToMarkdown("<p>1999. 事件一</p><p>2025. 事件二</p>"),
    ).toBe("1999\\. 事件一\n\n2025\\. 事件二");
    expect(convertHtmlToMarkdown("<p>※ 備註一</p><p>※ 備註二</p>")).toBe(
      "※ 備註一\n\n※ 備註二",
    );
    expect(convertHtmlToMarkdown("<p>-100</p><p>-200</p>")).toBe(
      "\\-100\n\n\\-200",
    );
  });

  it("#194 never emits raw HTML tags other than <br> even for escaped HTML text", () => {
    const md = convertHtmlToMarkdown(
      "<p>Use &lt;div&gt; and &lt;script&gt; safely, keep <code>&lt;span&gt;</code> in code, and a &lt; b.</p>",
    );
    expect(md).toContain("\\<div>");
    expect(md).toContain("\\<script>");
    expect(md).toContain("`<span>`");
    expect(md).toContain("a < b");
  });
});

// ---------------------------------------------------------------------------
// 2. Editor behavior: contexts, self-copy, undo, image/table preservation
// ---------------------------------------------------------------------------

describe("#174 smart paste editor integration", () => {
  let editor: KalamosEditor | null = null;
  let container: HTMLElement | null = null;

  afterEach(() => {
    editor?.destroy();
    editor = null;
    container?.remove();
    container = null;
    resetInternalCopyTracker();
    resetMockState();
    vi.restoreAllMocks();
  });

  it("converts pasted HTML in a normal paragraph and undoes completely in one Cmd+Z", async () => {
    await loadSmartPasteConverter();
    ({ editor, container } = createTestEditor("Intro "));
    editor.setCursor(6);

    dispatchPaste(editor.view.contentDOM, {
      "text/html":
        "<strong>bold</strong> and <a href='https://example.com'>link</a>",
      "text/plain": "bold and link",
    });

    expect(editor.getContent()).toBe(
      "Intro **bold** and [link](https://example.com)",
    );

    // Single undo reverts the entire paste cleanly.
    undo(editor.view);
    expect(editor.getContent()).toBe("Intro ");
  });

  it("keeps plain-text-only clipboard paste unchanged", async () => {
    await loadSmartPasteConverter();
    ({ editor, container } = createTestEditor(""));

    dispatchPaste(editor.view.contentDOM, {
      "text/plain": "plain # text *not* converted",
    });

    expect(editor.getContent()).toBe("plain # text *not* converted");
  });

  it("does not convert Kalamos self-copied Markdown (Cmd+C) when pasted back", async () => {
    await loadSmartPasteConverter();
    ({ editor, container } = createTestEditor("# Title\n\n**bold**"));
    editor.view.dispatch({ selection: { anchor: 0, head: 17 } });

    const { data } = dispatchCopy(editor.view.contentDOM);
    expect(data.getData(KALAMOS_CLIPBOARD_MIME)).toBe("1");

    // Simulate a WebView pasting back with both text/html and text/plain + custom MIME.
    editor.setContent("");
    dispatchPaste(editor.view.contentDOM, {
      [KALAMOS_CLIPBOARD_MIME]: "1",
      "text/html": "<h1>Title</h1><p><strong>bold</strong></p>",
      "text/plain": "# Title\n\n**bold**",
    });
    expect(editor.getContent()).toBe("# Title\n\n**bold**");

    // Even if the OS strips the custom MIME, matching last internal copy keeps plain text.
    editor.setContent("");
    dispatchPaste(editor.view.contentDOM, {
      "text/html": "<div class='cm-line'># Title</div>",
      "text/plain": "# Title\n\n**bold**",
    });
    expect(editor.getContent()).toBe("# Title\n\n**bold**");

    // After leaving the window (blur), external HTML with identical plain text IS converted.
    window.dispatchEvent(new Event("blur"));
    editor.setContent("");
    dispatchPaste(editor.view.contentDOM, {
      "text/html": "<h1>Hello</h1>",
      "text/plain": "Hello",
    });
    expect(editor.getContent()).toBe("# Hello");
  });

  it("falls back to plain text inside code block, inline code, math, front matter, and table", async () => {
    await loadSmartPasteConverter();
    const doc = [
      "---",
      "title: Demo",
      "---",
      "",
      "Normal paragraph.",
      "",
      "Inline `code` and $x + y$.",
      "",
      "```ts",
      "const n = 1;",
      "```",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "| A | B |",
      "| - | - |",
      "| 1 | 2 |",
    ].join("\n");

    const insideMarkers: Array<[string, number]> = [
      ["front matter", doc.indexOf("Demo")],
      ["inline code", doc.indexOf("code") + 2],
      ["inline math", doc.indexOf("x + y") + 2],
      ["fenced code", doc.indexOf("const n")],
      ["block math", doc.indexOf("E = mc^2") + 2],
      ["table cell", doc.indexOf("| 1 |") + 2],
    ];

    ({ editor, container } = createTestEditor(doc, {
      initialSourceMode: true,
    }));

    for (const [label, pos] of insideMarkers) {
      editor.setContent(doc);
      editor.setCursor(pos);
      expect(isInsidePlainTextContext(editor.view.state), label).toBe(true);
      dispatchPaste(editor.view.contentDOM, {
        "text/html": "<strong>bold</strong>",
        "text/plain": "bold",
      });
      // Must insert plain text ("bold"), never Markdown ("**bold**").
      expect(editor.getContent(), label).not.toContain("**bold**");
      expect(editor.getContent(), label).toBe(
        `${doc.slice(0, pos)}bold${doc.slice(pos)}`,
      );
    }

    // Outside all plain-text-only constructs: smart paste activates.
    editor.setContent(doc);
    editor.setCursor(doc.indexOf("Normal"));
    expect(isInsidePlainTextContext(editor.view.state)).toBe(false);
    dispatchPaste(editor.view.contentDOM, {
      "text/html": "<strong>bold</strong>",
      "text/plain": "bold",
    });
    expect(editor.getContent()).toContain("**bold**Normal");
  });

  it("does not convert HTML when smartPaste preference is turned off", async () => {
    await loadSmartPasteConverter();
    ({ editor, container } = createTestEditor("", {
      initialSmartPaste: false,
    }));

    dispatchPaste(editor.view.contentDOM, {
      "text/html": "<h1>Heading</h1>",
      "text/plain": "Heading",
    });
    expect(editor.getContent()).toBe("Heading");

    // Re-enabling activates smart paste immediately.
    editor.setContent("");
    editor.setSmartPaste(true);
    dispatchPaste(editor.view.contentDOM, {
      "text/html": "<h1>Heading</h1>",
      "text/plain": "Heading",
    });
    expect(editor.getContent()).toBe("# Heading");
  });

  it("preserves existing image file paste handler precedence", async () => {
    await loadSmartPasteConverter();
    const onPasteImages = vi.fn();
    ({ editor, container } = createTestEditor("", { onPasteImages }));

    const png = new File(["fake"], "shot.png", { type: "image/png" });
    const ev = dispatchPaste(
      editor.view.contentDOM,
      {
        "text/html": '<img src="https://example.com/shot.png">',
      },
      [png],
    );

    expect(ev.defaultPrevented).toBe(true);
    expect(onPasteImages).toHaveBeenCalledTimes(1);
    expect(editor.getContent()).toBe("");
  });

  it("insertPastedText inserts verbatim plain text and undoes in one step", () => {
    ({ editor, container } = createTestEditor("Hello "));
    editor.setCursor(6);
    insertPastedText(editor.view, "Line 1\r\nLine 2");
    expect(editor.getContent()).toBe("Hello Line 1\nLine 2");
    undo(editor.view);
    expect(editor.getContent()).toBe("Hello ");
  });
});

// ---------------------------------------------------------------------------
// 3. App-level menu action & shortcut for Paste as Plain Text
// ---------------------------------------------------------------------------

describe("#174 Paste as Plain Text menu & shortcut", () => {
  let app: KalamosApp | null = null;

  afterEach(() => {
    app?.destroy();
    app = null;
    resetMockState();
    document.body.innerHTML = "";
  });

  it("edit.pastePlainText menu action and Cmd/Ctrl+Alt+Shift+V paste plain text once", async () => {
    resetMockState();
    document.body.innerHTML = `
      <div id="app">
        <aside id="sidebar" data-visible="false"></aside>
        <main id="editor-container"></main>
        <div id="status" data-testid="status" role="status"></div>
      </div>
    `;
    app = createKalamosApp(document);
    await app.init();

    app.editor.setContent("Start: ", { dirty: false });
    app.editor.setCursor(7);
    setMockClipboardText("Plain text only");

    await emitMockMenuAction("edit.pastePlainText");
    expect(app.editor.getContent()).toBe("Start: Plain text only");

    // Undo once reverts the whole plain-text paste.
    undo(app.editor.view);
    expect(app.editor.getContent()).toBe("Start: ");

    // Shortcut Cmd/Ctrl+Alt+Shift+V also pastes plain text and deduplicates with menu.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "v",
        code: "KeyV",
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
        cancelable: true,
      }),
    );
    await emitMockMenuAction("edit.pastePlainText");
    await Promise.resolve();
    await Promise.resolve();
    expect(app.editor.getContent()).toBe("Start: Plain text only");
  });
});
