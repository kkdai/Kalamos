import { expect, type Page, test } from "@playwright/test";
import { boot, getDoc, newPlatformContext, withIpc } from "./helpers";
import { settleLayout } from "./time";

async function bootWithDraft(
  page: Page,
  tabs: number,
  sidebar: boolean,
  notice: boolean,
) {
  // Seed the in-memory session before the normal startup reads settings and recovery.
  await page.route(
    "**/src/main.ts",
    async (route) => {
      await page.evaluate(
        async ({ tabs, sidebar, notice }) => {
          const ipc = await import("/src/ipc.ts" as string);
          const openTabs = Array.from({ length: tabs }, (_, i) => ({
            path: `/tmp/kalamos-test/${i}.md`,
          }));
          for (const { path } of openTabs) ipc.seedMockFile(path, "# Saved");
          ipc.seedMockSettings({
            ...ipc.DEFAULT_SETTINGS,
            uiLocale: "en",
            openTabs,
            sidebarVisible: sidebar,
            ...(notice ? { seenNotices: [], autoPairMarkdown: false } : {}),
          });
          await ipc.writeRecovery("draft", "unsaved draft");
        },
        { tabs, sidebar, notice },
      );
      await route.continue();
    },
    { times: 1 },
  );
  await boot(page);
  await expect(page.locator("#recovery-banner")).toBeVisible();
  await expect(page.getByTestId("tabbar")).toHaveAttribute(
    "data-visible",
    String(tabs > 1),
  );
  await expect(page.getByTestId("sidebar")).toHaveAttribute(
    "data-visible",
    String(sidebar),
  );
}

async function expectClearance(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await settleLayout(page, [
    "#sidebar",
    "#recovery-banner",
    "#recovery-actions",
  ]);
  const rect = (selector: string) =>
    page.locator(selector).evaluate((el) => el.getBoundingClientRect());
  const sidebar = await rect("#sidebar");
  const toolsBottom = await page
    .locator(".k-theme-btn")
    .evaluateAll((buttons) =>
      Math.max(
        ...buttons.map((button) => button.getBoundingClientRect().bottom),
      ),
    );
  const tabs = await rect(".k-tabbar");
  const banner = await rect("#recovery-banner");
  if (tabs.height) expect(banner.top).toBe(tabs.bottom);
  for (const selector of [
    "#recovery-message",
    "#recovery-restore-btn",
    "#recovery-discard-btn",
  ]) {
    const item = await rect(selector);
    expect(item.top).toBeGreaterThanOrEqual(toolsBottom);
    expect(item.left).toBeGreaterThanOrEqual(sidebar.right);
    expect(item.right).toBeLessThanOrEqual(banner.right);
    expect(item.bottom).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
}

for (const [platform, tabs, sidebar, notice] of [
  ["windows", 2, true, false],
  ["windows", 1, true, false],
  ["windows", 1, true, true],
  ["macos", 1, false, false],
] as const) {
  test(`recovery clears fixed controls: ${platform}, ${tabs} tab(s), sidebar=${sidebar}, notice=${notice}`, async ({
    browser,
  }) => {
    const context = await newPlatformContext(browser, platform);
    try {
      const page = await context.newPage();
      if (notice) await page.setViewportSize({ width: 390, height: 720 });
      await bootWithDraft(page, tabs, sidebar, notice);
      if (notice) {
        await expect(page.getByTestId("feature-notice-banner")).toBeVisible();
      } else if (tabs === 1) {
        await expectClearance(page);
        await page.setViewportSize({ width: 390, height: 720 });
      }
      await expectClearance(page);
      if (tabs === 1) {
        await page.locator("#recovery-restore-btn").click();
        await expect.poll(() => getDoc(page)).toBe("unsaved draft");
      } else {
        // A click near the right edge of Discard used to open the theme menu.
        const discard = page.locator("#recovery-discard-btn");
        const box = await discard.evaluate((el) => el.getBoundingClientRect());
        await page.mouse.click(box.right - 10, box.top + box.height / 2);
        await expect(page.getByTestId("theme-menu")).toBeHidden();
        expect(await withIpc(page, "return await ipc.listRecovery();")).toEqual(
          [],
        );
      }
      await expect(page.locator("#recovery-banner")).toBeHidden();
    } finally {
      await context.close();
    }
  });
}
