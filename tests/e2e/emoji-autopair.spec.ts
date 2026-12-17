import { expect, type Page, test } from "@playwright/test";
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
import { quietPeriod } from "./time";

/** Issues #17 (ED-08 emoji autocomplete) and #18 (ED-09 auto-pairing). */

test.beforeEach(async ({ page }) => {
  await boot(page);
});

/**
 * Waits until the completion popup shows `label` first and its options have
 * stopped changing for longer than CodeMirror's `interactionDelay` (75 ms):
 * Enter pressed sooner after the results (re)open is ignored by
 * acceptCompletion and types a newline instead. On a cold start the gemoji
 * chunk loads late, so results can arrive just before Enter. Condition-based
 * polling, no fixed sleep.
 */
async function waitForCompletionReady(
  page: Page,
  label: string,
): Promise<void> {
  await page.waitForFunction(
    (label) => {
      const w = window as unknown as {
        __kCompHtml?: string;
        __kCompSince?: number;
      };
      const popup = document.querySelector(".cm-tooltip-autocomplete");
      const html = popup?.innerHTML ?? "";
      if (html !== w.__kCompHtml) {
        w.__kCompHtml = html;
        w.__kCompSince = Date.now();
        return false;
      }
      const first = popup?.querySelector("li");
      return (
        Boolean(first?.textContent?.includes(label)) &&
        Date.now() - (w.__kCompSince ?? 0) > 150
      );
    },
    label,
    { polling: 25, timeout: 10_000 },
  );
}

test("#17 AC: typing :smile shows the candidate list; Enter inserts 😄", async ({
  page,
}) => {
  await setDoc(page, "今天 ", "今天 ".length);
  await page.keyboard.type(":smile");
  const popup = page.locator(".cm-tooltip-autocomplete");
  // The first trigger lazy-loads the gemoji chunk: allow for a slow cold start.
  await expect(popup).toBeVisible({ timeout: 10_000 });
  const first = popup.locator("li").first();
  await expect(first).toContainText(":smile:", { timeout: 10_000 });
  await expect(first.getByTestId("emoji-option")).toHaveText("😄", {
    timeout: 10_000,
  });
  await waitForCompletionReady(page, ":smile:");
  await page.keyboard.press("Enter");
  await expect(popup).toHaveCount(0);
  expect(await getDoc(page)).toBe("今天 😄");
});

test("#232 Enter pressed the moment the emoji list opens still inserts the emoji", async ({
  page,
}) => {
  await setDoc(page, "今天 ", "今天 ".length);
  await pressKeyAsCompletionOpens(page, {
    insert: ":smile",
    optionSelector: '.cm-tooltip-autocomplete [data-testid="emoji-option"]',
    keys: ["Enter"],
  });
  await expect.poll(() => getDoc(page)).toBe("今天 😄");
});

test("#232 ArrowDown pressed the moment the emoji list opens moves the highlight", async ({
  page,
}) => {
  await setDoc(page, "今天 ", "今天 ".length);
  await pressKeyAsCompletionOpens(page, {
    insert: ":smile",
    optionSelector: '.cm-tooltip-autocomplete [data-testid="emoji-option"]',
    keys: ["ArrowDown"],
  });
  await expect(
    page.locator(".cm-tooltip-autocomplete [role=option]").nth(1),
  ).toHaveAttribute("aria-selected", "true");
});

test("#17 spec: typing <di shows no HTML tag completion", async ({ page }) => {
  await setDoc(page, "段落 ", "段落 ".length);
  await page.keyboard.type("<di");
  await quietPeriod(page, 400);
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
  expect(await getDoc(page)).toBe("段落 <di");
});

test("#17 spec: a full :smile: converts; no popup inside code or after digits", async ({
  page,
}) => {
  await setDoc(page, "", 0);
  await page.keyboard.type("讚 :+1: 時間 12:30");
  await nextFrames(page, 4);
  expect(await getDoc(page)).toBe("讚 👍 時間 12:30");
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);

  await setDoc(page, "`code ` 後", 6);
  await page.keyboard.type(":smile");
  await quietPeriod(page, 300);
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
});

