import { expect, test } from "@playwright/test";
import { boot, getDoc, setDoc, withIpc } from "./helpers";

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("F5 uses the editor palette for slides, controls, code and diagrams", async ({
  page,
}) => {
  await withIpc(
    page,
    `ipc.seedMockCustomTheme('forest', ':root[data-custom-theme] { color-scheme: dark; --k-bg: #102010; --k-surface: #203020; --k-text: #e0f0e0; --k-accent: #80b080; }');`,
  );
  await page.getByTestId("theme-menu-button").click();
  await page.locator('[data-theme-id="custom:forest"]').click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "custom:forest",
  );
  await setDoc(
    page,
    "# Slides\n\n```js\nconst x = 1;\n```\n\n---\n\n```mermaid\nflowchart LR\nA --> B\n```",
  );
  await page.keyboard.press("F5");
  const slides = page.getByTestId("slides");
  const stage = slides.locator(".k-slide-stage");
  const button = slides.locator("button").last();
  const paper = "rgb(16, 32, 16)";
  const surface = "rgb(32, 48, 32)";
  const text = "rgb(224, 240, 224)";
  await expect(slides).toHaveCSS("background-color", surface);
  await expect(stage).toHaveCSS("background-color", paper);
  await expect(stage.locator("h1")).toHaveCSS("color", text);
  await expect(stage.locator("pre")).toHaveCSS("background-color", surface);
  await expect(button).toHaveCSS("background-color", paper);
  await expect(button).toHaveCSS("color", text);
  await page.keyboard.press("ArrowRight");
  const node = stage.locator(".k-diagram svg .node rect").first();
  await expect(node).toHaveCSS("fill", surface);
  await expect(node).toHaveCSS("stroke", "rgb(128, 176, 128)");
  await page.keyboard.press("Escape");
  await expect(slides).toHaveCount(0);
});

test("F5 renders diagrams with color-mix and oklch theme colors", async ({
  page,
}) => {
  await withIpc(
    page,
    `ipc.seedMockCustomTheme('mixed', ':root[data-custom-theme] { --k-bg: #102010; --k-surface: color-mix(in srgb, var(--k-bg) 50%, #304030); --k-accent: oklch(50% 0 0); }');`,
  );
  await page.getByTestId("theme-menu-button").click();
  await page.locator('[data-theme-id="custom:mixed"]').click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "custom:mixed",
  );
  await setDoc(
    page,
    "# Cover\n\n---\n\n```mermaid\nflowchart LR\nA --> B\n```",
  );
  await page.keyboard.press("F5");
  const slides = page.getByTestId("slides");
  await expect(slides.locator("h1")).toHaveText("Cover");
  await page.keyboard.press("ArrowRight");
  const node = slides.locator(".k-diagram svg .node rect").first();
  await expect(node).toHaveCSS("fill", "rgb(32, 48, 32)");
  await expect(node).toHaveCSS("stroke", "rgb(99, 99, 99)");
});

test("open slides follow system colors without changing the current page", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  const diagram = "```mermaid\nflowchart LR\nA --> B\n```";
  await setDoc(page, `# Cover\n\n---\n\n${diagram}\n\n---\n\n${diagram}`);
  await page.keyboard.press("F5");
  const slides = page.getByTestId("slides");
  const stage = slides.locator(".k-slide-stage");
  const node = stage.locator(".k-diagram svg .node rect").first();
  await expect(slides.locator("output")).toHaveText("1 / 3");
  await page.keyboard.press("ArrowRight");
  await expect(node).toHaveCSS("fill", "rgb(237, 228, 207)");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(stage).toHaveCSS("background-color", "rgb(28, 26, 23)");
  await expect(node).toHaveCSS("fill", "rgb(37, 34, 30)");
  await expect(slides.locator("output")).toHaveText("2 / 3");
  await page.keyboard.press("ArrowRight");
  await expect(slides.locator("output")).toHaveText("3 / 3");
  await expect(node).toHaveCSS("fill", "rgb(37, 34, 30)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(node).toHaveCSS("fill", "rgb(237, 228, 207)");
  await expect(slides.locator("output")).toHaveText("3 / 3");
  await page.keyboard.press("Escape");
  await expect(slides).toHaveCount(0);
});

