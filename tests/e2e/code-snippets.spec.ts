import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { boot, getDoc, MOD, nextFrames, setCursor, withIpc } from "./helpers";

/**
 * #225: quote lines of a local source file as a code snippet and keep the copy
 * honest. Everything goes through the menu command, the dialog, the toolbar
 * and the real window focus event; the document is never rewritten on its own.
 */

const DIR = "/tmp/kalamos-test/snippets";
const SHOTS = ".herdr/local/shots-225";
const THEMES = ["papyros", "melan", "nyx"] as const;

function goSource(version: number): string {
  const lines = ["package main", "", 'import "fmt"', ""];
  for (let i = 1; i <= 16; i++) lines.push(`// v${version} line ${i}`);
  return `${lines.join("\n")}\n`;
}

const NOTE = "# Notes\n\nIntro.\n\nend\n";

async function seedAll(page: Page): Promise<void> {
  await withIpc(
    page,
    `ipc.seedMockDir(arg.d + '/src');
     ipc.seedMockFile(arg.d + '/notes.md', arg.note);
     ipc.seedMockFile(arg.d + '/src/main.go', arg.go);
     ipc.seedMockFile(arg.d + '/src/blob.dat', 'ab\\u0000cd');
     ipc.seedMockFile(arg.d + '/src/huge.txt', 'x'.repeat(1024 * 1024 + 10));`,
    { d: DIR, note: NOTE, go: goSource(1) },
  );
  await page.evaluate(
    async ({ d }) => {
      const main = await import("/src/main.ts" as string);
      const app = main.getActiveApp();
      await app.openFolder(d);
      await app.openDocument(`${d}/notes.md`);
      app.editor.setCursor(0);
      app.editor.view.focus();
    },
    { d: DIR },
  );
  await nextFrames(page, 4);
}

async function menu(page: Page, id: string): Promise<void> {
  await withIpc(page, `await ipc.emitMockMenuAction(arg.id, null);`, { id });
}

async function setSource(page: Page, content: string): Promise<void> {
  await withIpc(page, `ipc.seedMockFile(arg.p, arg.c);`, {
    p: `${DIR}/src/main.go`,
    c: content,
  });
}

/** What the user does when coming back to the window. */
async function focusWindow(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await nextFrames(page, 4);
}

async function readCount(page: Page): Promise<number> {
  return withIpc<number>(page, "return ipc.getMockReadSourceFileCallCount();");
}

async function pickMainGo(page: Page): Promise<void> {
  await menu(page, "para.codeSnippet");
  await expect(page.getByTestId("snippet-dialog")).toBeVisible();
  await expect(page.getByTestId("snippet-search")).toBeFocused();
  await page.getByTestId("snippet-search").fill("main");
  const item = page.getByTestId("snippet-file-item").first();
  await expect(item).toHaveAttribute("data-path", `${DIR}/src/main.go`);
  await item.click();
  await expect(page.getByTestId("snippet-step-range")).toBeVisible();
}

