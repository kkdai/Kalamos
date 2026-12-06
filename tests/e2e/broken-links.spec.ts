import { expect, type Page, test } from "@playwright/test";
import { boot, MOD, setCursor, setDoc, withIpc } from "./helpers";

/**
 * Issue #186: Broken link indicator (missing files, headings, and local images).
 */

const VAULT = "/tmp/kalamos-test/broken-links-vault";

async function openVaultFile(page: Page, filePath: string): Promise<void> {
  await page.evaluate(async (path) => {
    const main = await import("/src/main.ts" as string);
    const app = main.getActiveApp();
    await app.openDocument(path);
    app.editor.setCursor(0);
    app.editor.view.focus();
  }, filePath);
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const main = await import("/src/main.ts" as string);
        return main.getActiveApp().getCurrentPath();
      }),
    )
    .toBe(filePath);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#186 marks broken files, anchors, cross-file anchors, and local images with hover tooltip & aria; ignores valid & external links", async ({
  page,
}) => {
  const docContent = [
    "# 測試文件",
    "",
    "## 現有標題",
    "",
    "有效連結：[其他](other.md)、[跨檔錨點](other.md#詳細設計)、[編碼](<sub/my note (1).md#子節>)、[本檔](#現有標題)、[外部](https://example.com/missing.md)、[郵件](mailto:a@example.com)",
    "",
    "失效檔案：[找不到的檔](missing.md)",
    "",
    "失效本檔錨點：[找不到的標題](#不存在的標題)",
    "",
    "失效跨檔錨點：[跨檔缺標題](other.md#沒有這個標題)",
    "",
    "![遺失的插圖](assets/missing.png)",
    "",
    "尾段",
  ].join("\n");

  await withIpc(
    page,
    `ipc.seedMockDir(arg.vault);
     ipc.seedMockFile(arg.vault + '/other.md', '# 其他\\n\\n## 詳細設計\\n');
     ipc.seedMockFile(arg.vault + '/sub/my note (1).md', '# 空白檔\\n\\n## 子節\\n');
     ipc.seedMockFile(arg.vault + '/index.md', arg.docContent);`,
    { vault: VAULT, docContent },
  );

  await openVaultFile(page, `${VAULT}/index.md`);

  const brokenLinks = page.locator(".cm-content .k-link-broken");
  await expect(brokenLinks).toHaveCount(3);

  const missingFileLink = page.locator(".cm-content .k-link-broken", {
    hasText: "找不到的檔",
  });
  await expect(missingFileLink).toHaveAttribute(
    "data-broken-link",
    "missing-file",
  );
  await expect(missingFileLink).toHaveAttribute("aria-invalid", "true");
  await expect(missingFileLink).toHaveAttribute(
    "aria-description",
    "找不到檔案 missing.md",
  );

  const missingHeadingLink = page.locator(".cm-content .k-link-broken", {
    hasText: "找不到的標題",
  });
  await expect(missingHeadingLink).toHaveAttribute(
    "data-broken-link",
    "missing-heading",
  );
  await expect(missingHeadingLink).toHaveAttribute(
    "aria-description",
    "找不到標題 #不存在的標題",
  );

  const missingCrossLink = page.locator(".cm-content .k-link-broken", {
    hasText: "跨檔缺標題",
  });
  await expect(missingCrossLink).toHaveAttribute(
    "data-broken-link",
    "missing-heading",
  );
  await expect(missingCrossLink).toHaveAttribute(
    "aria-description",
    "找不到標題 #沒有這個標題",
  );

  // Missing local image widget shows consistent broken-image fallback.
  const brokenImg = page.locator(
    '.cm-content [data-testid="image-widget"][data-broken-link="missing-image"]',
  );
  await expect(brokenImg).toHaveCount(1);
  await expect(brokenImg).toHaveAttribute("aria-invalid", "true");
  await expect(brokenImg).toHaveAttribute(
    "aria-description",
    "找不到圖片 assets/missing.png",
  );
  await expect(brokenImg.getByTestId("image-fallback")).toContainText(
    "找不到圖片 assets/missing.png",
  );

  // Hovering a broken file link shows tooltip with exact reason.
  await missingFileLink.hover();
  const tooltip = page.getByTestId("broken-link-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("找不到檔案 missing.md");

  // Hovering a broken heading link updates tooltip reason.
  await missingHeadingLink.hover();
  await expect(tooltip).toContainText("找不到標題 #不存在的標題");

  // Hovering a broken image widget shows tooltip reason too.
  await brokenImg.hover();
  await expect(tooltip).toContainText("找不到圖片 assets/missing.png");

  // Source mode (Cmd/Ctrl+/) hides all broken link indicators.
  await page.keyboard.press(`${MOD}+Slash`);
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(0);
  await expect(page.locator(".cm-content [data-broken-link]")).toHaveCount(0);

  // Toggling back to Live Preview restores them.
  await page.keyboard.press(`${MOD}+Slash`);
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(3);
  await expect(brokenImg).toHaveCount(1);
});

