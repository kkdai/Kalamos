import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  boot,
  getDoc,
  MOD,
  nextFrames,
  pressKeyAsCompletionOpens,
  selectRange,
  setCursor,
  setDoc,
} from "./helpers";

/**
 * #224: code block toolbar (language, file name, highlight, diff, copy),
 * line number clicks, option completion, and the 3-theme UI.
 */

test.beforeEach(async ({ page }) => {
  await boot(page);
});

const SRC = [
  "# Demo",
  "",
  "```",
  "func a() {}",
  "func b() {}",
  "func c() {}",
  "func d() {}",
  "```",
  "",
  "end",
].join("\n");

async function lastCopied(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const ipc = await import("/src/ipc.ts" as string);
    return ipc.getMockClipboardWrittenText() as string | null;
  });
}

test("#224: language, file name, highlight, diff and copy through the toolbar only", async ({
  page,
}) => {
  const shotsDir = ".herdr/local/shots-224";
  mkdirSync(shotsDir, { recursive: true });
  await setDoc(page, SRC, SRC.length);
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeHidden();

  // Cursor into the block: the toolbar appears.
  await setCursor(page, SRC.indexOf("func b") + 2);
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toHaveAttribute("role", "toolbar");

  // 1. Language: searchable dropdown.
  await toolbar.locator('[data-action="language"]').click();
  const search = page.getByTestId("code-lang-search");
  await expect(search).toBeFocused();
  await search.fill("go");
  await expect(
    page.locator('.k-code-lang-option[data-lang="go"]'),
  ).toBeVisible();
  await search.press("Enter");
  await expect.poll(() => getDoc(page)).toContain("```go\n");

  // 2. File name.
  await toolbar.locator('[data-action="filename"]').click();
  const nameInput = page.getByTestId("code-filename-input");
  await expect(nameInput).toBeFocused();
  await nameInput.fill("main.go");
  await nameInput.press("Enter");
  await expect.poll(() => getDoc(page)).toContain('```go title="main.go"\n');

  // 3. Highlight two lines (select them, press Highlight).
  const doc1 = await getDoc(page);
  await selectRange(
    page,
    doc1.indexOf("func a") + 1,
    doc1.indexOf("func b") + 4,
  );
  const highlight = toolbar.locator('[data-action="highlight"]');
  await expect(highlight).toHaveAttribute("aria-pressed", "false");
  await highlight.click();
  await expect
    .poll(() => getDoc(page))
    .toContain('```go title="main.go" {1-2}\n');
  await expect(highlight).toHaveAttribute("aria-pressed", "true");

  // 4. Mark one line as added.
  const doc2 = await getDoc(page);
  await setCursor(page, doc2.indexOf("func d") + 2);
  await toolbar.locator('[data-action="diffAdd"]').click();
  await expect.poll(() => getDoc(page)).toContain("func d() {} // [!code ++]");
  await expect(toolbar.locator('[data-action="diffAdd"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // 5. Copy: no diff marker in the clipboard.
  await toolbar.locator('[data-action="copy"]').click();
  await expect
    .poll(() => lastCopied(page))
    .toBe("func a() {}\nfunc b() {}\nfunc c() {}\nfunc d() {}");
  await expect(page.getByTestId("status")).toHaveText("已複製程式碼");

  expect(await getDoc(page)).toBe(
    [
      "# Demo",
      "",
      '```go title="main.go" {1-2}',
      "func a() {}",
      "func b() {}",
      "func c() {}",
      "func d() {} // [!code ++]",
      "```",
      "",
      "end",
    ].join("\n"),
  );

  // One Cmd+Z undoes only the last toolbar action (the diff mark).
  await page.getByTestId("editor").locator(".cm-content").focus();
  await page.keyboard.press(`${MOD}+z`);
  await expect
    .poll(() => getDoc(page))
    .toContain('```go title="main.go" {1-2}\nfunc a');
  expect(await getDoc(page)).not.toContain("[!code");
  await page.keyboard.press(`${MOD}+Shift+Z`);
  await expect.poll(() => getDoc(page)).toContain("[!code ++]");

  // Rendered state (cursor outside): file name, highlight, diff, hidden marker.
  await setCursor(page, (await getDoc(page)).length);
  await expect(toolbar).toBeHidden();
  const rendered = page.locator(".cm-content");
  await expect(rendered.getByTestId("code-title")).toHaveText("main.go");
  await expect(rendered.locator(".k-codeblock-hl")).toHaveCount(2);
  await expect(rendered.locator(".k-codeblock-diff-add")).toHaveCount(1);
  await expect(
    rendered.locator(".k-codeblock-diff-add .k-code-diff-marker"),
  ).toHaveCSS("font-size", "0px");

  for (const theme of ["papyros", "melan", "nyx"] as const) {
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-theme", t);
    }, theme);
    await nextFrames(page, 4);
    await page.screenshot({ path: `${shotsDir}/code-rendered-${theme}.png` });
    await setCursor(page, (await getDoc(page)).indexOf("func c") + 2);
    await expect(toolbar).toBeVisible();
    await page.screenshot({ path: `${shotsDir}/code-toolbar-${theme}.png` });
    await setCursor(page, (await getDoc(page)).length);
  }
});