test("#18 AC: brackets pair by default; with the setting off typing ( inserts only (", async ({
  page,
}) => {
  await setDoc(page, "", 0);
  await page.keyboard.type("(");
  expect(await getDoc(page)).toBe("()");
  await page.keyboard.type("a)");
  expect(await getDoc(page)).toBe("(a)");

  await page.keyboard.press(`${MOD}+Alt+KeyP`);
  await expect(page.getByTestId("status")).toHaveText("自動配對括號：關");
  expect(
    await withIpc<boolean>(
      page,
      "return (await ipc.getSettings()).autoPairBrackets;",
    ),
  ).toBe(false);
  await setDoc(page, "", 0);
  await page.keyboard.type('(「["');
  expect(await getDoc(page)).toBe('(「["');

  await page.keyboard.press(`${MOD}+Alt+KeyP`);
  await expect(page.getByTestId("status")).toHaveText("自動配對括號：開");
});

test("#18 spec: Markdown symbols pair by default and can be toggled off (Cmd+Opt+Shift+P)", async ({
  page,
}) => {
  await setDoc(page, "a ", 2);
  await page.keyboard.type("**粗體**");
  expect(await getDoc(page)).toBe("a **粗體**");

  await page.keyboard.press(`${MOD}+Alt+Shift+KeyP`);
  await expect(page.getByTestId("status")).toHaveText(
    "自動配對 Markdown 符號：關",
  );
  expect(
    await withIpc<boolean>(
      page,
      "return (await ipc.getSettings()).autoPairMarkdown;",
    ),
  ).toBe(false);
  await setDoc(page, "a ", 2);
  await page.keyboard.type("*");
  expect(await getDoc(page)).toBe("a *");

  await page.keyboard.press(`${MOD}+Alt+Shift+KeyP`);
  await expect(page.getByTestId("status")).toHaveText(
    "自動配對 Markdown 符號：開",
  );
});

test("#18 spec: 「 committed through IME composition is inserted once, never duplicated", async ({
  page,
}) => {
  await setDoc(page, "他說", 2);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "「",
    selectionStart: 1,
    selectionEnd: 1,
  });
  await nextFrames(page);
  await cdp.send("Input.insertText", { text: "「" });
  await nextFrames(page, 4);
  const doc = await getDoc(page);
  expect(doc.startsWith("他說「")).toBe(true);
  expect(doc.split("「").length - 1).toBe(1);
  expect(doc === "他說「" || doc === "他說「」").toBe(true);
  // Typing the content and the closer afterwards never doubles the closer.
  await page.keyboard.type("好");
  await cdp.send("Input.insertText", { text: "」" });
  await nextFrames(page, 4);
  expect((await getDoc(page)).split("」").length - 1).toBe(1);
});

