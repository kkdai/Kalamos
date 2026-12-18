import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  boot,
  getDoc,
  getSelection,
  MOD,
  nextFrames,
  pressKeyAsCompletionOpens,
  setDoc,
  withIpc,
} from "./helpers";

const SHOTS_DIR = path.resolve(process.cwd(), ".herdr/local/shots-226");

async function selectTheme(
  page: import("@playwright/test").Page,
  themeId: "papyros" | "melan" | "nyx",
): Promise<void> {
  await page.evaluate(async (id) => {
    const main = await import("/src/main.ts" as string);
    await main.getActiveApp().themeMenu.selectTheme(id, false);
  }, themeId);
  await expect(page.locator("html")).toHaveAttribute("data-theme", themeId);
  await nextFrames(page, 4);
}

test("#226 /表格 opens table dialog, inserts table, and ⌘Z undoes it", async ({
  page,
}) => {
  await boot(page);
  await setDoc(page, "", 0);

  await page.keyboard.type("/表格");
  const tooltip = page.locator(".k-slash-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(
    tooltip.locator('.k-slash-option[aria-selected] [data-slash-id="table"]'),
  ).toHaveCount(1);

  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("table-insert-dialog");
  await expect(dialog).toBeVisible();
  await expect(tooltip).toHaveCount(0);

  // Confirm default 3x3 table.
  await page.getByTestId("table-dialog-ok").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => getDoc(page)).toContain("|");
  expect(await getDoc(page)).not.toContain("/表格");

  // Single ⌘Z restores `/表格` (focus the editor content first so CM receives undo).
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    main.getActiveApp().editor.view.focus();
  });
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe("/表格");
});

test("#226 /code inserts fenced code block with cursor at language position and ⌘Z undoes it", async ({
  page,
}) => {
  await boot(page);
  await setDoc(page, "", 0);

  // Slash registry chunk is lazy-loaded only on the first `/` trigger.
  const loadedBefore = await page.evaluate(async () => {
    const mod = await import("/src/editor/slash-menu.ts" as string);
    return mod.isSlashMenuRegistryLoaded();
  });
  expect(loadedBefore).toBe(false);

  await page.keyboard.type("/code");
  const tooltip = page.locator(".k-slash-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(
    tooltip.locator(
      '.k-slash-option[aria-selected] [data-slash-id="codeBlock"]',
    ),
  ).toHaveCount(1);

  await page.keyboard.press("Enter");
  await expect(tooltip).toHaveCount(0);
  await expect.poll(() => getDoc(page)).toBe("```\n\n```");
  // Cursor sits right after the opening ``` so the user can type a language name.
  expect(await getSelection(page)).toEqual({ anchor: 3, head: 3 });

  // Single ⌘Z restores `/code`.
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe("/code");
});

test("#226 /數學 inserts math block and ⌘Z undoes it", async ({ page }) => {
  await boot(page);
  await setDoc(page, "", 0);

  await page.keyboard.type("/數學");
  const tooltip = page.locator(".k-slash-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(
    tooltip.locator(
      '.k-slash-option[aria-selected] [data-slash-id="mathBlock"]',
    ),
  ).toHaveCount(1);

  await page.keyboard.press("Enter");
  await expect(tooltip).toHaveCount(0);
  await expect.poll(() => getDoc(page)).toBe("$$\n\n$$");
  expect(await getSelection(page)).toEqual({ anchor: 3, head: 3 });

  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe("/數學");
});

test("#241 /片段 inserts code snippet replacing /片段, preserves /片段 on cancel, and ⌘Z undoes it", async ({
  page,
}) => {
  await boot(page);
  const dir = "/tmp/kalamos-test/slash-snippet";
  await withIpc(
    page,
    `ipc.seedMockDir(arg.d + '/src');
     ipc.seedMockFile(arg.d + '/notes.md', '');
     ipc.seedMockFile(arg.d + '/src/demo.go', 'package main\\n\\nfunc hi() {}\\n');`,
    { d: dir },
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
    { d: dir },
  );
  await nextFrames(page, 4);

  // Type /片段 and verify codeSnippet is selected.
  await page.keyboard.type("/片段");
  const tooltip = page.locator(".k-slash-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(
    tooltip.locator(
      '.k-slash-option[aria-selected] [data-slash-id="codeSnippet"]',
    ),
  ).toHaveCount(1);

  // Cancel preserves `/片段`.
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("snippet-dialog");
  await expect(dialog).toBeVisible();
  await expect(tooltip).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await getDoc(page)).toBe("/片段");

  // Confirm replaces `/片段` with the snippet block without leaving `/片段` behind.
  await setDoc(page, "", 0);
  await page.keyboard.type("/片段");
  await expect(tooltip).toBeVisible();
  await expect(
    tooltip.locator(
      '.k-slash-option[aria-selected] [data-slash-id="codeSnippet"]',
    ),
  ).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();

  const fileItem = page.getByTestId("snippet-file-item").first();
  await expect(fileItem).toHaveAttribute("data-path", `${dir}/src/demo.go`);
  await fileItem.click();
  await expect(page.getByTestId("snippet-step-range")).toBeVisible();
  await page.getByTestId("snippet-range").fill("1-3");
  await page.getByTestId("snippet-insert").click();
  await expect(dialog).toHaveCount(0);

  await expect.poll(() => getDoc(page)).toContain('file="src/demo.go"');
  expect(await getDoc(page)).not.toContain("/片段");

  // Single ⌘Z restores `/片段`.
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    main.getActiveApp().editor.view.focus();
  });
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => getDoc(page)).toBe("/片段");
});