test("#224: the copy button on a hovered block copies the code without markers", async ({
  page,
}) => {
  const src = "```ts {1}\nlet a = 1; // [!code --]\nlet b = 2;\n```\n\nend";
  await setDoc(page, src, src.length);
  await page.locator(".cm-line", { hasText: "let b" }).hover();
  const copy = page.getByTestId("code-copy");
  await expect(copy).toBeVisible();
  await copy.click();
  await expect.poll(() => lastCopied(page)).toBe("let a = 1;\nlet b = 2;");
  expect(await getDoc(page)).toBe(src);
});

test("#224: clicking line numbers highlights lines, Shift extends, a second click removes", async ({
  page,
}) => {
  const src = "```py {1}\na\nb\nc\nd\n```\n\nend";
  await setDoc(page, src, 0);
  await setCursor(page, src.indexOf("b"));
  const gutterClick = async (index: number, shift = false) => {
    const box = await page
      .locator(".cm-line.k-codeblock-content-line")
      .nth(index)
      .boundingBox();
    if (!box) throw new Error("no line");
    await page.mouse.click(box.x + 20, box.y + box.height / 2, {
      modifiers: shift ? ["Shift"] : [],
    });
  };
  await expect(page.locator(".k-codeblock-line-numbered")).toHaveCount(4);
  await gutterClick(2);
  await expect.poll(() => getDoc(page)).toContain("```py {1,3}\n");
  await gutterClick(3, true);
  await expect.poll(() => getDoc(page)).toContain("```py {1,3-4}\n");
  await gutterClick(0);
  await expect.poll(() => getDoc(page)).toContain("```py {3-4}\n");
  // Text and cursor were not touched by the clicks.
  expect((await getDoc(page)).split("\n").slice(1, 5)).toEqual([
    "a",
    "b",
    "c",
    "d",
  ]);
});

