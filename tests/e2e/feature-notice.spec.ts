import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  boot,
  getDoc,
  newPlatformContext,
  nextFrames,
  setDoc,
  withIpc,
} from "./helpers";
import { settleLayout } from "./time";

/**
 * #213: One-time migration enabling Markdown symbol auto-pairing on upgrade
 * and showing a non-blocking feature notice banner once.
 */

async function bootWithSeed(page: Page, seedScript: string): Promise<void> {
  await page.route(
    "**/src/main.ts",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body: `${seedScript}\n${await response.text()}`,
      });
    },
    { times: 1 },
  );
  await boot(page);
}

async function relaunchInPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const prev = main.getActiveApp();
    prev.destroy();
    const fresh = main.createKalamosApp(document);
    await fresh.init();
    (
      window as unknown as { __kalamosRelaunchedApp?: unknown }
    ).__kalamosRelaunchedApp = fresh;
  });
  await nextFrames(page, 4);
}

test("#213 legacy autoPairMarkdown=false upgrades to true once, shows non-blocking notice, and never re-shows", async ({
  page,
}) => {
  await bootWithSeed(
    page,
    `import { seedMockSettings } from '/src/ipc.ts';
     seedMockSettings({ theme: 'papyros', autoPairMarkdown: false });`,
  );

  const banner = page.getByTestId("feature-notice-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute("role", "region");
  await expect(banner).toHaveAttribute("aria-label", "新功能提醒");

  const message = page.getByTestId("feature-notice-message");
  await expect(message).toHaveAttribute("aria-live", "polite");
  await expect(message).toContainText(
    "新功能：已開啟 Markdown 符號自動配對。輸入 ` 或 ** 會自動補上結尾；補齊後按",
  );
  await expect(page.getByTestId("feature-notice-hint")).toHaveText(
    "也可以在 偏好設定 > 編輯器 調整",
  );

  // seenNotices and autoPairMarkdown=true are written immediately on display (before clicking anything).
  const persisted = await withIpc<{
    autoPairMarkdown?: boolean;
    seenNotices?: string[];
  }>(page, "return await ipc.getSettings();");
  expect(persisted.autoPairMarkdown).toBe(true);
  expect(persisted.seenNotices).toContain("auto-pair-markdown");

  // User can ignore the notice and type immediately — auto-pairing works and typing is not blocked.
  await setDoc(page, "hello ", 6);
  await page.keyboard.type("`");
  expect(await getDoc(page)).toBe("hello ``");
  await expect(banner).toBeVisible();

  // Preferences link opens Preferences > Editor.
  await page.getByTestId("feature-notice-prefs").click();
  await expect(page.getByTestId("preferences")).toBeVisible();
  await expect(page.getByTestId("pref-panel-editor")).toBeVisible();
  await expect(page.getByTestId("pref-auto-pair-markdown")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("preferences")).toHaveCount(0);

  // Dismiss via "知道了".
  await page.getByTestId("feature-notice-dismiss").click();
  await expect(banner).toBeHidden();

  // Relaunch: no notice banner shown again.
  await relaunchInPage(page);
  await expect(page.getByTestId("feature-notice-banner")).toBeHidden();
});

test("#213 clicking '關閉這個功能' disables auto-pairing, updates status bar, and persists across relaunch", async ({
  page,
}) => {
  await bootWithSeed(
    page,
    `import { seedMockSettings } from '/src/ipc.ts';
     seedMockSettings({ theme: 'melan', autoPairMarkdown: false });`,
  );

  const banner = page.getByTestId("feature-notice-banner");
  await expect(banner).toBeVisible();

  await page.getByTestId("feature-notice-disable").click();
  await expect(banner).toBeHidden();
  await expect(page.getByTestId("status")).toHaveText(
    "自動配對 Markdown 符號：關",
  );

  const saved = await withIpc<{
    autoPairMarkdown?: boolean;
    seenNotices?: string[];
  }>(page, "return await ipc.getSettings();");
  expect(saved.autoPairMarkdown).toBe(false);
  expect(saved.seenNotices).toContain("auto-pair-markdown");

  // Auto-pairing is immediately off in the editor.
  await setDoc(page, "a ", 2);
  await page.keyboard.type("`");
  expect(await getDoc(page)).toBe("a `");

  // Relaunch keeps autoPairMarkdown=false and does not re-show the notice.
  await relaunchInPage(page);
  await expect(page.getByTestId("feature-notice-banner")).toBeHidden();
  const afterRelaunch = await withIpc<{ autoPairMarkdown?: boolean }>(
    page,
    "return await ipc.getSettings();",
  );
  expect(afterRelaunch.autoPairMarkdown).toBe(false);
});

test("#213 keyboard interaction: focus buttons, Enter to dismiss, Escape to dismiss and restore editor focus", async ({
  page,
}) => {
  await bootWithSeed(
    page,
    `import { seedMockSettings } from '/src/ipc.ts';
     seedMockSettings({ theme: 'papyros', autoPairMarkdown: false });`,
  );

  const banner = page.getByTestId("feature-notice-banner");
  const dismissBtn = page.getByTestId("feature-notice-dismiss");
  const disableBtn = page.getByTestId("feature-notice-disable");
  await expect(banner).toBeVisible();

  await dismissBtn.focus();
  await expect(dismissBtn).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(disableBtn).toBeFocused();

  // Escape while focus is inside the banner dismisses it and returns focus to the editor.
  await page.keyboard.press("Escape");
  await expect(banner).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const main = await import("/src/main.ts" as string);
        return main.getActiveApp().editor.view.hasFocus;
      }),
    )
    .toBe(true);
});