test("#186 clears broken marks when missing.md is created externally, in Kalamos, or when heading is renamed", async ({
  page,
}) => {
  const docContent = [
    "# 原本標題",
    "",
    "連到外部新建：[a](missing.md)",
    "",
    "連到編輯器新建：[b](created-in-app.md)",
    "",
    "連到錨點：[c](#不存在的標題)",
    "",
  ].join("\n");

  await withIpc(
    page,
    `ipc.seedMockDir(arg.vault);
     ipc.seedMockFile(arg.vault + '/doc.md', arg.docContent);`,
    { vault: VAULT, docContent },
  );

  await openVaultFile(page, `${VAULT}/doc.md`);
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(3);

  // 1. Create missing.md externally and notify fs watcher → `[a](missing.md)` clears!
  await withIpc(
    page,
    `ipc.seedMockFile(arg.vault + '/missing.md', '# 外部建立\\n');
     await ipc.triggerMockFsChanged({ root: arg.vault, paths: [arg.vault + '/missing.md'] });`,
    { vault: VAULT },
  );
  await expect(
    page.locator(".cm-content .k-link-broken", { hasText: "a" }),
  ).toHaveCount(0);
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(2);

  // 2. Create created-in-app.md inside Kalamos (new tab + Save As) → `[b](created-in-app.md)` clears!
  await page.evaluate(async (targetPath) => {
    const main = await import("/src/main.ts" as string);
    const app = main.getActiveApp();
    await app.newTab();
    app.editor.setContent("# 編輯器建立\n");
    await app.saveDocumentAs(targetPath);
    await app.openDocument(
      `${targetPath.slice(0, targetPath.lastIndexOf("/"))}/doc.md`,
    );
    app.editor.setCursor(0);
  }, `${VAULT}/created-in-app.md`);
  await expect(
    page.locator(".cm-content .k-link-broken", { hasText: "b" }),
  ).toHaveCount(0);
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(1);

  // 3. Rename `# 原本標題` to `# 不存在的標題` → `[c](#不存在的標題)` clears!
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const view = main.getActiveApp().editor.view;
    const text = view.state.doc.toString();
    const idx = text.indexOf("原本標題");
    view.dispatch({
      changes: { from: idx, to: idx + 4, insert: "不存在的標題" },
    });
  });
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(0);
});

test("#186 untitled documents only check in-document heading anchors", async ({
  page,
}) => {
  await withIpc(page, "ipc.resetMockCheckFilesReadableCallCount();");
  const src = "# 標題\n\n[ok](#標題) [bad](#缺標題) [rel](missing.md)\n";
  await setDoc(page, src, 0);

  const broken = page.locator(".cm-content .k-link-broken");
  await expect(broken).toHaveCount(1);
  await expect(broken.first()).toHaveText("bad");
  await expect(broken.first()).toHaveAttribute(
    "data-broken-reason",
    "找不到標題 #缺標題",
  );

  // Trigger a small edit and verify no file readability IPC is fired.
  await setCursor(page, src.length);
  await page.keyboard.type("x");
  await expect(broken).toHaveCount(1);
  expect(
    await withIpc<number>(
      page,
      "return ipc.getMockCheckFilesReadableCallCount();",
    ),
  ).toBe(0);
});

test("#186 stays fluid when typing in a 500-link document with batched IPC", async ({
  page,
}) => {
  const lines = ["# 500 連結效能測試", "", "輸入行："];
  const validFiles: string[] = [];
  for (let i = 0; i < 500; i++) {
    if (i % 5 === 0) {
      validFiles.push(`${VAULT}/ok-${i}.md`);
      lines.push(`- 項目 ${i}：[有效 ${i}](ok-${i}.md)`);
    } else {
      lines.push(`- 項目 ${i}：[失效 ${i}](missing-${i}.md)`);
    }
  }
  const docContent = `${lines.join("\n")}\n`;

  await withIpc(
    page,
    `ipc.seedMockDir(arg.vault);
     for (const p of arg.validFiles) ipc.seedMockFile(p, '# OK\\n');
     ipc.seedMockFile(arg.vault + '/big.md', arg.docContent);
     ipc.resetMockCheckFilesReadableCallCount();`,
    { vault: VAULT, validFiles, docContent },
  );

  await openVaultFile(page, `${VAULT}/big.md`);

  // Wait until visible broken links are decorated.
  await expect
    .poll(async () => page.locator(".cm-content .k-link-broken").count())
    .toBeGreaterThan(0);

  const callsAfterOpen = await withIpc<number>(
    page,
    "return ipc.getMockCheckFilesReadableCallCount();",
  );
  // Batched check for visible viewport (far fewer than 500 IPC calls).
  expect(callsAfterOpen).toBeLessThanOrEqual(2);

  // Measure typing 30 characters into the typing line.
  const avgKeyMs = await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const view = main.getActiveApp().editor.view;
    const line = view.state.doc.line(3);
    let pos = line.to;
    const samples: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now();
      view.dispatch({
        changes: { from: pos, to: pos, insert: "x" },
        selection: { anchor: pos + 1 },
        userEvent: "input.type",
      });
      samples.push(performance.now() - t0);
      pos += 1;
    }
    return samples.reduce((a, b) => a + b, 0) / samples.length;
  });

  // Zero additional IPC calls during typing (even after debounce window).
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 350)));
  const callsAfterTyping = await withIpc<number>(
    page,
    "return ipc.getMockCheckFilesReadableCallCount();",
  );
  expect(callsAfterTyping).toBe(callsAfterOpen);
  expect(avgKeyMs).toBeLessThan(25);
});