test("#224: the toolbar works from the keyboard (Alt+F10, arrows, Enter, Escape)", async ({
  page,
}) => {
  const src = "```go\nx := 1\ny := 2\n```\n";
  await setDoc(page, src, 0);
  await setCursor(page, src.indexOf("y :="));
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await expect(toolbar.locator('[data-action="language"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(toolbar.locator('[data-action="filename"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(toolbar.locator('[data-action="highlight"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => getDoc(page)).toContain("```go {2}\n");
  await expect(toolbar.locator('[data-action="highlight"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect.poll(() => getDoc(page)).toContain("y := 2 // [!code ++]");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-content")).toBeFocused();
  // The language picker is keyboard driven too.
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Enter");
  const search = page.getByTestId("code-lang-search");
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute("role", "combobox");
  await search.fill("pyth");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  expect(await getDoc(page)).toContain("```go {2}\n");
});

test("#224: a space after the language lists title and highlight options", async ({
  page,
}) => {
  await setDoc(page, "", 0);
  await page.locator(".cm-content").click();
  await page.keyboard.type("```go ");
  const options = page.locator(".cm-tooltip-autocomplete [role=option]");
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toContainText('title=""');
  await expect(options.nth(1)).toContainText("{}");
  await page.keyboard.press("Enter");
  await page.keyboard.type("a.go");
  expect(await getDoc(page)).toBe('```go title="a.go"');
});

test("#232 ArrowDown pressed the moment the option list opens moves the highlight", async ({
  page,
}) => {
  await setDoc(page, "", 0);
  await pressKeyAsCompletionOpens(page, {
    insert: "```go ",
    optionSelector: ".cm-tooltip-autocomplete [role=option]",
    keys: ["ArrowDown"],
  });
  await expect(
    page.locator(".cm-tooltip-autocomplete [role=option]").nth(1),
  ).toHaveAttribute("aria-selected", "true");
});

test("#224: Enter pressed the moment the option list opens still inserts the option", async ({
  page,
}) => {
  await setDoc(page, "", 0);
  // CodeMirror refuses to accept a completion for 75 ms after its tooltip
  // opens. Press Enter in the very frame the list appears (a slow machine
  // gets the keys back to back) instead of waiting for it to settle.
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const { view } = main.getActiveApp().editor;
    view.dispatch({
      changes: { from: 0, insert: "```go " },
      selection: { anchor: 6 },
      userEvent: "input.type",
    });
    await new Promise<void>((resolve, reject) => {
      const deadline = performance.now() + 4000;
      const tick = () => {
        if (document.querySelector(".cm-tooltip-autocomplete [role=option]")) {
          view.contentDOM.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              code: "Enter",
              keyCode: 13,
              bubbles: true,
              cancelable: true,
            }),
          );
          resolve();
        } else if (performance.now() > deadline) {
          reject(new Error("option list never opened"));
        } else {
          requestAnimationFrame(tick);
        }
      };
      tick();
    });
  });
  await expect.poll(() => getDoc(page)).toBe('```go title=""');
});

/** An Enter keydown as WKWebView sends it when an IME confirms a composition. */
async function imeEnter(
  page: import("@playwright/test").Page,
  testId: string,
): Promise<void> {
  await page.getByTestId(testId).evaluate((el) => {
    const e = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: false,
    });
    Object.defineProperty(e, "keyCode", { value: 229 });
    el.dispatchEvent(e);
  });
}

test("#224: an IME's confirming Enter (keyCode 229) does not submit the file name or pick a language", async ({
  page,
}) => {
  await setDoc(page, SRC, SRC.length);
  await setCursor(page, SRC.indexOf("func b") + 2);
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeVisible();

  await toolbar.locator('[data-action="filename"]').click();
  const nameInput = page.getByTestId("code-filename-input");
  await nameInput.fill("ㄇㄞ");
  await imeEnter(page, "code-filename-input");
  await expect(nameInput).toBeVisible();
  expect(await getDoc(page)).toBe(SRC);
  await nameInput.press("Enter");
  await expect.poll(() => getDoc(page)).toContain('```title="ㄇㄞ"\n');

  await toolbar.locator('[data-action="language"]').click();
  const search = page.getByTestId("code-lang-search");
  await search.fill("go");
  await imeEnter(page, "code-lang-search");
  await expect(search).toBeVisible();
  expect(await getDoc(page)).not.toContain("```go");
  await search.press("Enter");
  await expect.poll(() => getDoc(page)).toContain("```go");
});

