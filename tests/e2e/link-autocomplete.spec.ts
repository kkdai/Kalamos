import { expect, type Page, test } from "@playwright/test";
import {
  boot,
  getDoc,
  MOD,
  newPlatformContext,
  nextFrames,
  pressKeyAsCompletionOpens,
  setDoc,
  withIpc,
} from "./helpers";

/**
 * Issue #180: Link autocomplete for relative Markdown file paths and heading anchors.
 */

const VAULT = "/tmp/kalamos-test/link-vault";

async function seedLinkVault(page: Page): Promise<void> {
  await withIpc(
    page,
    `ipc.resetMockListMarkdownPathsCallCount();
     ipc.seedMockDir(arg.root);
     ipc.seedMockFile(arg.root + '/index.md', '# 首頁 Index\\n\\n');
     ipc.seedMockFile(arg.root + '/notes/a.md', '# 筆記 A\\n\\n前言\\n\\n## 詳細設計\\n\\n設計內容');
     ipc.seedMockFile(arg.root + '/notes/my note (1).md', '# 空白檔名筆記\\n\\n內容');
     ipc.seedMockFile(arg.root + '/guides/start.md', '# 開始指南\\n\\n');
     ipc.seedMockFile(arg.root + '/guides/sibling.md', '# 同層指南\\n\\n內容');`,
    { root: VAULT },
  );
}

async function openFolderAndFile(
  page: Page,
  folder: string | null,
  filePath: string,
): Promise<void> {
  if (folder) {
    await page.evaluate(async (root) => {
      const main = await import("/src/main.ts" as string);
      await main.getActiveApp().openFolder(root);
    }, folder);
    await expect
      .poll(async () =>
        withIpc<number>(
          page,
          "return ipc.getMockListMarkdownPathsCallCount();",
        ),
      )
      .toBeGreaterThanOrEqual(1);
  }
  await page.evaluate(async (path) => {
    const main = await import("/src/main.ts" as string);
    const app = main.getActiveApp();
    await app.openDocument(path);
    app.editor.setCursor(app.editor.view.state.doc.length);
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

async function getCurrentPath(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    return main.getActiveApp().getCurrentPath();
  });
}

async function getCursorLineText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const view = main.getActiveApp().editor.view;
    return view.state.doc.lineAt(view.state.selection.main.head).text;
  });
}

/**
 * Waits until the completion popup shows `expectedText` in an option and its DOM
 * has stopped changing for longer than CodeMirror's `interactionDelay` (75 ms).
 */
async function waitForCompletionReady(
  page: Page,
  expectedText: string,
): Promise<void> {
  await page.waitForFunction(
    (text) => {
      const w = window as unknown as {
        __kLinkCompHtml?: string;
        __kLinkCompSince?: number;
      };
      const popup = document.querySelector(".cm-tooltip-autocomplete");
      const html = popup?.innerHTML ?? "";
      if (html !== w.__kLinkCompHtml) {
        w.__kLinkCompHtml = html;
        w.__kLinkCompSince = Date.now();
        return false;
      }
      const items = popup ? Array.from(popup.querySelectorAll("li")) : [];
      const hasMatch = items.some((li) => li.textContent?.includes(text));
      return hasMatch && Date.now() - (w.__kLinkCompSince ?? 0) > 150;
    },
    expectedText,
    { polling: 25, timeout: 10_000 },
  );
}

async function cmdOrCtrlClickLink(page: Page, linkText: string): Promise<void> {
  // Move cursor away from the link first so Live Preview renders `.k-link`.
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    main.getActiveApp().editor.setCursor(0);
  });
  const linkSpan = page
    .locator(".cm-content .k-link", { hasText: linkText })
    .first();
  await expect(linkSpan).toBeVisible();
  await linkSpan.click({ modifiers: [MOD] });
}

