import { expect, type Page, test } from "@playwright/test";
import { boot, getDoc, getSelection, nextFrames, withIpc } from "./helpers";

async function menuAction(
  page: Page,
  action: string,
  arg: string | null = null,
): Promise<void> {
  await page.evaluate(
    async ({ action, arg }) => {
      const ipc = await import("/src/ipc.ts" as string);
      await ipc.emitMockMenuAction(action, arg);
    },
    { action, arg },
  );
  await nextFrames(page);
}

async function openMockFolder(page: Page, dir: string): Promise<void> {
  await page.evaluate(async (folder) => {
    const ipc = await import("/src/ipc.ts" as string);
    ipc.seedMockDir(folder);
    const main = await import("/src/main.ts" as string);
    await main.getActiveApp().openFolder(folder);
  }, dir);
  await nextFrames(page);
}

async function currentPath(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    return main.getActiveApp().getCurrentPath();
  });
}

test.describe("#187 New from Template", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page);
  });

  test("first use auto-creates sample template, substitutes variables, removes kalamos-filename, and places cursor after front matter", async ({
    page,
  }) => {
    await openMockFolder(page, "/tmp/kalamos-test/blog");

    await menuAction(page, "file.newFromTemplate");

    const dialog = page.getByTestId("template-picker");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("template-item")).toHaveCount(1);
    await expect(page.getByTestId("template-item-name").first()).toHaveText(
      "部落格文章",
    );

    const titleInput = page.getByTestId("template-title-input");
    await expect(titleInput).toBeFocused();
    await titleInput.fill("Hello World");

    const preview = page.getByTestId("template-preview-value");
    await expect(preview).toHaveText(/^\d{4}-\d{2}-\d{2}-hello-world\.md$/);
    const expectedFilename = (await preview.textContent())!;

    await titleInput.press("Enter");
    await expect(dialog).toHaveCount(0);

    const expectedPath = `/tmp/kalamos-test/blog/${expectedFilename}`;
    await expect.poll(() => currentPath(page)).toBe(expectedPath);

    const doc = await getDoc(page);
    expect(doc).toContain('title: "Hello World"');
    expect(doc).toMatch(/date: \d{4}-\d{2}-\d{2}/);
    expect(doc).not.toContain("kalamos-filename");
    expect(doc).toContain("# Hello World");

    // Cursor is placed on the first line after front matter (# Hello World)
    const sel = await getSelection(page);
    expect(doc.slice(sel.head)).toBe("# Hello World\n\n");

    // File is persisted in mock disk
    const diskContent = await withIpc<string | undefined>(
      page,
      "return ipc.readMockFile(arg);",
      expectedPath,
    );
    expect(diskContent).toBe(doc);
  });

  test("existing filename conflict never overwrites and suggests -2 suffix", async ({
    page,
  }) => {
    await openMockFolder(page, "/tmp/kalamos-test/blog");

    await menuAction(page, "file.newFromTemplate");
    const dialog = page.getByTestId("template-picker");
    await expect(dialog).toBeVisible();

    const titleInput = page.getByTestId("template-title-input");
    await titleInput.fill("Hello World");

    const preview = page.getByTestId("template-preview-value");
    await expect(preview).toHaveText(/^\d{4}-\d{2}-\d{2}-hello-world\.md$/);
    const baseFilename = (await preview.textContent())!;
    const existingPath = `/tmp/kalamos-test/blog/${baseFilename}`;

    // Seed an existing file before submitting
    await withIpc(
      page,
      'ipc.seedMockFile(arg, "DO NOT OVERWRITE ME");',
      existingPath,
    );

    await page.getByTestId("template-create").click();

    // Dialog stays open with conflict warning and -2 suggestion
    const conflict = page.getByTestId("template-conflict");
    await expect(conflict).toBeVisible();
    const conflictInput = page.getByTestId("template-conflict-input");
    const expectedSuggested = baseFilename.replace(/\.md$/, "-2.md");
    await expect(conflictInput).toHaveValue(expectedSuggested);

    // Original file is untouched
    const originalDisk = await withIpc<string | undefined>(
      page,
      "return ipc.readMockFile(arg);",
      existingPath,
    );
    expect(originalDisk).toBe("DO NOT OVERWRITE ME");

    // Confirm creating with suggested -2 filename
    await page.getByTestId("template-conflict-confirm").click();
    await expect(dialog).toHaveCount(0);

    const newPath = `/tmp/kalamos-test/blog/${expectedSuggested}`;
    await expect.poll(() => currentPath(page)).toBe(newPath);

    // Both files exist: original untouched, new file has rendered template
    const stillOriginal = await withIpc<string | undefined>(
      page,
      "return ipc.readMockFile(arg);",
      existingPath,
    );
    expect(stillOriginal).toBe("DO NOT OVERWRITE ME");

    const newDisk = await withIpc<string | undefined>(
      page,
      "return ipc.readMockFile(arg);",
      newPath,
    );
    expect(newDisk).toContain('title: "Hello World"');
    expect(newDisk).not.toContain("kalamos-filename");
  });

  test("template without kalamos-filename opens untitled tab; no folder open uses Save As pre-filled", async ({
    page,
  }) => {
    await withIpc(
      page,
      `
        ipc.seedMockDir("/tmp/kalamos-test/custom-tpl");
        ipc.seedMockFile(
          "/tmp/kalamos-test/custom-tpl/scratch.md",
          "---\\ntitle: \\"{{title}}\\"\\nauthor: {{unknownVar}}\\n---\\n\\nDraft: {{title}}\\n"
        );
        ipc.seedMockFile(
          "/tmp/kalamos-test/custom-tpl/dated.md",
          "---\\ntitle: \\"{{title}}\\"\\nkalamos-filename: \\"{{date}}-{{slug}}.md\\"\\n---\\n\\n# {{title}}\\n"
        );
      `,
    );
    await page.evaluate(async () => {
      const main = await import("/src/main.ts" as string);
      await main.getActiveApp().setTemplatesDir("/tmp/kalamos-test/custom-tpl");
    });

    // 1. Search and pick scratch.md (no kalamos-filename)
    await menuAction(page, "file.newFromTemplate");
    await expect(page.getByTestId("template-item")).toHaveCount(2);

    await page.getByTestId("template-search-input").fill("scr");
    await expect(page.getByTestId("template-item")).toHaveCount(1);
    await expect(page.getByTestId("template-item-name")).toHaveText("scratch");

    await page.getByTestId("template-title-input").fill("未命名草稿");
    await expect(page.getByTestId("template-preview-value")).toContainText(
      "未命名新分頁",
    );
    await page.getByTestId("template-create").click();
    await expect(page.getByTestId("template-picker")).toHaveCount(0);

    expect(await currentPath(page)).toBeNull();
    const untitledDoc = await getDoc(page);
    expect(untitledDoc).toContain('title: "未命名草稿"');
    expect(untitledDoc).toContain("author: {{unknownVar}}");
    const sel = await getSelection(page);
    expect(untitledDoc.slice(sel.head)).toBe("Draft: 未命名草稿\n");

    // 2. No folder open + dated.md -> Save As dialog pre-filled with filename
    await withIpc(
      page,
      `
        window.__savedDefault = null;
        ipc.setMockDialogHandlers({
          save: (defaultPath) => {
            window.__savedDefault = defaultPath;
            return "/tmp/kalamos-test/out/" + defaultPath;
          },
        });
      `,
    );
    await menuAction(page, "file.newFromTemplate");
    await page.getByTestId("template-search-input").fill("dated");
    await expect(page.getByTestId("template-item")).toHaveCount(1);
    await page.getByTestId("template-title-input").fill("中文文章測試");
    await page.getByTestId("template-create").click();
    await expect(page.getByTestId("template-picker")).toHaveCount(0);

    const savedDefault = await page.evaluate(
      () =>
        (window as unknown as { __savedDefault: string | null }).__savedDefault,
    );
    expect(savedDefault).toMatch(/^\d{4}-\d{2}-\d{2}-中文文章測試\.md$/);
    await expect
      .poll(() => currentPath(page))
      .toBe(`/tmp/kalamos-test/out/${savedDefault}`);
  });

  test("preferences can choose custom templates folder, open it, and reset to default", async ({
    page,
  }) => {
    await withIpc(
      page,
      `
        ipc.seedMockDir("/tmp/kalamos-test/repo/_templates");
        ipc.seedMockFile(
          "/tmp/kalamos-test/repo/_templates/release-note.md",
          "# {{title}}\\n"
        );
        ipc.setMockDialogHandlers({
          openFolder: () => "/tmp/kalamos-test/repo/_templates",
        });
      `,
    );

    await menuAction(page, "app.preferences");
    await expect(page.getByTestId("preferences")).toBeVisible();

    const dirEl = page.getByTestId("pref-templates-dir");
    await expect(dirEl).toHaveAttribute("data-empty", "true");
    await expect(page.getByTestId("pref-templates-dir-reset")).toBeDisabled();

    // Choose custom folder
    await page.getByTestId("pref-templates-dir-pick").click();
    await expect(dirEl).toHaveText("/tmp/kalamos-test/repo/_templates");
    await expect(page.getByTestId("pref-templates-dir-reset")).toBeEnabled();

    // Open templates folder button opens the custom folder
    await page.getByTestId("pref-open-templates-dir").click();
    await expect
      .poll(() =>
        withIpc<string | null>(
          page,
          "return ipc.getMockLastOpenedTemplatesDir();",
        ),
      )
      .toBe("/tmp/kalamos-test/repo/_templates");

    // Close preferences and verify template picker lists the custom folder's template
    await page.getByTestId("pref-close").click();
    await menuAction(page, "file.newFromTemplate");
    await expect(page.getByTestId("template-item-name")).toHaveText([
      "release-note",
    ]);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("template-picker")).toHaveCount(0);

    // Reset back to default
    await menuAction(page, "app.preferences");
    await page.getByTestId("pref-templates-dir-reset").click();
    await expect(dirEl).toHaveAttribute("data-empty", "true");
    await expect(page.getByTestId("pref-templates-dir-reset")).toBeDisabled();
  });
});
