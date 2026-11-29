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
