import { expect, type Page, test } from "@playwright/test";
import {
  boot,
  getDoc,
  getSelection,
  MOD,
  newPlatformContext,
  nextFrames,
} from "./helpers";

/**
 * #169 startup tab restoration & #170 reopen closed tab (⇧⌘T / Ctrl+Shift+T)
 * plus theme-cycle shortcut migration (⌃⌘T on macOS, Ctrl+Alt+Shift+T on Windows).
 */

const tabs = (page: Page) => page.getByTestId("tab");
const tabbar = (page: Page) => page.getByTestId("tabbar");
const status = (page: Page) => page.getByTestId("status");

async function runApp<T>(page: Page, fn: string, arg?: unknown): Promise<T> {
  return page.evaluate(
    async ({ fn, arg }) => {
      const main = await import("/src/main.ts" as string);
      const ipc = await import("/src/ipc.ts" as string);
      const app = main.getActiveApp();
      return new Function(
        "app",
        "ipc",
        "arg",
        `return (async () => { ${fn} })();`,
      )(app, ipc, arg);
    },
    { fn, arg },
  );
}

async function relaunchInPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const current = (
      window as unknown as { __relaunchedApp?: { destroy(): void } }
    ).__relaunchedApp;
    if (current) {
      current.destroy();
    } else {
      main.getActiveApp()?.destroy();
    }
    const fresh = main.createKalamosApp(document);
    (window as unknown as { __relaunchedApp?: unknown }).__relaunchedApp =
      fresh;
    await fresh.init();
  });
}

async function runFreshApp<T>(
  page: Page,
  fn: string,
  arg?: unknown,
): Promise<T> {
  return page.evaluate(
    async ({ fn, arg }) => {
      const ipc = await import("/src/ipc.ts" as string);
      const app = (window as unknown as { __relaunchedApp?: unknown })
        .__relaunchedApp;
      return new Function(
        "app",
        "ipc",
        "arg",
        `return (async () => { ${fn} })();`,
      )(app, ipc, arg);
    },
    { fn, arg },
  );
}

test.describe("#169 startup tab restoration", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page);
  });

  test("restores 3 named tabs in order with 2nd active, cursor preserved, and lazy background tabs", async ({
    page,
  }) => {
    const a = "/tmp/kalamos-test/s169/a.md";
    const b = "/tmp/kalamos-test/s169/b.md";
    const c = "/tmp/kalamos-test/s169/c.md";

    await runApp(
      page,
      `const [a, b, c] = arg;
       ipc.seedMockFile(a, '# Alpha\\n\\nFirst document.');
       ipc.seedMockFile(b, '# Bravo\\n\\nSecond document with cursor.');
       ipc.seedMockFile(c, '# Charlie\\n\\nThird document.');
       await app.openDocument(a);
       await app.openDocument(b);
       await app.openDocument(c);
       app.activateTab(app.getTabs()[1].id);
       app.editor.setCursor(16);
       await app.quit();`,
      [a, b, c],
    );

    await relaunchInPage(page);

    await expect(tabbar(page)).toBeVisible();
    await expect(tabs(page)).toHaveText(["a.md", "b.md", "c.md"]);
    await expect(tabs(page).nth(1)).toHaveAttribute("data-active", "true");
    expect(await getDoc(page)).toBe("# Bravo\n\nSecond document with cursor.");
    expect(await getSelection(page)).toEqual({ anchor: 16, head: 16 });

    // Inactive tabs stay lazy until clicked.
    const loadedBefore = await runFreshApp<boolean[]>(
      page,
      "return app.getTabs().map((t) => t.loaded);",
    );
    expect(loadedBefore).toEqual([false, true, false]);

    // Clicking the 1st deferred tab loads and displays it.
    await tabs(page).nth(0).click();
    await expect(tabs(page).nth(0)).toHaveAttribute("data-active", "true");
    await expect.poll(() => getDoc(page)).toBe("# Alpha\n\nFirst document.");
    const loadedAfter = await runFreshApp<boolean[]>(
      page,
      "return app.getTabs().map((t) => t.loaded);",
    );
    expect(loadedAfter).toEqual([true, true, false]);
  });

  test("skips externally deleted file on startup and shows status bar notice", async ({
    page,
  }) => {
    const a = "/tmp/kalamos-test/s169-del/a.md";
    const b = "/tmp/kalamos-test/s169-del/b.md";
    const c = "/tmp/kalamos-test/s169-del/c.md";

    await runApp(
      page,
      `const [a, b, c] = arg;
       ipc.seedMockFile(a, '# A');
       ipc.seedMockFile(b, '# B');
       ipc.seedMockFile(c, '# C');
       await app.openDocument(a);
       await app.openDocument(b);
       await app.openDocument(c);
       await app.quit();
       ipc.deleteMockFile(b);`,
      [a, b, c],
    );

    await relaunchInPage(page);

    await expect(tabs(page)).toHaveText(["a.md", "c.md"]);
    await expect(status(page)).toHaveText("有 1 個分頁無法還原");
  });

  test("does not restore tabs when startupBehavior is set to blank in Preferences", async ({
    page,
  }) => {
    const a = "/tmp/kalamos-test/s169-blank/a.md";
    const b = "/tmp/kalamos-test/s169-blank/b.md";

    await runApp(
      page,
      `const [a, b] = arg;
       ipc.seedMockFile(a, '# A');
       ipc.seedMockFile(b, '# B');
       await app.openDocument(a);
       await app.openDocument(b);`,
      [a, b],
    );

    // Verify updated Preferences label and switch to blank.
    await page.keyboard.press(`${MOD}+Comma`);
    const startupSelect = page.getByTestId("pref-startup");
    await expect(
      startupSelect.locator('option[value="restoreFolder"]'),
    ).toHaveText("還原上次的資料夾與分頁");
    await startupSelect.selectOption("blank");
    await expect
      .poll(() =>
        runApp<string>(
          page,
          "return (await ipc.getSettings()).startupBehavior;",
        ),
      )
      .toBe("blank");
    await page.getByTestId("pref-close").click();

    await runApp(page, "await app.quit();");
    await relaunchInPage(page);

    await expect(tabbar(page)).toBeHidden();
    const restoredPaths = await runFreshApp<Array<string | null>>(
      page,
      "return app.getTabs().map((t) => t.path);",
    );
    expect(restoredPaths).toEqual([null]);
  });

  test("OS open-with restores saved tabs first, deduplicates already-open file, and opens new file", async ({
    page,
  }) => {
    const a = "/tmp/kalamos-test/s169-os/a.md";
    const b = "/tmp/kalamos-test/s169-os/b.md";
    const c = "/tmp/kalamos-test/s169-os/c.md";

    await runApp(
      page,
      `const [a, b, c] = arg;
       ipc.seedMockFile(a, '# A');
       ipc.seedMockFile(b, '# B');
       ipc.seedMockFile(c, '# C');
       await app.openDocument(a);
       await app.openDocument(b);
       await app.quit();
       const saved = await ipc.getSettings();
       ipc.resetMockState();
       ipc.seedMockFile(a, '# A');
       ipc.seedMockFile(b, '# B');
       ipc.seedMockFile(c, '# C');
       ipc.seedMockSettings(saved);
       await ipc.triggerMockOpenFiles({ paths: [a, c] });`,
      [a, b, c],
    );

    await relaunchInPage(page);

    await expect(tabs(page)).toHaveText(["a.md", "b.md", "c.md"]);
    await expect(tabs(page).nth(2)).toHaveAttribute("data-active", "true");
    expect(await getDoc(page)).toBe("# C");
  });
});