test("#180 AC: file link autocomplete inserts parent/sibling relative path and Cmd+Click opens target", async ({
  page,
}) => {
  await boot(page);
  await seedLinkVault(page);
  await openFolderAndFile(page, VAULT, `${VAULT}/guides/start.md`);

  await page.keyboard.type("[看這篇](", { delay: 10 });
  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  await expect(popup.getByTestId("link-file-option").first()).toBeVisible();

  // Sibling file in the same directory appears first on empty query.
  await expect(popup.locator("li").first()).toContainText("sibling.md");

  // Fuzzy filter to `../notes/a.md`.
  await page.keyboard.type("notes/a");
  await waitForCompletionReady(page, "a.md");
  await expect(popup.locator("li").first()).toContainText("a.md");
  await expect(popup.locator("li").first()).toContainText("../notes");

  await page.keyboard.press("Enter");
  await expect(popup).toHaveCount(0);
  expect(await getDoc(page)).toBe("# 開始指南\n\n[看這篇](../notes/a.md)");

  // Cmd/Ctrl+Click opens the linked target file.
  await cmdOrCtrlClickLink(page, "看這篇");
  await expect.poll(() => getCurrentPath(page)).toBe(`${VAULT}/notes/a.md`);
});

test("#180 AC: spaces/special chars encoded compatibly, Tab accepts, and clicking opens target", async ({
  page,
}) => {
  await boot(page);
  await seedLinkVault(page);
  await openFolderAndFile(page, VAULT, `${VAULT}/guides/start.md`);

  await page.keyboard.type("[空白檔](my");
  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  await waitForCompletionReady(page, "my note (1).md");

  // Confirm with Tab key.
  await page.keyboard.press("Tab");
  await expect(popup).toHaveCount(0);
  expect(await getDoc(page)).toBe(
    "# 開始指南\n\n[空白檔](../notes/my%20note%20%281%29.md)",
  );

  await cmdOrCtrlClickLink(page, "空白檔");
  await expect
    .poll(() => getCurrentPath(page))
    .toBe(`${VAULT}/notes/my note (1).md`);
});

for (const key of ["Enter", "Tab"] as const) {
  test(`#232 ${key} pressed the moment the link list opens still inserts the path`, async ({
    page,
  }) => {
    await boot(page);
    await seedLinkVault(page);
    await openFolderAndFile(page, VAULT, `${VAULT}/guides/start.md`);
    await pressKeyAsCompletionOpens(page, {
      insert: "[空白檔](my",
      optionSelector:
        '.cm-tooltip-autocomplete [data-testid="link-file-option"]',
      keys: [key],
    });
    await expect
      .poll(() => getDoc(page))
      .toBe("# 開始指南\n\n[空白檔](../notes/my%20note%20%281%29.md");
  });
}

test("#232 ArrowDown pressed the moment the link list opens moves the highlight", async ({
  page,
}) => {
  await boot(page);
  await seedLinkVault(page);
  await openFolderAndFile(page, VAULT, `${VAULT}/guides/start.md`);
  await pressKeyAsCompletionOpens(page, {
    insert: "[看](",
    optionSelector: '.cm-tooltip-autocomplete [data-testid="link-file-option"]',
    keys: ["ArrowDown"],
  });
  await expect(
    page.locator(".cm-tooltip-autocomplete [role=option]").nth(1),
  ).toHaveAttribute("aria-selected", "true");
});

