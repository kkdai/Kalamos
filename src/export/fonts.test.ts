import { beforeEach, describe, expect, it } from "vitest";
import {
  buildEmbeddedFontCss,
  clearEmbeddedFontCache,
  codePointInRanges,
  collectExportFontUsage,
  getDefaultExportFontFaces,
  parseUnicodeRange,
  selectExportFontFaces,
} from "./fonts";
import { buildExportHtml } from "./html";
import { buildRichTextHtml } from "./rich-text";

describe("#157 export font unicode-range parsing", () => {
  it("parses single code points, ranges, wildcards, and merges overlaps", () => {
    const ranges = parseUnicodeRange(
      "U+3002, U+0000-007F, U+0080-00FF, U+4??, U+3000-3002",
    );
    expect(ranges).toEqual([
      [0x0000, 0x00ff],
      [0x0400, 0x04ff],
      [0x3000, 0x3002],
    ]);
    expect(codePointInRanges(0x0041, ranges)).toBe(true); // 'A'
    expect(codePointInRanges(0x00ff, ranges)).toBe(true);
    expect(codePointInRanges(0x0100, ranges)).toBe(false);
    expect(codePointInRanges(0x045f, ranges)).toBe(true);
    expect(codePointInRanges(0x3002, ranges)).toBe(true); // '。'
    expect(codePointInRanges(0x4e2d, ranges)).toBe(false); // '中'
  });
});

describe("#157 export font usage collection", () => {
  it("categorizes body, bold, heading, and code (400/700) while skipping SVG and whitespace", () => {
    const bodyHtml = [
      '<h1 id="title">Heading 標題</h1>',
      "<p>Plain 文字 <strong>Bold 粗體</strong> <em>Italic 斜體</em></p>",
      "<table><thead><tr><th>表頭</th></tr></thead><tbody><tr><td>儲存格</td></tr></tbody></table>",
      '<pre class="k-code" data-lang="ts"><code><span class="k-tok-keyword">const</span> x = 1; <span class="k-tok-comment">// note</span></code></pre>',
      '<div class="k-math-block"><mjx-container><svg><text>IgnoredMath漢字</text></svg></mjx-container></div>',
      '<figure class="k-diagram"><svg><text>IgnoredDiagram字</text></svg></figure>',
    ].join("\n");

    const buckets = collectExportFontUsage(bodyHtml);

    expect(
      buckets.get("heading:700")?.codePoints.has("標".codePointAt(0)!),
    ).toBe(true);
    expect(
      buckets.get("heading:700")?.codePoints.has("H".codePointAt(0)!),
    ).toBe(true);

    expect(buckets.get("body:400")?.codePoints.has("文".codePointAt(0)!)).toBe(
      true,
    );
    expect(buckets.get("body:400")?.codePoints.has("斜".codePointAt(0)!)).toBe(
      true,
    );
    expect(buckets.get("body:400")?.codePoints.has("儲".codePointAt(0)!)).toBe(
      true,
    );
    expect(buckets.get("body:700")?.codePoints.has("粗".codePointAt(0)!)).toBe(
      true,
    );
    expect(buckets.get("body:700")?.codePoints.has("表".codePointAt(0)!)).toBe(
      true,
    );

    expect(buckets.get("code:700")?.codePoints.has("c".codePointAt(0)!)).toBe(
      true,
    );
    expect(buckets.get("code:400")?.codePoints.has("x".codePointAt(0)!)).toBe(
      true,
    );
    expect(buckets.get("code:400")?.codePoints.has("n".codePointAt(0)!)).toBe(
      true,
    );

    // SVG contents must be ignored.
    const allCps = new Set<number>();
    for (const b of buckets.values()) {
      for (const cp of b.codePoints) allCps.add(cp);
    }
    expect(allCps.has("漢".codePointAt(0)!)).toBe(false);
    expect(allCps.has("圖".codePointAt(0)!)).toBe(false);
  });

  it("does not create a body bucket for formatting whitespace between headings", () => {
    const buckets = collectExportFontUsage('<h1 id="hi">Hello</h1>\n');
    expect([...buckets.keys()]).toEqual(["heading:700"]);
  });
});