test.describe("#170 reopen closed tab & theme shortcut", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page);
  });

  test("reopens closed tabs in LIFO order, restores position/cursor/scroll, and toggles menu disabled state", async ({
    page,
  }) => {
    const a = "/tmp/kalamos-test/s170/a.md";
    const b = "/tmp/kalamos-test/s170/b.md";
    const c = "/tmp/kalamos-test/s170/c.md";
    const longBody = Array.from(
      { length: 120 },
      (_, i) => `第 ${i + 1} 段測試內容。`,
    ).join("\n\n");

    // Empty closed stack: menu disabled, shortcut does nothing.
    await expect
      .poll(() =>
        runApp<boolean | undefined>(
          page,
          "return ipc.getMockMenuState()?.enabled?.['file.reopenClosedTab'];",
        ),
      )
      .toBe(false);
    await page.locator(".cm-content").click();
    await page.keyboard.press(`${MOD}+Shift+T`);
    await expect(tabbar(page)).toBeHidden();
    await expect(status(page)).toHaveText("");

    await runApp(
      page,
      `const { a, b, c, longBody } = arg;
       ipc.seedMockFile(a, '# Alpha\\n\\n' + longBody);
       ipc.seedMockFile(b, '# Bravo\\n\\n' + longBody);
       ipc.seedMockFile(c, '# Charlie\\n\\nKeep open.');
       await app.openDocument(a);
       app.editor.setCursor(12);
       await app.openDocument(b);
       app.editor.setCursor(18);
       await app.openDocument(c);`,
      { a, b, c, longBody },
    );
    await expect(tabs(page)).toHaveText(["a.md", "b.md", "c.md"]);

    // Scroll B before closing A then B.
    await tabs(page).nth(1).click();
    await expect(tabs(page).nth(1)).toHaveAttribute("data-active", "true");
    await nextFrames(page, 2);
    await page.locator(".cm-scroller").evaluate((el) => {
      el.scrollTop = 900;
    });
    await nextFrames(page, 2);
    const savedScrollB = await page
      .locator(".cm-scroller")
      .evaluate((el) => el.scrollTop);
    expect(savedScrollB).toBeGreaterThan(700);

    // Close A, then close B.
    await runApp(
      page,
      `await app.closeTab(app.getTabs()[0].id);
       await app.closeTab(app.getTabs()[0].id);`,
    );
    await expect(tabbar(page)).toBeHidden();
    await expect
      .poll(() =>
        runApp<boolean | undefined>(
          page,
          "return ipc.getMockMenuState()?.enabled?.['file.reopenClosedTab'];",
        ),
      )
      .toBe(true);

    // 1st ⇧⌘T reopens B with cursor and scroll restored.
    await page.locator(".cm-content").click();
    await page.keyboard.press(`${MOD}+Shift+T`);
    await expect(tabs(page)).toHaveText(["b.md", "c.md"]);
    await expect(tabs(page).nth(0)).toHaveAttribute("data-active", "true");
    expect(await getSelection(page)).toEqual({ anchor: 18, head: 18 });
    await expect
      .poll(() => page.locator(".cm-scroller").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(700);

    // 2nd ⇧⌘T reopens A in its original 1st slot with cursor restored; menu becomes disabled.
    await page.keyboard.press(`${MOD}+Shift+T`);
    await expect(tabs(page)).toHaveText(["a.md", "b.md", "c.md"]);
    await expect(tabs(page).nth(0)).toHaveAttribute("data-active", "true");
    expect(await getSelection(page)).toEqual({ anchor: 12, head: 12 });
    await expect
      .poll(() =>
        runApp<boolean | undefined>(
          page,
          "return ipc.getMockMenuState()?.enabled?.['file.reopenClosedTab'];",
        ),
      )
      .toBe(false);
  });

  test("switches to already-open file without duplicating, and skips deleted file with status notice", async ({
    page,
  }) => {
    const a = "/tmp/kalamos-test/s170-edge/a.md";
    const b = "/tmp/kalamos-test/s170-edge/b.md";
    const c = "/tmp/kalamos-test/s170-edge/c.md";

    await runApp(
      page,
      `const [a, b, c] = arg;
       ipc.seedMockFile(a, '# A');
       ipc.seedMockFile(b, '# B');
       ipc.seedMockFile(c, '# C');
       await app.openDocument(a);
       await app.openDocument(b);
       await app.openDocument(c);
       await app.closeTab(app.getTabs()[0].id); // close A
       await app.closeTab(app.getTabs()[0].id); // close B
       await app.openDocument(b);
       app.activateTab(app.getTabs()[0].id);`,
      [a, b, c],
    );
    await expect(tabs(page)).toHaveText(["c.md", "b.md"]);
    await expect(tabs(page).nth(0)).toHaveAttribute("data-active", "true");

    // ⇧⌘T pops B -> already open -> switches to B without opening a second tab.
    await page.locator(".cm-content").click();
    await page.keyboard.press(`${MOD}+Shift+T`);
    await expect(tabs(page)).toHaveText(["c.md", "b.md"]);
    await expect(tabs(page).nth(1)).toHaveAttribute("data-active", "true");

    // Close C, delete C from disk -> stack now has [A, C(deleted)].
    await runApp(
      page,
      `await app.closeTab(app.getTabs()[0].id);
       ipc.deleteMockFile(arg);`,
      c,
    );

    // ⇧⌘T tries C (missing -> status notice), skips C, and reopens A.
    await page.locator(".cm-content").click();
    await page.keyboard.press(`${MOD}+Shift+T`);
    await expect(tabs(page)).toHaveText(["a.md", "b.md"]);
    await expect(tabs(page).nth(0)).toHaveAttribute("data-active", "true");
    await expect(status(page)).toContainText("c.md");
  });
});

