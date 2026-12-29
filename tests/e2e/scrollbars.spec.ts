import { expect, type Locator, test } from "@playwright/test";
import { boot, newPlatformContext, setDoc } from "./helpers";
import { settleLayout } from "./time";

// Headless Chromium hides even author-styled scrollbars by default.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

function scrollbarWidth(scroller: Locator) {
  return scroller.evaluate(
    (el) => getComputedStyle(el, "::-webkit-scrollbar").width,
  );
}

for (const platform of ["windows", "macos"] as const) {
  test(`${platform}: only the Windows sidebar and editor use themed scrollbars`, async ({
    browser,
  }) => {
    const context = await newPlatformContext(browser, platform);
    try {
      const page = await context.newPage();
      await boot(page);
      await setDoc(
        page,
        `Intro\n\n| A | B |\n| --- | --- |\n| x | y |\n\n${"Line\n".repeat(150)}`,
      );
      const editor = page.locator(".cm-scroller");
      const sidebar = page.locator(".k-sidebar-body");
      const width = platform === "windows" ? "14px" : "auto";
      expect(await scrollbarWidth(editor)).toBe(width);
      expect(await scrollbarWidth(sidebar)).toBe(width);
      const table = page.locator(".k-table-wrapper");
      expect(await scrollbarWidth(table)).toBe("auto");
      if (platform !== "windows") return;

      // At the top of the document, 16px is inside even the shortest thumb.
      const { right, top, gutter } = await editor.evaluate((el) => {
        const { right, top } = el.getBoundingClientRect();
        return { right, top, gutter: el.offsetWidth - el.clientWidth };
      });
      expect(gutter).toBe(14);
      const thumbWidth = async () => {
        // Sample one row: CSSOM does not reliably report scrollbar hover.
        const row = await page.screenshot({
          clip: { x: right - gutter, y: top + 16, width: gutter, height: 1 },
          scale: "css",
        });
        return page.evaluate(async (png) => {
          const img = new Image();
          img.src = `data:image/png;base64,${png}`;
          await img.decode();
          const ctx = document.createElement("canvas").getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, img.width, 1);
          const pixels = new Uint32Array(data.buffer);
          return pixels.filter((pixel) => pixel !== pixels[0]).length;
        }, row.toString("base64"));
      };
      await page.mouse.move(100, 100);
      expect(await thumbWidth()).toBe(4);
      // Start in the transparent margin, outside even the expanded thumb.
      await page.mouse.move(right - 1, top + 16);
      await expect.poll(thumbWidth).toBe(8);
      await page.mouse.down();
      await expect.poll(thumbWidth).toBe(10);
      await page.mouse.move(right - 1, top + 96, { steps: 4 });
      await page.mouse.up();
      await expect
        .poll(() => editor.evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);

      await page.emulateMedia({ forcedColors: "active" });
      expect(await scrollbarWidth(editor)).toBe("auto");
      expect(await scrollbarWidth(sidebar)).toBe("auto");
    } finally {
      await context.close();
    }
  });
}

test("windows: the sidebar scrollbar corner matches the sidebar", async ({
  browser,
}) => {
  const context = await newPlatformContext(browser, "windows");
  try {
    const page = await context.newPage();
    await boot(page);
    await page.getByTestId("editor").click();
    await page.keyboard.press("Control+Shift+L");
    await expect(page.locator("#sidebar")).toHaveAttribute(
      "data-visible",
      "true",
    );
    await settleLayout(page, ["#sidebar"]);
    const sidebar = page.locator(".k-sidebar-body");
    // Stand in for a long, deeply nested tree so both axes overflow.
    const corner = await sidebar.evaluate((el) => {
      const filler = document.createElement("div");
      filler.style.cssText = "width: 2000px; height: 2000px";
      el.append(filler);
      const { right, bottom } = el.getBoundingClientRect();
      return {
        x: right - 4,
        y: bottom - 4,
        gutter: el.offsetHeight - el.clientHeight,
      };
    });
    expect(corner.gutter).toBe(14);
    const pixel = async (x: number, y: number) =>
      (
        await page.screenshot({
          clip: { x, y, width: 1, height: 1 },
          scale: "css",
        })
      ).toString("base64");
    // The corner shows the sidebar background, not Chromium's white square.
    expect(await pixel(corner.x, corner.y)).toBe(
      await pixel(corner.x - 30, corner.y - 30),
    );
  } finally {
    await context.close();
  }
});