test("#224: line numbers of a block without highlights are clickable and start the highlight", async ({
  page,
}) => {
  const src = "```py\na\nb\nc\n```\n\nend";
  await setDoc(page, src, 0);
  await setCursor(page, src.indexOf("b"));
  await expect(page.locator(".k-codeblock-line-numbered")).toHaveCount(3);
  const box = await page
    .locator(".cm-line.k-codeblock-content-line")
    .nth(1)
    .boundingBox();
  if (!box) throw new Error("no line");
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expect.poll(() => getDoc(page)).toContain("```py {2}\n");
});

test("#224: +/- lines of a diff block inside a list item are coloured", async ({
  page,
}) => {
  const src =
    "- item\n\n  ```diff\n  +added\n  -removed\n   same\n  ```\n\nend";
  await setDoc(page, src, src.length);
  await expect(page.locator(".k-codeblock-diff-add")).toHaveCount(1);
  await expect(page.locator(".k-codeblock-diff-del")).toHaveCount(1);
});

test("#224: a backtick in the file name of a ``` block is refused with a message", async ({
  page,
}) => {
  await setDoc(page, SRC, SRC.length);
  await setCursor(page, SRC.indexOf("func b") + 2);
  const toolbar = page.getByTestId("code-toolbar");
  await toolbar.locator('[data-action="filename"]').click();
  const nameInput = page.getByTestId("code-filename-input");
  await nameInput.fill("a`b.go");
  await expect(page.getByTestId("code-filename-error")).toBeVisible();
  await nameInput.press("Enter");
  await expect(nameInput).toBeVisible();
  expect(await getDoc(page)).toBe(SRC);
  await nameInput.fill("ab.go");
  await expect(page.getByTestId("code-filename-error")).toBeHidden();
  await nameInput.press("Enter");
  await expect.poll(() => getDoc(page)).toContain('```title="ab.go"\n');
});

test("#224: json has no comments, so the diff buttons are disabled with a hint", async ({
  page,
}) => {
  const src = '```json\n{"a": 1}\n{"b": 2}\n```\n\nend';
  await setDoc(page, src, src.length);
  await setCursor(page, src.indexOf('"a"'));
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeVisible();
  const add = toolbar.locator('[data-action="diffAdd"]');
  await expect(add).toBeDisabled();
  await expect(add).toHaveAttribute("title", /diff/);
  expect(await getDoc(page)).toBe(src);
});

test("#239: toolbar shows immediately on first entry into a code block and on a new tab (before next frame)", async ({
  page,
}) => {
  await setDoc(page, SRC, 0);
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeHidden();

  // Enter the block and immediately inspect the toolbar before requestAnimationFrame.
  const entered = await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const { view } = main.getActiveApp().editor;
    const pos = view.state.doc.toString().indexOf("func a() {}") + 2;
    view.dispatch({ selection: { anchor: pos } });
    const tb = document.querySelector<HTMLElement>(
      '[data-testid="code-toolbar"]',
    );
    const add = document.querySelector<HTMLButtonElement>(
      '[data-testid="code-toolbar"] [data-action="diffAdd"]',
    );
    const hiddenBeforeRaf = tb?.hidden ?? true;
    const disabledBeforeRaf = add?.disabled ?? true;
    add?.click();
    return {
      hiddenBeforeRaf,
      disabledBeforeRaf,
      docAfterClick: view.state.doc.toString(),
    };
  });
  expect(entered.hiddenBeforeRaf).toBe(false);
  expect(entered.disabledBeforeRaf).toBe(false);
  expect(entered.docAfterClick).toContain("func a() {} // [!code ++]");

  // Opening a new tab starting with a fenced block (verify code-blocks.md flow)
  // must also have the toolbar mounted and visible without waiting for rAF.
  const leading = "```\nfunc a() {}\nfunc b() {}\n```\n\nend\n";
  const tabState = await page.evaluate(async (doc) => {
    const main = await import("/src/main.ts" as string);
    const app = main.getActiveApp();
    const session = app.editor.createSession(doc);
    app.editor.switchSession(session);
    // Drain microtasks only (no requestAnimationFrame).
    await Promise.resolve();
    const tb = document.querySelector<HTMLElement>(
      '[data-testid="code-toolbar"]',
    );
    return {
      mounted: Boolean(tb),
      hidden: tb?.hidden ?? true,
    };
  }, leading);
  expect(tabState.mounted).toBe(true);
  expect(tabState.hidden).toBe(false);
});

