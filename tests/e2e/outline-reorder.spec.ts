import { expect, type Page, test } from "@playwright/test";
import { boot, getDoc, getSelection, MOD, setDoc } from "./helpers";

/** #181: Outline drag-and-drop & keyboard section reordering. */

async function openOutlineSidebar(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const app = main.getActiveApp();
    await app.sidebar.setVisible(true, false);
    await app.sidebar.setTab("outline", false);
    app.sidebar.outline.refreshNow();
  });
  await expect(page.getByTestId("sidebar")).toHaveAttribute(
    "data-visible",
    "true",
  );
  await expect(page.getByTestId("sidebar-tab-outline")).toHaveAttribute(
    "aria-selected",
    "true",
  );
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#181 AC: dragging Chapter 3 before Chapter 1 moves entire section with children, sets cursor, and Cmd+Z restores in one step", async ({
  page,
}) => {
  const original = [
    "# 第一章：概論",
    "",
    "第一章的介紹段落。",
    "",
    "## 1.1 背景",
    "",
    "背景說明文字。",
    "",
    "# 第二章：架構",
    "",
    "架構內文。",
    "",
    "# 第三章：實作細節",
    "",
    "## 3.1 演算法",
    "",
    "### 3.1.1 邊界處理",
    "",
    "最後一行刻意沒有結尾換行",
  ].join("\n");

  await setDoc(page, original, 0);
  await openOutlineSidebar(page);

  const items = page.getByTestId("outline-item");
  await expect(items).toHaveText([
    "第一章：概論",
    "1.1 背景",
    "第二章：架構",
    "第三章：實作細節",
    "3.1 演算法",
    "3.1.1 邊界處理",
  ]);

  // Drag Chapter 3 onto the top half of Chapter 1 -> insert before Chapter 1.
  await items.nth(3).dragTo(items.nth(0), { targetPosition: { x: 40, y: 3 } });

  const expectedReordered = [
    "# 第三章：實作細節",
    "",
    "## 3.1 演算法",
    "",
    "### 3.1.1 邊界處理",
    "",
    "最後一行刻意沒有結尾換行",
    "",
    "# 第一章：概論",
    "",
    "第一章的介紹段落。",
    "",
    "## 1.1 背景",
    "",
    "背景說明文字。",
    "",
    "# 第二章：架構",
    "",
    "架構內文。",
  ].join("\n");

  await expect.poll(() => getDoc(page)).toBe(expectedReordered);
  await expect(items).toHaveText([
    "第三章：實作細節",
    "3.1 演算法",
    "3.1.1 邊界處理",
    "第一章：概論",
    "1.1 背景",
    "第二章：架構",
  ]);

  // Cursor lands on the moved heading and active highlight follows.
  await expect.poll(async () => (await getSelection(page)).head).toBe(0);
  await expect(items.nth(0)).toHaveAttribute("data-active", "true");

  // Single Cmd+Z / Ctrl+Z restores the exact original document.
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe(original);
  await expect(items).toHaveText([
    "第一章：概論",
    "1.1 背景",
    "第二章：架構",
    "第三章：實作細節",
    "3.1 演算法",
    "3.1.1 邊界處理",
  ]);
});

test("#181 AC: shows insertion line on valid targets and blocks dragging a section into its own child", async ({
  page,
}) => {
  const original = [
    "# 第一章",
    "",
    "## 1.1 子章節",
    "",
    "### 1.1.1 孫章節",
    "",
    "# 第二章",
    "",
    "第二章內文",
  ].join("\n");

  await setDoc(page, original, 0);
  await openOutlineSidebar(page);

  const items = page.getByTestId("outline-item");
  await expect(items).toHaveCount(4);

  // Verify mid-drag visual feedback: invalid over own child, valid after Chapter 2.
  const feedback = await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>(".k-outline-list")!;
    const allItems = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    const indicator = document.querySelector<HTMLElement>(
      '[data-testid="outline-drop-indicator"]',
    )!;
    const childRect = allItems[1].getBoundingClientRect();
    const ch2Rect = allItems[3].getBoundingClientRect();

    const makeDrag = (type: string, clientY: number) =>
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        clientY,
        dataTransfer: new DataTransfer(),
      });

    allItems[0].dispatchEvent(makeDrag("dragstart", 10));
    const draggedChildMarked =
      allItems[1].dataset.draggingDescendant === "true" &&
      allItems[2].dataset.draggingDescendant === "true";

    // Over own descendant -> invalid, no indicator
    const overChild = makeDrag("dragover", childRect.top + 3);
    list.dispatchEvent(overChild);
    const invalidState = {
      defaultPrevented: overChild.defaultPrevented,
      indicatorVisible: indicator.dataset.visible,
      dropInvalid: list.dataset.dropInvalid,
    };

    // Over bottom half of Chapter 2 -> valid, indicator visible at gap 4
    const overValid = makeDrag("dragover", ch2Rect.bottom - 2);
    list.dispatchEvent(overValid);
    const validState = {
      defaultPrevented: overValid.defaultPrevented,
      indicatorVisible: indicator.dataset.visible,
      dropGap: indicator.dataset.dropGap,
      dropInvalid: list.dataset.dropInvalid,
    };

    allItems[0].dispatchEvent(makeDrag("dragend", 0));
    return { draggedChildMarked, invalidState, validState };
  });

  expect(feedback.draggedChildMarked).toBe(true);
  expect(feedback.invalidState).toEqual({
    defaultPrevented: false,
    indicatorVisible: "false",
    dropInvalid: "true",
  });
  expect(feedback.validState).toEqual({
    defaultPrevented: true,
    indicatorVisible: "true",
    dropGap: "4",
    dropInvalid: "false",
  });

  // Real dragTo onto own child must leave the document unchanged.
  await items.nth(0).dragTo(items.nth(1), { targetPosition: { x: 40, y: 3 } });
  expect(await getDoc(page)).toBe(original);
});