test("#209 spec: Markdown auto-pair full flow (pair, Cmd+Z escape, Backspace, Delete, unclosed guard, ``` Enter, toggle)", async ({
  page,
}) => {
  // Open Preferences > Editor, check hint text, verify autoPairMarkdown is enabled by default.
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId("preferences")).toBeVisible();
  await page.getByTestId("pref-tab-editor").click();
  const editorPanel = page.getByTestId("pref-panel-editor");
  await expect(editorPanel).toContainText(
    /按 (?:⌘Z|Ctrl\+Z) 可以只移除自動補上的符號/,
  );
  const mdToggle = page.getByTestId("pref-auto-pair-markdown");
  await expect(mdToggle).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("preferences")).toHaveCount(0);

  // 1. Backtick pair + immediate Cmd+Z removes ONLY the auto-inserted closer; second Cmd+Z removes typed `.
  await setDoc(page, "hello ", 6);
  await page.keyboard.type("`");
  expect(await getDoc(page)).toBe("hello ``");
  expect((await getSelection(page)).head).toBe(7);
  await page.keyboard.press(`${MOD}+z`);
  expect(await getDoc(page)).toBe("hello `");
  expect((await getSelection(page)).head).toBe(7);
  await page.keyboard.press(`${MOD}+z`);
  expect(await getDoc(page)).toBe("hello ");

  // 2. Bold **|** + Backspace deletes whole empty pair; Delete removes closer permanently.
  await setDoc(page, "a ", 2);
  await page.keyboard.type("**");
  expect(await getDoc(page)).toBe("a ****");
  await page.keyboard.press("Backspace");
  expect(await getDoc(page)).toBe("a ");

  await setDoc(page, "a ", 2);
  await page.keyboard.type("`");
  expect(await getDoc(page)).toBe("a ``");
  await page.keyboard.press("Delete");
  expect(await getDoc(page)).toBe("a `");
  await page.keyboard.press("Backspace");
  expect(await getDoc(page)).toBe("a ");

  // 3. Single ~ stays single in prose; ~~ pairs to ~~|~~ and Cmd+Z leaves ~~.
  await setDoc(page, "約 10 ", 5);
  await page.keyboard.type("~ 20");
  expect(await getDoc(page)).toBe("約 10 ~ 20");

  await setDoc(page, "a ", 2);
  await page.keyboard.type("~~");
  expect(await getDoc(page)).toBe("a ~~~~");
  await page.keyboard.press(`${MOD}+z`);
  expect(await getDoc(page)).toBe("a ~~");

  // 4. Unclosed symbol earlier on the same line: inserts only 1 closing symbol.
  await setDoc(page, "`code ", 6);
  await page.keyboard.type("`");
  expect(await getDoc(page)).toBe("`code `");

  await setDoc(page, "**粗。", 4);
  await page.keyboard.type("**");
  expect(await getDoc(page)).toBe("**粗。**");

  // 5. ``` at line start + language + Enter closes the fence; Cmd+Z removes only closing fence.
  await setDoc(page, "", 0);
  await page.keyboard.type("```js");
  expect(await getDoc(page)).toBe("```js");
  await page.keyboard.press("Enter");
  expect(await getDoc(page)).toBe("```js\n\n```");
  await page.keyboard.press(`${MOD}+z`);
  expect(await getDoc(page)).toBe("```js\n");

  // 6. Deleting a pre-existing symbol never removes its partner.
  await setDoc(page, "a `` b", 3);
  await page.keyboard.press("Backspace");
  expect(await getDoc(page)).toBe("a ` b");

  // 7. Turning the preference off takes effect immediately.
  await page.keyboard.press(`${MOD}+Comma`);
  await page.getByTestId("pref-tab-editor").click();
  await page.getByTestId("pref-auto-pair-markdown").uncheck();
  await page.keyboard.press("Escape");
  await setDoc(page, "a ", 2);
  await page.keyboard.type("`");
  expect(await getDoc(page)).toBe("a `");
});

test("#209 spec: does not affect autoPairBrackets or table cell editing", async ({
  page,
}) => {
  // Brackets + Markdown symbols (both enabled by default) cooperate cleanly.
  await setDoc(page, "", 0);
  await page.keyboard.type("「`code`」 (**粗體**)");
  expect(await getDoc(page)).toBe("「`code`」 (**粗體**)");

  // Table cell editing stays unaffected (no unexpected auto-pairing inside table cells).
  await setDoc(page, "intro\n\n| a | b |\n| - | - |\n| c | d |\n\nend", 0);
  const cell = page
    .getByTestId("table-widget")
    .locator('[data-row="1"][data-col="0"] .k-table-cell-content');
  await cell.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" *");
  await expect(cell).toHaveText("c *");
  await page.keyboard.press(`${MOD}+z`);
  await expect(cell).toHaveText("c");
});