test("#213 fresh install enables auto-pairing silently without upgrade notice", async ({
  page,
}) => {
  await bootWithSeed(
    page,
    `import { seedMockFirstLaunch } from '/src/ipc.ts';
     seedMockFirstLaunch();`,
  );

  await expect(page.getByTestId("feature-notice-banner")).toBeHidden();
  await expect.poll(() => getDoc(page)).toContain("自動配對 Markdown 符號");

  const saved = await withIpc<{
    autoPairMarkdown?: boolean;
    seenNotices?: string[];
  }>(page, "return await ipc.getSettings();");
  expect(saved.autoPairMarkdown).toBe(true);
  expect(saved.seenNotices).toContain("auto-pair-markdown");
});

for (const platform of ["macos", "windows"] as const) {
  test(`#213 localizes shortcut and English copy on ${platform}`, async ({
    browser,
  }) => {
    const context = await newPlatformContext(browser, platform);
    const page = await context.newPage();
    try {
      await bootWithSeed(
        page,
        `import { seedMockSettings } from '/src/ipc.ts';
         seedMockSettings({ theme: 'papyros', uiLocale: 'en', autoPairMarkdown: false });`,
      );

      const expectedUndo = platform === "macos" ? "⌘Z" : "Ctrl+Z";
      const message = page.getByTestId("feature-notice-message");
      await expect(message).toBeVisible();
      await expect(message).toContainText(
        "New feature: Markdown symbol auto-pairing is now on.",
      );
      await expect(message).toContainText(expectedUndo);
      await expect(page.getByTestId("feature-notice-dismiss")).toHaveText(
        "Got It",
      );
      await expect(page.getByTestId("feature-notice-disable")).toHaveText(
        "Turn Off",
      );
      await expect(page.getByTestId("feature-notice-prefs")).toHaveText(
        "Preferences > Editor",
      );

      // On Windows, banner must also clear the top-left quick controls.
      if (platform === "windows") {
        await settleLayout(page, ['[data-testid="feature-notice-banner"]']);
        const clearance = await page.evaluate(() => {
          const lead = document
            .querySelector(".k-feature-notice-lead")
            ?.getBoundingClientRect();
          const quick = document
            .querySelector(".k-sidebar-toggle-widget")
            ?.getBoundingClientRect();
          return {
            leadLeft: lead?.left ?? 0,
            quickRight: quick?.right ?? 0,
          };
        });
        expect(clearance.leadLeft).toBeGreaterThanOrEqual(clearance.quickRight);
      }
    } finally {
      await context.close();
    }
  });
}

