import { expect, test } from "@playwright/test";
import { boot, setDoc } from "./helpers";

/**
 * #157: Export HTML embeds matching WOFF2 font subsets as data: URIs, and the
 * editor's own built-in fonts continue to load cleanly with WOFF2-only CSS.
 */

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#157 editor loads Source Serif 4 and Noto Serif TC via WOFF2-only fontsource CSS", async ({
  page,
}) => {
  const woffRequests: string[] = [];
  page.on("request", (req) => {
    if (/\.woff(?:$|\?)/i.test(req.url())) {
      woffRequests.push(req.url());
    }
  });

  await setDoc(
    page,
    "# Kalamos 字型測試\n\nSource Serif 4 與繁體中文 Noto Serif TC 混排內文。\n",
    0,
  );
  await expect(page.locator(".cm-content")).toContainText("繁體中文");

  const loadedFamilies = await page.evaluate(async () => {
    await document.fonts.ready;
    const loaded = new Set<string>();
    for (const face of document.fonts) {
      if (face.status === "loaded") {
        loaded.add(face.family.replace(/^['"]|['"]$/g, ""));
      }
    }
    return [...loaded];
  });

  expect(loadedFamilies).toContain("Source Serif 4");
  expect(loadedFamilies).toContain("Noto Serif TC");
  expect(woffRequests).toEqual([]);
});

test("#160 editor loads real 700 bold weights on demand via WOFF2 unicode-range", async ({
  page,
}) => {
  const woffRequests: string[] = [];
  page.on("request", (req) => {
    if (/\.woff(?:$|\?)/i.test(req.url())) {
      woffRequests.push(req.url());
    }
  });

  const md = [
    "# 標題 Heading",
    "",
    "一般內文與 **繁體中文粗體 Bold** 混排。",
    "",
    "| 表頭 Header | 說明 |",
    "| --- | --- |",
    "| 欄位 | 數值 |",
    "",
    "```ts",
    "const answer = 42;",
    "```",
    "",
  ].join("\n");

  await setDoc(page, md, md.length);
  await expect(page.locator(".k-h1")).toContainText("標題");
  await expect(page.locator(".k-strong")).toContainText("繁體中文粗體");
  await expect(page.locator(".k-table th").first()).toContainText("表頭");
  await expect(page.locator(".k-tok-keyword")).toContainText("const");

  // Open the theme menu so UI headings/labels using --k-font-ui at bold weight are rendered.
  await page.getByTestId("theme-menu-button").click();
  await expect(page.getByTestId("theme-menu")).toBeVisible();

  const fontStats = await page.evaluate(async () => {
    await document.fonts.ready;
    const loadedByFamilyWeight = new Map<string, number>();
    for (const face of document.fonts) {
      if (face.status !== "loaded") continue;
      const family = face.family.replace(/^['"]|['"]$/g, "");
      const key = `${family}:${face.weight}`;
      loadedByFamilyWeight.set(key, (loadedByFamilyWeight.get(key) ?? 0) + 1);
    }
    return Object.fromEntries(loadedByFamilyWeight);
  });

  // Real 700 weights must be loaded for body, UI, and code families (no synthetic bold).
  expect(fontStats["Source Serif 4:400"]).toBeGreaterThan(0);
  expect(fontStats["Source Serif 4:700"]).toBeGreaterThan(0);
  expect(fontStats["Noto Serif TC:400"]).toBeGreaterThan(0);
  expect(fontStats["Noto Serif TC:700"]).toBeGreaterThan(0);
  expect(fontStats["JetBrains Mono:400"]).toBeGreaterThan(0);
  expect(fontStats["JetBrains Mono:700"]).toBeGreaterThan(0);
  expect(fontStats["Inter:700"]).toBeGreaterThan(0);
  expect(fontStats["Noto Sans TC:700"]).toBeGreaterThan(0);

  // CJK 700 subsets must load on demand via unicode-range, never all 108 chunks at once.
  expect(fontStats["Noto Serif TC:700"]).toBeLessThan(20);
  expect(fontStats["Noto Sans TC:700"]).toBeLessThan(20);
  expect(woffRequests).toEqual([]);
});

test("#157 export HTML embeds WOFF2 @font-face subsets for mixed CJK + English and skips CJK for pure English", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { buildExportHtml } = await import("/src/export/html.ts" as string);
    const { buildRichTextHtml } = await import(
      "/src/export/rich-text.ts" as string
    );

    const mixedMd = [
      "# 測試標題 Heading",
      "",
      "這是繁體中文與 English 混排段落，包含 **粗體**、*italic* 與 `const n = 1`。",
    ].join("\n");
    const mixed = await buildExportHtml(mixedMd, {
      title: "mixed",
      docPath: null,
    });

    const englishMd = "# Pure English\n\nJust ASCII text and `code()`.";
    const english = await buildExportHtml(englishMd, {
      title: "en",
      docPath: null,
    });

    const rich = await buildRichTextHtml(mixedMd, { docPath: null });

    const countFaces = (html: string) =>
      (html.match(/@font-face\s*\{/g) ?? []).length;

    return {
      mixedHtml: mixed.html,
      mixedFaces: countFaces(mixed.html),
      englishHtml: english.html,
      englishFaces: countFaces(english.html),
      richHtml: rich.html,
    };
  });

  // Mixed document embeds all 5 built-in font families with real data:font/woff2 URIs.
  expect(result.mixedHtml).toContain("@font-face");
  expect(result.mixedHtml).toContain('src: url("data:font/woff2;base64,');
  expect(result.mixedHtml).toContain('font-family: "Source Serif 4"');
  expect(result.mixedHtml).toContain('font-family: "Noto Serif TC"');
  expect(result.mixedHtml).toContain('font-family: "Inter"');
  expect(result.mixedHtml).toContain('font-family: "Noto Sans TC"');
  expect(result.mixedHtml).toContain('font-family: "JetBrains Mono"');
  // Must only embed the matching subsets, never all 355 manifest entries.
  expect(result.mixedFaces).toBeGreaterThanOrEqual(5);
  expect(result.mixedFaces).toBeLessThan(25);

  // Pure English embeds Latin/Mono only, zero CJK subsets.
  expect(result.englishHtml).toContain("@font-face");
  expect(result.englishHtml).toContain('src: url("data:font/woff2;base64,');
  expect(result.englishHtml).toContain('font-family: "Source Serif 4"');
  expect(result.englishHtml).toContain('font-family: "Inter"');
  expect(result.englishHtml).toContain('font-family: "JetBrains Mono"');
  expect(result.englishHtml).not.toContain('font-family: "Noto Serif TC"');
  expect(result.englishHtml).not.toContain('font-family: "Noto Sans TC"');
  expect(result.englishFaces).toBe(3);

  // Copy as Rich Text must remain font-free.
  expect(result.richHtml).not.toContain("@font-face");
  expect(result.richHtml).not.toContain("data:font/woff2");
});