test("#226 Enter pressed the moment the menu opens still applies the selected item", async ({
  page,
}) => {
  await boot(page);
  await setDoc(page, "", 0);

  await pressKeyAsCompletionOpens(page, {
    insert: "/code",
    optionSelector: ".k-slash-tooltip .k-slash-option",
    keys: ["Enter"],
  });

  await expect.poll(() => getDoc(page)).toBe("```\n\n```");
  expect(await getSelection(page)).toEqual({ anchor: 3, head: 3 });
});

test("#226 mid-line / does not trigger, Esc and space close while preserving text", async ({
  page,
}) => {
  await boot(page);
  await setDoc(page, "", 0);

  // Mid-line `/` never opens the slash menu.
  await page.keyboard.type("a/b https://example.com");
  await nextFrames(page, 4);
  await expect(page.locator(".k-slash-tooltip")).toHaveCount(0);

  // New line + `/` opens menu; Esc closes and keeps `/`.
  await page.keyboard.press("Enter");
  await page.keyboard.type("/tab");
  const tooltip = page.locator(".k-slash-tooltip");
  await expect(tooltip).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  expect(await getDoc(page)).toBe("a/b https://example.com\n/tab");

  // Typing space closes menu and preserves `/ `.
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(tooltip).toBeVisible();
  await page.keyboard.type(" ");
  await expect(tooltip).toHaveCount(0);
  expect(await getDoc(page)).toBe("a/b https://example.com\n/tab\n/ ");
});

test("#226 ArrowDown / ArrowUp pressed the moment the menu opens still move the selection", async ({
  page,
}) => {
  await boot(page);
  await setDoc(page, "", 0);

  // Same 75 ms window as Enter above: CodeMirror ignores ↑↓ right after the
  // tooltip opens, so on a slow machine "/" then ↓ left the first item selected.
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const { view } = main.getActiveApp().editor;
    view.dispatch({
      changes: { from: 0, insert: "/" },
      selection: { anchor: 1 },
      userEvent: "input.type",
    });
    await new Promise<void>((resolve, reject) => {
      const deadline = performance.now() + 4000;
      const tick = () => {
        if (document.querySelector(".k-slash-tooltip .k-slash-option")) {
          for (const key of ["ArrowDown", "ArrowDown", "ArrowUp"]) {
            view.contentDOM.dispatchEvent(
              new KeyboardEvent("keydown", {
                key,
                code: key,
                bubbles: true,
                cancelable: true,
              }),
            );
          }
          resolve();
        } else if (performance.now() > deadline) {
          reject(new Error("slash tooltip never opened"));
        } else {
          requestAnimationFrame(tick);
        }
      };
      tick();
    });
  });

  await expect(
    page.locator(
      '.k-slash-tooltip .k-slash-option[aria-selected] [data-slash-id="heading2"]',
    ),
  ).toHaveCount(1);
});

test("#226 keyboard navigation ↑↓ selects items and preference disables the menu", async ({
  page,
}) => {
  await boot(page);
  await setDoc(page, "", 0);

  await page.keyboard.type("/");
  const tooltip = page.locator(".k-slash-tooltip");
  await expect(tooltip).toBeVisible();
  // First item is heading1; press ArrowDown once to select heading2.
  await expect(
    tooltip.locator(
      '.k-slash-option[aria-selected] [data-slash-id="heading1"]',
    ),
  ).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(
    tooltip.locator(
      '.k-slash-option[aria-selected] [data-slash-id="heading2"]',
    ),
  ).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect.poll(() => getDoc(page)).toBe("## ");

  // Disable in Preferences > Editor and confirm `/` no longer triggers.
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    await main.getActiveApp().preferences.open("editor");
  });
  const toggle = page.getByTestId("pref-slash-menu");
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  await page.keyboard.press("Escape");

  await setDoc(page, "", 0);
  await page.keyboard.type("/");
  await nextFrames(page, 4);
  await expect(tooltip).toHaveCount(0);
});

test("#226 captures three-theme screenshots of the `/` insert menu", async ({
  page,
}) => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await boot(page);

  for (const theme of ["papyros", "melan", "nyx"] as const) {
    await selectTheme(page, theme);
    await setDoc(
      page,
      "# Kalamos 插入選單\n\n在空白行輸入 `/` 快速插入各種 Markdown 結構。\n\n",
      undefined,
    );
    const end = (await getDoc(page)).length;
    await page.evaluate(async (pos) => {
      const main = await import("/src/main.ts" as string);
      const app = main.getActiveApp();
      app.editor.setCursor(pos);
      app.editor.view.focus();
    }, end);
    await nextFrames(page, 2);

    await page.keyboard.type("/");
    const tooltip = page.locator(".k-slash-tooltip");
    await expect(tooltip).toBeVisible();
    await nextFrames(page, 4);

    await page.screenshot({
      path: path.join(SHOTS_DIR, `slash-menu-${theme}.png`),
    });

    await page.keyboard.press("Escape");
    await expect(tooltip).toHaveCount(0);
  }
});