for (const platform of ["macos", "windows"] as const) {
  test(`#170 theme cycle shortcut & cheatsheet work on ${platform}`, async ({
    browser,
  }) => {
    const ctx = await newPlatformContext(browser, platform);
    const page = await ctx.newPage();
    try {
      await boot(page);

      const themeCombo =
        platform === "macos" ? "Control+Meta+t" : "Control+Alt+Shift+t";
      await page.keyboard.press(themeCombo);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        "papyros",
      );
      await page.keyboard.press(themeCombo);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "melan");
      await page.keyboard.press(themeCombo);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "nyx");

      // Open keyboard shortcuts cheatsheet and verify both updated shortcuts.
      const cheatsheetCombo =
        platform === "macos" ? "Meta+Alt+Slash" : "Control+Alt+Slash";
      await page.keyboard.press(cheatsheetCombo);
      const dialog = page.getByTestId("shortcuts-dialog");
      await expect(dialog).toBeVisible();

      const reopenKey = dialog
        .locator(
          '[data-shortcut-id="file.reopenClosedTab"] [data-testid="shortcut-key"]',
        )
        .first();
      const cycleThemeKey = dialog
        .locator(
          '[data-shortcut-id="view.cycleTheme"] [data-testid="shortcut-key"]',
        )
        .first();

      if (platform === "macos") {
        await expect(reopenKey).toHaveText("⇧⌘T");
        await expect(cycleThemeKey).toHaveText("⌃⌘T");
      } else {
        await expect(reopenKey).toHaveText("Ctrl+Shift+T");
        await expect(cycleThemeKey).toHaveText("Ctrl+Alt+Shift+T");
      }
    } finally {
      await ctx.close();
    }
  });
}