describe("#157 export font subset selection", () => {
  it("contains only normal 400 and 700 WOFF2 faces (no italics)", () => {
    const allFaces = getDefaultExportFontFaces();
    expect(allFaces.length).toBe(355);
    expect(
      allFaces.every(
        (f) => f.style === "normal" && (f.weight === 400 || f.weight === 700),
      ),
    ).toBe(true);
  });

  it("selects zero CJK subsets for a pure-English document", () => {
    const bodyHtml = [
      '<h1 id="hello">Hello World</h1>',
      "<p>Pure English text with <strong>bold</strong>, <em>italic</em>, and <code>code()</code>.</p>",
      '<pre class="k-code" data-lang="js"><code><span class="k-tok-keyword">const</span> a = 1; <span class="k-tok-comment">// hi</span></code></pre>',
    ].join("\n");

    const selected = selectExportFontFaces(bodyHtml);
    const families = new Set(selected.map((f) => f.family));

    expect(families).toEqual(
      new Set(["Source Serif 4", "Inter", "JetBrains Mono"]),
    );
    expect(selected.some((f) => f.family === "Noto Serif TC")).toBe(false);
    expect(selected.some((f) => f.family === "Noto Sans TC")).toBe(false);

    // Body 400/700, Heading Inter 700, Code 400/700 (keyword maps to 700).
    expect(
      selected.some((f) => f.family === "Source Serif 4" && f.weight === 400),
    ).toBe(true);
    expect(
      selected.some((f) => f.family === "Source Serif 4" && f.weight === 700),
    ).toBe(true);
    expect(selected.some((f) => f.family === "Inter" && f.weight === 700)).toBe(
      true,
    );
    expect(
      selected.some((f) => f.family === "JetBrains Mono" && f.weight === 400),
    ).toBe(true);
    expect(
      selected.some((f) => f.family === "JetBrains Mono" && f.weight === 700),
    ).toBe(true);
    expect(selected).toHaveLength(5);
  });

  it("selects only matching CJK subsets for mixed Traditional Chinese and English", () => {
    const bodyHtml = [
      '<h1 id="t">第一章 Hello</h1>',
      "<p>繁體中文測試 English。</p>",
      "<p><strong>粗體</strong></p>",
      "<p><code>let n = 42;</code></p>",
    ].join("\n");

    const allFaces = getDefaultExportFontFaces();
    const totalNotoSerif400 = allFaces.filter(
      (f) => f.family === "Noto Serif TC" && f.weight === 400,
    ).length;
    const totalNotoSans700 = allFaces.filter(
      (f) => f.family === "Noto Sans TC" && f.weight === 700,
    ).length;

    const selected = selectExportFontFaces(bodyHtml);
    const notoSerif400 = selected.filter(
      (f) => f.family === "Noto Serif TC" && f.weight === 400,
    );
    const notoSerif700 = selected.filter(
      (f) => f.family === "Noto Serif TC" && f.weight === 700,
    );
    const notoSans700 = selected.filter(
      (f) => f.family === "Noto Sans TC" && f.weight === 700,
    );

    expect(notoSerif400.length).toBeGreaterThan(0);
    expect(notoSerif400.length).toBeLessThan(10);
    expect(notoSerif400.length).toBeLessThan(totalNotoSerif400);

    // Bold CJK only selects 700 subsets covering "粗" / "體".
    expect(notoSerif700.length).toBeGreaterThan(0);
    expect(notoSerif700.length).toBeLessThanOrEqual(2);

    // Heading CJK only selects 700 subsets covering "第" / "一" / "章".
    expect(notoSans700.length).toBeGreaterThan(0);
    expect(notoSans700.length).toBeLessThanOrEqual(3);
    expect(notoSans700.length).toBeLessThan(totalNotoSans700);

    // Never pulls in the Noto Latin subset when Source Serif 4 / Inter already covers Latin.
    expect(selected.some((f) => f.url.includes("noto-serif-tc-latin-"))).toBe(
      false,
    );
    expect(selected.some((f) => f.url.includes("noto-sans-tc-latin-"))).toBe(
      false,
    );
  });
});

describe("#157 buildEmbeddedFontCss, buildExportHtml, and rich-text isolation", () => {
  beforeEach(() => {
    clearEmbeddedFontCache();
  });

  it("embeds real WOFF2 base64 data URIs in buildExportHtml", async () => {
    const md = [
      "# 標題 Heading",
      "",
      "內文 English 與 **粗體** 及 `const x = 1`。",
    ].join("\n");

    const { html } = await buildExportHtml(md, {
      title: "Test",
      docPath: null,
    });
    expect(html).toContain("@font-face");
    expect(html).toContain('font-family: "Source Serif 4"');
    expect(html).toContain('font-family: "Noto Serif TC"');
    expect(html).toContain('font-family: "Inter"');
    expect(html).toContain('font-family: "Noto Sans TC"');
    expect(html).toContain('font-family: "JetBrains Mono"');
    expect(html).toContain("font-display: block;");
    expect(html).toContain('src: url("data:font/woff2;base64,');

    const fontFaceBlocks = html.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    expect(fontFaceBlocks.length).toBeGreaterThan(0);
    for (const block of fontFaceBlocks) {
      expect(block).toContain("font-style: normal;");
    }

    // Verify the embedded base64 payload starts with the WOFF2 magic header `wOF2`.
    const match = /data:font\/woff2;base64,([A-Za-z0-9+/=]+)/.exec(html);
    expect(match).not.toBeNull();
    const header = atob(match![1].slice(0, 8)).slice(0, 4);
    expect(header).toBe("wOF2");
  });

  it("omits CJK @font-face rules when exporting pure-English Markdown", async () => {
    const { html } = await buildExportHtml(
      "# Hello\n\nSimple English paragraph.",
      {
        title: "EN",
        docPath: null,
      },
    );
    expect(html).toContain("@font-face");
    expect(html).toContain('font-family: "Source Serif 4"');
    expect(html).toContain('font-family: "Inter"');
    expect(html).not.toContain('font-family: "Noto Serif TC"');
    expect(html).not.toContain('font-family: "Noto Sans TC"');
  });

  it("allows disabling font embedding explicitly via embedFonts: false", async () => {
    const { html } = await buildExportHtml("# Hello\n\nBody.", {
      title: "NoFonts",
      docPath: null,
      embedFonts: false,
    });
    expect(html).not.toContain("@font-face");
    expect(html).not.toContain("data:font/woff2");
  });

  it("skips faces gracefully if the font loader returns null", async () => {
    const css = await buildEmbeddedFontCss("<p>Hello</p>", {
      loadFontDataUri: async () => null,
    });
    expect(css).toBe("");
  });

  it("never includes @font-face or embedded fonts in Copy as Rich Text output", async () => {
    const md = ["# 標題 Heading", "", "內文 **粗體** *斜體* 與 `code`。"].join(
      "\n",
    );
    const rich = await buildRichTextHtml(md, { docPath: null });
    expect(rich.html).toContain("<h1>標題 Heading</h1>");
    expect(rich.html).not.toContain("@font-face");
    expect(rich.html).not.toContain("data:font/woff2");
    expect(rich.html).not.toContain("<style");
  });
});