test("#232 Enter pressed the moment the heading list opens still inserts the anchor", async ({
  page,
}) => {
  await boot(page);
  const doc = "# 第一章\n\n## 第二章 設計\n\n";
  await setDoc(page, doc, doc.length);
  await pressKeyAsCompletionOpens(page, {
    insert: "[跳](#",
    optionSelector:
      '.cm-tooltip-autocomplete [data-testid="link-heading-option"]',
    keys: ["Enter"],
  });
  await expect.poll(() => getDoc(page)).toMatch(/^\[跳\]\(#[^\s)]+$/m);
});

test("#180 AC: heading anchor autocomplete (](#), arrow/Esc navigation, and click jumps to heading", async ({
  page,
}) => {
  await boot(page);
  const doc = [
    "# 第一章：簡介",
    "",
    "段落內容",
    "",
    "## 第二章 設計",
    "",
    "設計細節",
    "",
    "## 重複標題",
    "",
    "## 重複標題",
    "",
    "",
  ].join("\n");
  await setDoc(page, doc, doc.length);

  await page.keyboard.type("[跳到](#");
  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  await expect(popup.getByTestId("link-heading-option").first()).toHaveText(
    "H1",
  );
  await waitForCompletionReady(page, "#第二章-設計");

  // Esc closes popup without inserting.
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);

  // Typing filters headings; ArrowDown selects the second match or duplicate slug.
  await page.keyboard.type("第二章");
  await waitForCompletionReady(page, "#第二章-設計");
  await page.keyboard.press("Enter");
  await expect(popup).toHaveCount(0);
  expect(await getDoc(page)).toContain("[跳到](#第二章-設計)");

  // Cmd/Ctrl+Click on the anchor jumps cursor to `## 第二章 設計`.
  await cmdOrCtrlClickLink(page, "跳到");
  await expect.poll(() => getCursorLineText(page)).toBe("## 第二章 設計");
});

test("#180 bonus: cross-file heading anchor (other.md#) opens target file and jumps to heading", async ({
  page,
}) => {
  await boot(page);
  await seedLinkVault(page);
  await openFolderAndFile(page, VAULT, `${VAULT}/index.md`);

  await page.keyboard.type("[跨檔連結](notes/a.md#詳細");
  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  await waitForCompletionReady(page, "#詳細設計");

  await page.keyboard.press("Enter");
  await expect(popup).toHaveCount(0);
  expect(await getDoc(page)).toBe(
    "# 首頁 Index\n\n[跨檔連結](notes/a.md#詳細設計)",
  );

  await cmdOrCtrlClickLink(page, "跨檔連結");
  await expect.poll(() => getCurrentPath(page)).toBe(`${VAULT}/notes/a.md`);
  await expect.poll(() => getCursorLineText(page)).toBe("## 詳細設計");
});

test("#180 AC: IME composition does not trigger completion or interrupt composing", async ({
  page,
}) => {
  await boot(page);
  await seedLinkVault(page);
  await openFolderAndFile(page, VAULT, `${VAULT}/index.md`);

  // Place cursor right after `[測試](` without typing so popup starts closed.
  const base = "# 首頁 Index\n\n[測試](";
  await setDoc(page, base, base.length);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "ㄅ",
    selectionStart: 1,
    selectionEnd: 1,
  });
  await nextFrames(page, 4);
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);

  await cdp.send("Input.insertText", { text: "筆" });
  await nextFrames(page, 4);
  expect(await getDoc(page)).toContain("[測試](筆");
});

test("#180 spec: no trigger inside code, math, front matter, or image links", async ({
  page,
}) => {
  await boot(page);
  await seedLinkVault(page);
  await openFolderAndFile(page, VAULT, `${VAULT}/index.md`);

  const cases: Array<[string, number]> = [
    ["```\n", 4],
    ["`code `", 6],
    ["$$\n", 3],
    ["---\ntitle: ", 11],
  ];
  for (const [initial, cursor] of cases) {
    await setDoc(page, initial, cursor);
    await page.keyboard.type("[a](");
    await nextFrames(page, 6);
    await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
  }

  // Image link syntax `![alt](` must not trigger Markdown file link autocomplete.
  await setDoc(page, "", 0);
  await page.keyboard.type("![圖片](");
  await nextFrames(page, 6);
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
});

test("#180 AC: Windows platform inserts forward-slash relative path and opens with Ctrl+Click", async ({
  browser,
}) => {
  const context = await newPlatformContext(browser, "windows");
  const page = await context.newPage();
  try {
    await boot(page);
    await seedLinkVault(page);
    await openFolderAndFile(page, VAULT, `${VAULT}/guides/start.md`);

    await page.keyboard.type("[跳轉](notes/a");
    const popup = page.locator(".cm-tooltip-autocomplete");
    await expect(popup).toBeVisible();
    await waitForCompletionReady(page, "a.md");

    await page.keyboard.press("Tab");
    await expect(popup).toHaveCount(0);
    const doc = await getDoc(page);
    expect(doc).toBe("# 開始指南\n\n[跳轉](../notes/a.md)");
    expect(doc).not.toContain("\\");

    await cmdOrCtrlClickLink(page, "跳轉");
    await expect.poll(() => getCurrentPath(page)).toBe(`${VAULT}/notes/a.md`);
  } finally {
    await context.close();
  }
});
