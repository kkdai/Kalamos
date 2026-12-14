import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { boot, getDoc, MOD, nextFrames, setDoc } from "./helpers";

/** #217: table column sorting via toolbar & context menu, single-step undo, 3-theme UI. */

test.beforeEach(async ({ page }) => {
  await boot(page);
});

async function focusedCell(
  page: Page,
): Promise<{ row: number; col: number } | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (
      !el?.classList.contains("k-table-cell-content") ||
      !el.isContentEditable
    )
      return null;
    const td = el.closest<HTMLElement>("[data-row][data-col]");
    return td
      ? { row: Number(td.dataset.row), col: Number(td.dataset.col) }
      : null;
  });
}

function bodyLines(doc: string): string[] {
  return doc
    .split("\n")
    .filter((l) => l.trim().startsWith("|"))
    .slice(2);
}

test("#217: toolbar sortAsc / sortDesc sorts numbers, dates, Chinese, keeps empties last, preserves raw lines, and undoes in one step", async ({
  page,
}) => {
  const rows = [
    "| 第10章 | **1,000** | 2024/10/2 | a \\| b<br>註1 |",
    "| 第2章 | -20 | 2024-01-05 09:30 | *斜體*<br>註2 |",
    "| 第1章 |  | 2024.01.05 | [連結](https://example.test) |",
    "| 第3章 | `50` |  | plain |",
  ];
  const src = [
    "# 表格排序測試",
    "",
    "| 章節 | 數值 | 日期 | 備註 |",
    "| :--- | ---: | :---: | :--- |",
    ...rows,
    "",
    "結尾段落",
  ].join("\n");

  await setDoc(page, src, src.length);

  const widget = page.getByTestId("table-widget");
  const toolbar = page.getByTestId("table-toolbar");

  // Click column 1 ("數值") header and sort ascending.
  await widget
    .locator('th[data-row="0"][data-col="1"] .k-table-cell-content')
    .click();
  await expect(toolbar).toBeVisible();
  await expect.poll(() => focusedCell(page)).toEqual({ row: 0, col: 1 });

  await toolbar.locator('[data-action="sortAsc"]').click();
  await expect
    .poll(async () => bodyLines(await getDoc(page)))
    .toEqual([
      rows[1], // -20
      rows[3], // `50`
      rows[0], // **1,000**
      rows[2], // empty last
    ]);
  // Focus stays in the same column.
  await expect.poll(() => focusedCell(page)).toEqual({ row: 0, col: 1 });

  // Sort descending on the same column: empty cell still stays last.
  await toolbar.locator('[data-action="sortDesc"]').click();
  await expect
    .poll(async () => bodyLines(await getDoc(page)))
    .toEqual([
      rows[0], // **1,000**
      rows[3], // `50`
      rows[1], // -20
      rows[2], // empty last
    ]);

  // One Cmd/Ctrl+Z undoes sortDesc back to sortAsc; another undoes sortAsc back to original.
  await page.keyboard.press(`${MOD}+KeyZ`);
  await expect
    .poll(async () => bodyLines(await getDoc(page)))
    .toEqual([rows[1], rows[3], rows[0], rows[2]]);
  await page.keyboard.press(`${MOD}+KeyZ`);
  await expect.poll(() => getDoc(page)).toBe(src);

  // Click column 0 ("章節") and sort ascending: 第1章, 第2章, 第3章, 第10章.
  await widget
    .locator('th[data-row="0"][data-col="0"] .k-table-cell-content')
    .click();
  await expect.poll(() => focusedCell(page)).toEqual({ row: 0, col: 0 });
  await toolbar.locator('[data-action="sortAsc"]').click();
  await expect
    .poll(async () => bodyLines(await getDoc(page)))
    .toEqual([
      rows[2], // 第1章
      rows[1], // 第2章
      rows[3], // 第3章
      rows[0], // 第10章
    ]);

  // Click column 2 ("日期") and sort ascending via right-click context menu.
  await widget.locator('td[data-row="1"][data-col="2"]').click({
    button: "right",
  });
  const menu = page.getByTestId("table-context-menu");
  await expect(menu).toBeVisible();
  await menu.locator('[data-action="sortAsc"]').click();
  await expect(menu).toHaveCount(0);
  await expect
    .poll(async () => bodyLines(await getDoc(page)))
    .toEqual([
      rows[2], // 2024.01.05
      rows[1], // 2024-01-05 09:30
      rows[0], // 2024/10/2
      rows[3], // empty last
    ]);
});

test("#217: sort buttons and menu items are disabled for header-only tables", async ({
  page,
}) => {
  const src = "| 名稱 | 數值 |\n| --- | --- |\n\nend";
  await setDoc(page, src, src.length);

  const widget = page.getByTestId("table-widget");
  await widget
    .locator('th[data-row="0"][data-col="0"] .k-table-cell-content')
    .click();

  const toolbar = page.getByTestId("table-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(toolbar.locator('[data-action="sortAsc"]')).toBeDisabled();
  await expect(toolbar.locator('[data-action="sortDesc"]')).toBeDisabled();

  await widget.locator('th[data-row="0"][data-col="0"]').click({
    button: "right",
  });
  const menu = page.getByTestId("table-context-menu");
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-action="sortAsc"]')).toBeDisabled();
  await expect(menu.locator('[data-action="sortDesc"]')).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("#217: toolbar and sorted table render cleanly across all three themes (Papyros, Melan, Nyx)", async ({
  page,
}) => {
  const shotsDir = ".herdr/local/shots-217";
  mkdirSync(shotsDir, { recursive: true });

  const src = [
    "# 銷售報表",
    "",
    "| 章節 | 金額 | 更新日期 | 備註 |",
    "| :--- | ---: | :---: | :--- |",
    "| 第10章 | **12,400** | 2024/10/02 | 旗艦 \\| 專案 |",
    "| 第2章 | -350.5 | 2024-01-05 09:30 | 退貨<br>已核對 |",
    "| 第1章 | 820 | 2024.01.05 | [詳情](https://example.test) |",
    "| 第3章 |  | 2024-06-18 | 待補 |",
  ].join("\n");

  await setDoc(page, src, src.length);
  const widget = page.getByTestId("table-widget");
  const toolbar = page.getByTestId("table-toolbar");

  await widget
    .locator('th[data-row="0"][data-col="1"] .k-table-cell-content')
    .click();
  await expect(toolbar).toBeVisible();
  await toolbar.locator('[data-action="sortAsc"]').click();
  await expect.poll(async () => bodyLines(await getDoc(page)).length).toBe(4);

  for (const theme of ["papyros", "melan", "nyx"] as const) {
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-theme", t);
    }, theme);
    await nextFrames(page, 4);
    await expect(toolbar).toBeVisible();
    await expect(toolbar.locator('[data-action="sortAsc"]')).toBeEnabled();
    await expect(toolbar.locator('[data-action="sortDesc"]')).toBeEnabled();
    await page.screenshot({ path: `${shotsDir}/table-sort-${theme}.png` });
  }
});