test("#239: first diffAdd click applies immediately after ArrowDown from fence line or language change", async ({
  page,
}) => {
  const leading = "```\nfunc a() {}\nfunc b() {}\n```\n\nend\n";
  await setDoc(page, leading, 0);
  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(toolbar.locator('[data-action="diffAdd"]')).toBeDisabled();

  // Move from the opening fence line onto line 1 and click diffAdd in the same frame.
  const fromFence = await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const { view } = main.getActiveApp().editor;
    view.focus();
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        code: "ArrowDown",
        bubbles: true,
        cancelable: true,
      }),
    );
    const btn = document.querySelector<HTMLButtonElement>(
      '[data-testid="code-toolbar"] [data-action="diffAdd"]',
    )!;
    const disabledBeforeClick = btn.disabled;
    btn.click();
    return {
      disabledBeforeClick,
      docAfterClick: view.state.doc.toString(),
    };
  });
  expect(fromFence.disabledBeforeClick).toBe(false);
  expect(fromFence.docAfterClick).toContain("func a() {} // [!code ++]");

  // Same when switching from a no-comment language (json) to go: diffAdd must
  // enable synchronously so an immediate click is not dropped.
  const jsonDoc = '```json\n{"a": 1}\n```\n';
  await setDoc(page, jsonDoc, jsonDoc.indexOf('"a"'));
  await expect(toolbar).toBeVisible();
  await expect(toolbar.locator('[data-action="diffAdd"]')).toBeDisabled();
  await toolbar.locator('[data-action="language"]').click();
  const search = page.getByTestId("code-lang-search");
  await search.fill("go");
  const fromJson = await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const { view } = main.getActiveApp().editor;
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="code-lang-search"]',
    )!;
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    const btn = document.querySelector<HTMLButtonElement>(
      '[data-testid="code-toolbar"] [data-action="diffAdd"]',
    )!;
    const disabledBeforeClick = btn.disabled;
    btn.click();
    return {
      disabledBeforeClick,
      docAfterClick: view.state.doc.toString(),
    };
  });
  expect(fromJson.disabledBeforeClick).toBe(false);
  expect(fromJson.docAfterClick).toContain('{"a": 1} // [!code ++]');
});

test("#239: real mouse click into a code block before the lazy toolbar chunk loads still shows toolbar and applies first diffAdd click", async ({
  page,
}) => {
  let releaseChunk!: () => void;
  const chunkPaused = new Promise<void>((r) => {
    releaseChunk = r;
  });
  await page.route("**/code-block-toolbar.ts*", async (route) => {
    await chunkPaused;
    await route.continue();
  });

  // Reload fresh with the lazy chunk held back (do not wait for it to finish).
  await page.goto("/");
  await page.waitForFunction(() => Boolean(window.__kalamos));
  await page.waitForFunction(async () => {
    const main = await import("/src/main.ts" as string);
    return Boolean(main.getActiveApp());
  });
  await setDoc(page, SRC, 0);
  await expect(page.getByTestId("code-toolbar")).toHaveCount(0);

  // Click into the code block with the mouse while the chunk is still loading.
  await page.locator(".cm-line", { hasText: "func a() {}" }).click();
  releaseChunk();

  const toolbar = page.getByTestId("code-toolbar");
  await expect(toolbar).toBeVisible();
  await toolbar.locator('[data-action="diffAdd"]').click();
  await expect.poll(() => getDoc(page)).toContain("func a() {} // [!code ++]");
});