test("F5 never requests remote images, even in diagrams on later slides", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route(/^https?:\/\/example\.org\//, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  // Only the viewer should render this document, not the live editor.
  await page.evaluate(async () => {
    const { getActiveApp } = await import("/src/main.ts" as string);
    getActiveApp().editor.setSourceMode(true);
  });
  await setDoc(
    page,
    [
      "# Cover",
      "![Remote](https://example.org/picture.png)",
      "```mermaid\nflowchart LR\nA --> B\n```",
      "---",
      '```mermaid\nflowchart LR\nA@{ img: "https://example.org/figure.png", label: "Figure" }\n```',
    ].join("\n\n"),
  );
  await page.keyboard.press("F5");
  const slides = page.getByTestId("slides");
  await expect(slides.locator("output")).toHaveText("1 / 2");
  await expect(slides.locator("article")).toContainText("[Remote]");
  await expect(slides.locator(".k-diagram svg")).toBeVisible();
  await page.keyboard.press("End");
  await expect(slides.locator("pre")).toContainText("figure.png");
  await expect(slides.locator("img, svg image")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("slides request access to a sibling image only when its slide is shown", async ({
  page,
}) => {
  const path = "/tmp/kalamos-test/blog/_posts/note.md";
  const image = "/tmp/kalamos-test/blog/images/diagram.png";
  await page.evaluate(
    async ({ path, image }) => {
      const { getActiveApp } = await import("/src/main.ts" as string);
      const ipc = await import("/src/ipc.ts" as string);
      const app = getActiveApp();
      app.editor.setSourceMode(true);
      ipc.seedMockFile(
        path,
        "# Cover\n\n---\n\n![diagram](../images/diagram.png)\n\n![refused](../notes.txt)",
      );
      ipc.seedMockFile(image, "png");
      await app.openPath(path, "tab");
    },
    { path, image },
  );
  await page.keyboard.press("F5");
  const slides = page.getByTestId("slides");
  await expect(slides.locator("output")).toHaveText("1 / 2");
  const allowed = () => withIpc(page, "return ipc.getMockAllowedAssetFiles()");
  expect(await allowed()).toEqual([]);
  await page.keyboard.press("ArrowRight");
  await expect.poll(allowed).toEqual([image]);
  await expect(slides.locator("article")).toContainText("[refused]");
  await expect(slides.locator("img")).toHaveAttribute(
    "src",
    await withIpc<string>(page, "return ipc.localFileUrl(arg)", image),
  );
  expect(
    await withIpc(page, "return ipc.getMockAllowedAssetDirs()"),
  ).not.toContain("/tmp/kalamos-test/blog/images");
});

for (const trigger of ["F5", "menu"]) {
  test(`${trigger} leaves the Insert Table dialog in control`, async ({
    page,
  }) => {
    await setDoc(page, "Hello world");
    await withIpc(page, 'await ipc.emitMockMenuAction("para.table")');
    const rows = page.getByTestId("table-dialog-rows");
    await expect(rows).toBeFocused();
    if (trigger === "F5") await page.keyboard.press("F5");
    else await withIpc(page, 'await ipc.emitMockMenuAction("view.slides")');
    await expect(page.getByTestId("slides")).toHaveCount(0);
    await expect(rows).toBeFocused();
    await page.keyboard.press("5");
    await expect(rows).toHaveValue("5");
    await page.keyboard.press("Escape");
    expect(await getDoc(page)).toBe("Hello world");
  });
}

test("Esc restores a live table cell's text selection", async ({ page }) => {
  await setDoc(
    page,
    "Title\n\n| Key | Value |\n| --- | --- |\n| Item | abcdef |\n\nAfter",
  );
  const cell = page.locator(".k-table-cell-content").last();
  await cell.click();
  await cell.evaluate((el) => {
    const text = el.firstChild;
    if (!text) throw new Error("Missing cell text");
    window.getSelection()?.setBaseAndExtent(text, 3, text, 1);
  });
  await page.keyboard.press("F5");
  await expect(page.getByTestId("slides").locator("table")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cell).toBeFocused();
  expect(
    await page.evaluate(() => {
      const selection = window.getSelection();
      return [
        selection?.toString(),
        selection?.anchorOffset,
        selection?.focusOffset,
      ];
    }),
  ).toEqual(["bc", 3, 1]);
  await page.keyboard.type("X");
  expect(await getDoc(page)).toContain("| Item | aXdef |");
});

test("F5 preserves the selected letter when a cell drops leading space", async ({
  page,
}) => {
  const doc = "Title\n\n| H | V |\n| --- | --- |\n| a | ab |\n\nEnd";
  await setDoc(page, doc);
  const cell = page.locator(".k-table-cell-content").last();
  await cell.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowRight");
  const selected = () => page.evaluate(() => window.getSelection()?.toString());
  expect(await selected()).toBe("a");
  await page.keyboard.press("F5");
  await expect(page.getByTestId("slides").locator("table")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cell).toBeFocused();
  expect(await getDoc(page)).toBe(doc);
  expect(await selected()).toBe("a");
  await page.keyboard.insertText("X");
  expect(await getDoc(page)).toBe(doc.replace("ab", "Xb"));
});

test("F5 does not shift a selection past a stored leading line break", async ({
  page,
}) => {
  const doc = "Title\n\n| H | V |\n| --- | --- |\n| a | <br>ab |\n\nEnd";
  await setDoc(page, doc);
  const cell = page.locator(".k-table-cell-content").last();
  await cell.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowLeft");
  const selected = () => page.evaluate(() => window.getSelection()?.toString());
  expect(await selected()).toBe("b");
  await page.keyboard.press("F5");
  await expect(page.getByTestId("slides").locator("table")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cell).toBeFocused();
  expect(await selected()).toBe("b");
  expect(await getDoc(page)).toBe(doc);
});

test("code additions, deletions and highlights stay distinct on slides", async ({
  page,
}) => {
  await setDoc(
    page,
    "```js {3}\nconst a = 1; // [!code --]\nconst a = 2; // [!code ++]\nuse(a);\n```",
  );
  await page.keyboard.press("F5");
  const lines = page.getByTestId("slides").locator(".k-line");
  await expect(lines).toHaveText(["const a = 1;", "const a = 2;", "use(a);"]);
  const colors = await lines.evaluateAll((nodes) =>
    nodes.map((node) => getComputedStyle(node).backgroundColor),
  );
  expect(colors).not.toContain("rgba(0, 0, 0, 0)");
  expect(new Set(colors).size).toBe(3);
});