test("#225: insert, source changes, hint, update, undo, reselect, missing and out-of-range", async ({
  page,
}) => {
  mkdirSync(SHOTS, { recursive: true });
  await boot(page);
  await seedAll(page);

  // --- Insert: Quick Open style search, then drag the lines out. ---
  await pickMainGo(page);
  await expect(page.getByTestId("snippet-file")).toContainText("main.go");
  await expect(page.getByTestId("snippet-line").first()).toBeVisible();
  const line3 = page.locator('[data-testid="snippet-line"][data-line="3"]');
  const line6 = page.locator('[data-testid="snippet-line"][data-line="6"]');
  const b3 = (await line3.boundingBox())!;
  const b6 = (await line6.boundingBox())!;
  await page.mouse.move(b3.x + 80, b3.y + b3.height / 2);
  await page.mouse.down();
  await page.mouse.move(b6.x + 80, b6.y + b6.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("snippet-range")).toHaveValue("3-6");
  await expect(page.getByTestId("snippet-summary")).toContainText("4");

  // Typing a range works too (and nothing is inserted yet).
  await page.getByTestId("snippet-range").fill("2-4");
  await expect(page.locator(".k-snippet-line.is-selected")).toHaveCount(3);
  expect(await getDoc(page)).toBe(NOTE);
  await page.getByTestId("snippet-range").fill("40-62");
  await expect(page.getByTestId("snippet-message")).toContainText("20");
  await expect(page.getByTestId("snippet-insert")).toBeDisabled();
  await page.getByTestId("snippet-range").fill("3-6");
  for (const theme of THEMES) {
    await page.evaluate(
      (th) => document.documentElement.setAttribute("data-theme", th),
      theme,
    );
    await page
      .getByTestId("snippet-dialog")
      .screenshot({ path: `${SHOTS}/dialog-${theme}.png` });
  }
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-theme", "papyros"),
  );
  await page.getByTestId("snippet-insert").click();
  await expect(page.getByTestId("snippet-dialog")).toBeHidden();

  const body = goSource(1).split("\n").slice(2, 6).join("\n");
  const inserted = `\`\`\`go file="src/main.go" lines="3-6"\n${body}\n\`\`\``;
  await expect.poll(() => getDoc(page)).toContain(inserted);
  const afterInsert = await getDoc(page);

  // One undo takes the whole snippet back.
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe(NOTE);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(() => getDoc(page)).toBe(afterInsert);

  // --- In sync: nothing is shown. Typing reads no file. ---
  await setCursor(page, 0);
  await focusWindow(page);
  await expect(page.getByTestId("snippet-hint")).toHaveCount(0);
  const reads = await readCount(page);
  await page.keyboard.type("abc");
  await nextFrames(page, 4);
  expect(await readCount(page)).toBe(reads);
  await page.keyboard.press(`${MOD}+z`);
  const synced = await getDoc(page);

  // --- The source changes: a hint, never an edit. ---
  await setSource(page, goSource(2));
  await focusWindow(page);
  const hint = page.getByTestId("snippet-hint");
  await expect(hint).toHaveText("原始檔已變更");
  await expect(hint).toHaveAttribute("data-snippet-status", "changed");
  expect(await getDoc(page)).toBe(synced);
  for (const theme of THEMES) {
    await page.evaluate(
      (th) => document.documentElement.setAttribute("data-theme", th),
      theme,
    );
    await page
      .getByTestId("editor")
      .screenshot({ path: `${SHOTS}/hint-${theme}.png` });
  }
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-theme", "papyros"),
  );

  // --- 從原始檔更新: one undoable edit. ---
  await setCursor(page, synced.indexOf("// v1 line 1") + 2);
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(page.getByTestId("snippet-toolbar-hint")).toHaveText(
    "原始檔已變更",
  );
  for (const theme of THEMES) {
    await page.evaluate(
      (th) => document.documentElement.setAttribute("data-theme", th),
      theme,
    );
    await page
      .getByTestId("editor")
      .screenshot({ path: `${SHOTS}/toolbar-${theme}.png` });
  }
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-theme", "papyros"),
  );
  await toolbar.locator('[data-action="snippetUpdate"]').click();
  const body2 = goSource(2).split("\n").slice(2, 6).join("\n");
  await expect
    .poll(() => getDoc(page))
    .toContain(`lines="3-6"\n${body2}\n\`\`\``);
  await expect(hint).toHaveCount(0);
  await expect(toolbar.locator('[data-action="snippetUpdate"]')).toBeHidden();
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe(synced);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(() => getDoc(page)).toContain(body2);

  // --- 重新選取範圍: the dialog opens on the same file with the range. ---
  const before = await getDoc(page);
  await toolbar.locator('[data-action="snippetReselect"]').click();
  await expect(page.getByTestId("snippet-step-range")).toBeVisible();
  await expect(page.getByTestId("snippet-range")).toHaveValue("3-6");
  await page.getByTestId("snippet-range").fill("5-8");
  await page.getByTestId("snippet-range").press("Enter");
  await expect(page.getByTestId("snippet-dialog")).toBeHidden();
  const body3 = goSource(2).split("\n").slice(4, 8).join("\n");
  await expect
    .poll(() => getDoc(page))
    .toContain(`lines="5-8"\n${body3}\n\`\`\``);
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe(before);

  // --- Out of range: the file got shorter. Missing: the file is gone. ---
  await setSource(page, "short\nfile\n");
  await focusWindow(page);
  await setCursor(page, 0);
  await expect(hint).toHaveText("原始檔行數已不足");
  await withIpc(page, `ipc.deleteMockFile(arg.p);`, {
    p: `${DIR}/src/main.go`,
  });
  await focusWindow(page);
  await expect(hint).toHaveText("找不到原始檔");
  expect(await getDoc(page)).toBe(before);
});

test("#225: large and binary files are refused, a dropped file opens the dialog", async ({
  page,
}) => {
  await boot(page);
  await seedAll(page);

  await menu(page, "para.codeSnippet");
  await page.getByTestId("snippet-search").fill("huge");
  await page.getByTestId("snippet-file-item").first().click();
  await expect(page.getByTestId("snippet-message")).toContainText("1 MB");
  await expect(page.getByTestId("snippet-insert")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("snippet-dialog")).toBeHidden();

  await menu(page, "para.codeSnippet");
  await page.getByTestId("snippet-search").fill("blob");
  await page.getByTestId("snippet-file-item").first().click();
  await expect(page.getByTestId("snippet-message")).toContainText("文字檔");
  await expect(page.getByTestId("snippet-insert")).toBeDisabled();
  await page.keyboard.press("Escape");

  // A source file dropped on the window goes straight to the line step.
  await withIpc(
    page,
    `await ipc.triggerMockFileDrop({ paths: [arg.p], position: { x: 10, y: 10 } });`,
    { p: `${DIR}/src/main.go` },
  );
  await expect(page.getByTestId("snippet-step-range")).toBeVisible();
  await expect(page.getByTestId("snippet-file")).toContainText("main.go");
  await page.getByTestId("snippet-range").fill("1");
  await page.getByTestId("snippet-insert").click();
  await expect
    .poll(() => getDoc(page))
    .toContain('```go file="src/main.go" lines="1"\npackage main\n```');
  expect(await getDoc(page)).toContain("Intro.");
});
