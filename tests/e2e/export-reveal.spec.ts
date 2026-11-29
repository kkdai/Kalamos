import { expect, type Page, test } from "@playwright/test";
import type { UiLocale } from "../../src/i18n";
import { boot, getDoc, newPlatformContext, setDoc, withIpc } from "./helpers";

/** Issue #164: Reveal exported / imported file in Finder or File Explorer. */

async function bootWithSavedLocale(page: Page, locale: UiLocale) {
  await page.route(
    "**/src/main.ts",
    async (route) => {
      const response = await route.fetch();
      const seed = `import { seedMockSettings as seedLocale } from '/src/ipc.ts';\nseedLocale({ uiLocale: ${JSON.stringify(locale)} });\n`;
      await route.fulfill({ response, body: seed + (await response.text()) });
    },
    { times: 1 },
  );
  await boot(page);
}

test("#164 PDF export on macOS shows Reveal in Finder button, supports click + keyboard, and does not block writing", async ({
  browser,
}) => {
  const ctx = await newPlatformContext(browser, "macos");
  const page = await ctx.newPage();
  try {
    await boot(page);
    await setDoc(page, "# 測試標題\n\n內文段落", 11);

    await page.evaluate(async () => {
      const main = await import("/src/main.ts" as string);
      await main
        .getActiveApp()
        .exportDocumentPdf("/tmp/kalamos-test/report.pdf");
    });

    const status = page.getByTestId("status");
    const action = page.getByTestId("status-action");
    await expect(status).toHaveText("已匯出 PDF：/tmp/kalamos-test/report.pdf");
    await expect(action).toBeVisible();
    await expect(action).toHaveText("在 Finder 中顯示");
    await expect(action).toHaveAttribute(
      "aria-label",
      "在 Finder 中顯示：/tmp/kalamos-test/report.pdf",
    );

    // Click triggers reveal with the exact exported path.
    await action.click();
    await expect
      .poll(() => withIpc<string[]>(page, "return ipc.getMockRevealedFiles();"))
      .toEqual(["/tmp/kalamos-test/report.pdf"]);

    // Keyboard activation (Enter) also triggers reveal.
    await action.focus();
    await expect(action).toBeFocused();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => withIpc<string[]>(page, "return ipc.getMockRevealedFiles();"))
      .toEqual([
        "/tmp/kalamos-test/report.pdf",
        "/tmp/kalamos-test/report.pdf",
      ]);

    // Writing can continue immediately without dismissing any modal.
    await page.locator(".cm-content").click();
    await page.keyboard.insertText("！");
    await expect.poll(() => getDoc(page)).toContain("！");
  } finally {
    await ctx.close();
  }
});

test("#164 Pandoc export and import both offer reveal, while export failure hides it", async ({
  browser,
}) => {
  const ctx = await newPlatformContext(browser, "macos");
  const page = await ctx.newPage();
  try {
    await boot(page);
    await setDoc(page, "# Pandoc 測試\n");

    const action = page.getByTestId("status-action");

    // Pandoc export (DOCX)
    await page.evaluate(async () => {
      const main = await import("/src/main.ts" as string);
      await main
        .getActiveApp()
        .exportDocumentAs("docx", "/tmp/kalamos-test/out.docx");
    });
    await expect(page.getByTestId("status")).toHaveText(
      "已匯出 DOCX：/tmp/kalamos-test/out.docx",
    );
    await expect(action).toBeVisible();
    await action.click();
    await expect
      .poll(() => withIpc<string[]>(page, "return ipc.getMockRevealedFiles();"))
      .toEqual(["/tmp/kalamos-test/out.docx"]);

    // Pandoc import (DOCX)
    await page.evaluate(async () => {
      const main = await import("/src/main.ts" as string);
      await main.getActiveApp().importDocument("/tmp/kalamos-test/in.docx");
    });
    await expect(page.getByTestId("status")).toHaveText("已匯入：in.docx");
    await expect(action).toBeVisible();
    await action.click();
    await expect
      .poll(() => withIpc<string[]>(page, "return ipc.getMockRevealedFiles();"))
      .toEqual(["/tmp/kalamos-test/out.docx", "/tmp/kalamos-test/in.docx"]);

    // Export failure must not show the reveal button.
    await withIpc(
      page,
      "ipc.setMockExportPdfHandler(() => Promise.reject({ kind: 'Io', message: 'boom' }));",
    );
    await page.evaluate(async () => {
      const main = await import("/src/main.ts" as string);
      await main.getActiveApp().exportDocumentPdf("/tmp/kalamos-test/bad.pdf");
    });
    await expect(page.getByTestId("status")).toHaveAttribute(
      "data-error",
      "true",
    );
    await expect(action).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("#164 Windows shows Show in File Explorer wording and reveals the path", async ({
  browser,
}) => {
  const ctx = await newPlatformContext(browser, "windows");
  const page = await ctx.newPage();
  try {
    await boot(page);
    await setDoc(page, "# Windows PDF\n");

    await page.evaluate(async () => {
      const main = await import("/src/main.ts" as string);
      await main
        .getActiveApp()
        .exportDocumentPdf("C:/Temp/Kalamos-Test/report.pdf");
    });

    const action = page.getByTestId("status-action");
    await expect(page.getByTestId("status")).toHaveText(
      "已匯出 PDF：C:\\Temp\\Kalamos-Test\\report.pdf",
    );
    await expect(action).toBeVisible();
    await expect(action).toHaveText("在檔案總管中顯示");
    await expect(action).toHaveAttribute(
      "aria-label",
      "在檔案總管中顯示：C:\\Temp\\Kalamos-Test\\report.pdf",
    );

    await action.click();
    await expect
      .poll(() => withIpc<string[]>(page, "return ipc.getMockRevealedFiles();"))
      .toEqual(["C:/Temp/Kalamos-Test/report.pdf"]);
  } finally {
    await ctx.close();
  }
});

for (const [platform, expectedLabel] of [
  ["macos", "Reveal in Finder"],
  ["windows", "Show in File Explorer"],
] as const) {
  test(`#164 English locale uses "${expectedLabel}" on ${platform}`, async ({
    browser,
  }) => {
    const ctx = await newPlatformContext(browser, platform);
    const page = await ctx.newPage();
    try {
      await bootWithSavedLocale(page, "en");
      await setDoc(page, "# English PDF\n");

      const outPath =
        platform === "windows"
          ? "C:/work/english.pdf"
          : "/tmp/kalamos-test/english.pdf";
      await page.evaluate(async (p) => {
        const main = await import("/src/main.ts" as string);
        await main.getActiveApp().exportDocumentPdf(p);
      }, outPath);

      const action = page.getByTestId("status-action");
      await expect(action).toBeVisible();
      await expect(action).toHaveText(expectedLabel);
    } finally {
      await ctx.close();
    }
  });
}