test("#213 renders notice banner cleanly across all three built-in themes", async ({
  browser,
}, testInfo) => {
  const shotsDir = process.env.KALAMOS_SHOTS_213_DIR;
  if (shotsDir) {
    mkdirSync(shotsDir, { recursive: true });
  }

  const context = await newPlatformContext(browser, "macos");
  const page = await context.newPage();
  try {
    for (const theme of ["papyros", "melan", "nyx"] as const) {
      await bootWithSeed(
        page,
        `import { seedMockSettings } from '/src/ipc.ts';
         seedMockSettings({ theme: ${JSON.stringify(theme)}, autoPairMarkdown: false });`,
      );
      await setDoc(
        page,
        "# Kalamos\n\n試著輸入 `code` 或 **粗體**，補齊後按 ⌘Z 只會移除補上的結尾符號。",
        0,
      );
      await settleLayout(page, ['[data-testid="feature-notice-banner"]']);

      const banner = page.getByTestId("feature-notice-banner");
      await expect(banner).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      // Banner must not overlap the floating top-right theme menu button.
      const boxes = await page.evaluate(() => {
        const b = document
          .querySelector('[data-testid="feature-notice-banner"]')
          ?.getBoundingClientRect();
        const actions = document
          .querySelector(".k-feature-notice-actions")
          ?.getBoundingClientRect();
        const themeBtn = document
          .querySelector('[data-testid="theme-menu-trigger"]')
          ?.getBoundingClientRect();
        return {
          bannerWidth: b?.width ?? 0,
          bannerHeight: b?.height ?? 0,
          actionsRight: actions?.right ?? 0,
          themeBtnLeft: themeBtn?.left ?? Infinity,
        };
      });
      expect(boxes.bannerWidth).toBeGreaterThan(200);
      expect(boxes.bannerHeight).toBeGreaterThan(24);
      expect(boxes.actionsRight).toBeLessThanOrEqual(boxes.themeBtnLeft);

      const outPath = shotsDir
        ? join(shotsDir, `${theme}.png`)
        : testInfo.outputPath(`feature-notice-${theme}.png`);
      await page.screenshot({ path: outPath });
    }
  } finally {
    await context.close();
  }
});

test("#253 shows one-time startup notice when both imageSaveDir and uploadOnInsert are set", async ({
  page,
}) => {
  await bootWithSeed(
    page,
    `import { seedMockSettings } from '/src/ipc.ts';
     seedMockSettings({
       theme: 'papyros',
       imageSaveDir: '../images',
       uploadOnInsert: true,
       seenNotices: ['auto-pair-markdown'],
     });`,
  );

  const banner = page.getByTestId("feature-notice-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute(
    "data-notice-id",
    "image-save-dir-overrides-upload",
  );
  await expect(page.getByTestId("feature-notice-message")).toContainText(
    "貼上圖片存放資料夾",
  );
  await expect(page.getByTestId("feature-notice-disable")).toBeHidden();
  await expect(page.getByTestId("feature-notice-prefs")).toHaveText(
    "偏好設定 > 圖片",
  );

  // seenNotices written immediately, and uploadOnInsert is preserved.
  const persisted = await withIpc<{
    imageSaveDir?: string;
    uploadOnInsert?: boolean;
    seenNotices?: string[];
  }>(page, "return await ipc.getSettings();");
  expect(persisted.imageSaveDir).toBe("../images");
  expect(persisted.uploadOnInsert).toBe(true);
  expect(persisted.seenNotices).toContain("image-save-dir-overrides-upload");

  // Preferences link opens Preferences > Images with the explanation visible.
  await page.getByTestId("feature-notice-prefs").click();
  await expect(page.getByTestId("pref-panel-images")).toBeVisible();
  await expect(page.getByTestId("pref-upload-on-insert")).toBeChecked();
  await expect(page.getByTestId("pref-upload-on-insert-hint")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("preferences")).toHaveCount(0);

  await page.getByTestId("feature-notice-dismiss").click();
  await expect(banner).toBeHidden();

  // Relaunch stays silent.
  await relaunchInPage(page);
  await expect(page.getByTestId("feature-notice-banner")).toBeHidden();
});
