import { expect, test } from "@playwright/test";
import { boot, getDoc, newPlatformContext, setDoc } from "./helpers";

/** Ctrl+Y is Windows' redo (the Edit menu says so); Ctrl+Shift+Z must redo too, never undo again. */
for (const [platform, undo, redoKeys] of [
  ["windows", "Control+z", ["Control+y", "Control+Shift+Z"]],
  ["macos", "Meta+z", ["Meta+Shift+Z"]],
] as const) {
  for (const redo of redoKeys) {
    test(`redo with ${redo} on ${platform}`, async ({ browser }) => {
      const ctx = await newPlatformContext(browser, platform);
      const page = await ctx.newPage();
      await boot(page);
      await setDoc(page, "a", 1);
      await page.keyboard.type("b");
      await page.keyboard.press(undo);
      await expect.poll(() => getDoc(page)).toBe("a");
      await page.keyboard.press(redo);
      await expect.poll(() => getDoc(page)).toBe("ab");
      await ctx.close();
    });
  }
}