test("#181 edge cases: front matter, Setext headings, and # inside code blocks", async ({
  page,
}) => {
  const original = [
    "---",
    "title: 測試文件",
    "author: Kalamos",
    "---",
    "",
    "Setext 第一章",
    "=============",
    "",
    "```bash",
    "# 程式碼區塊內的假標題",
    "```",
    "",
    "Setext 第二章",
    "-------------",
    "",
    "第二章內容",
  ].join("\n");

  await setDoc(page, original, 0);
  await openOutlineSidebar(page);

  const items = page.getByTestId("outline-item");
  await expect(items).toHaveText(["Setext 第一章", "Setext 第二章"]);

  // Drag Setext 第二章 before Setext 第一章: front matter must remain at top.
  await items.nth(1).dragTo(items.nth(0), { targetPosition: { x: 40, y: 3 } });

  const expected = [
    "---",
    "title: 測試文件",
    "author: Kalamos",
    "---",
    "",
    "Setext 第二章",
    "-------------",
    "",
    "第二章內容",
    "",
    "Setext 第一章",
    "=============",
    "",
    "```bash",
    "# 程式碼區塊內的假標題",
    "```",
  ].join("\n");

  await expect.poll(() => getDoc(page)).toBe(expected);
  await expect(items).toHaveText(["Setext 第二章", "Setext 第一章"]);

  // Single undo restores original.
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe(original);
});

test("#181 accessibility & source mode: Alt+ArrowUp / Alt+ArrowDown reorder in live preview and source mode", async ({
  page,
}) => {
  const original = [
    "# 一、前言",
    "",
    "前言內容",
    "",
    "# 二、設計",
    "",
    "## 2.1 細節",
    "",
    "細節內容",
    "",
    "# 三、結論",
    "",
    "結論內容",
  ].join("\n");

  await setDoc(page, original, 0);
  await openOutlineSidebar(page);

  const items = page.getByTestId("outline-item");
  await expect(items).toHaveText([
    "一、前言",
    "二、設計",
    "2.1 細節",
    "三、結論",
  ]);

  // Focus 三、結論 and press Alt+ArrowUp -> swaps with 二、設計 (and its 2.1 child).
  await items.nth(3).focus();
  await page.keyboard.press("Alt+ArrowUp");

  await expect(items).toHaveText([
    "一、前言",
    "三、結論",
    "二、設計",
    "2.1 細節",
  ]);
  await expect(items.nth(1)).toBeFocused();

  // Switch to Source Mode (Cmd+/ or Ctrl+/) and press Alt+ArrowUp again.
  await page.keyboard.press(`${MOD}+/`);
  await expect
    .poll(() => page.evaluate(() => window.__kalamos!.isSourceMode()))
    .toBe(true);

  await items.nth(1).focus();
  await page.keyboard.press("Alt+ArrowUp");

  await expect(items).toHaveText([
    "三、結論",
    "一、前言",
    "二、設計",
    "2.1 細節",
  ]);
  await expect(items.nth(0)).toBeFocused();
  await expect
    .poll(() => getDoc(page))
    .toBe(
      [
        "# 三、結論",
        "",
        "結論內容",
        "",
        "# 一、前言",
        "",
        "前言內容",
        "",
        "# 二、設計",
        "",
        "## 2.1 細節",
        "",
        "細節內容",
      ].join("\n"),
    );

  // Press Alt+ArrowDown in Source Mode to move back down one slot.
  await page.keyboard.press("Alt+ArrowDown");
  await expect(items).toHaveText([
    "一、前言",
    "三、結論",
    "二、設計",
    "2.1 細節",
  ]);
  await expect(items.nth(1)).toBeFocused();

  // Undo directly while focus is still on the outline item.
  await page.keyboard.press(`${MOD}+z`);
  await expect(items).toHaveText([
    "三、結論",
    "一、前言",
    "二、設計",
    "2.1 細節",
  ]);
  await page.keyboard.press(`${MOD}+z`);
  await expect(items).toHaveText([
    "一、前言",
    "三、結論",
    "二、設計",
    "2.1 細節",
  ]);
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe(original);
});

test("#181 scrolls the moved heading into view in a long document", async ({
  page,
}) => {
  const filler = Array.from(
    { length: 40 },
    (_, i) => `這是一段用來拉長文件高度的第 ${i + 1} 段內文。`,
  ).join("\n\n");
  const doc = `# 第一章\n\n${filler}\n\n# 第二章\n\n第二章內文`;

  await setDoc(page, doc, doc.length);
  await openOutlineSidebar(page);

  const items = page.getByTestId("outline-item");
  await expect(items).toHaveText(["第一章", "第二章"]);

  // Scroll to bottom first so Chapter 1 is well above the viewport.
  await page.locator(".cm-scroller").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((el) => el.scrollTop))
    .toBeGreaterThan(200);

  // Drag 第二章 before 第一章 -> editor scrolls back up so moved 第二章 is visible.
  await items.nth(1).dragTo(items.nth(0), { targetPosition: { x: 40, y: 3 } });

  await expect(items).toHaveText(["第二章", "第一章"]);
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((el) => el.scrollTop))
    .toBeLessThan(120);
});
