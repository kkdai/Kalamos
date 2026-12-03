import { expect, type Page, test } from "@playwright/test";
import { boot, getDoc, MOD, nextFrames, selectRange, setDoc } from "./helpers";

/**
 * #174: Smart Paste (web page / Google Docs / Word / GitHub HTML -> Markdown)
 * and Paste as Plain Text (Edit > Paste as Plain Text, Cmd/Ctrl+Alt+Shift+V).
 */

async function dispatchHtmlPaste(
  page: Page,
  payload: {
    html?: string;
    plain?: string;
    customMime?: Record<string, string>;
  },
  targetSelector = ".cm-content",
): Promise<void> {
  await page.evaluate(
    ({ payload, targetSelector }) => {
      const target = document.querySelector(targetSelector);
      if (!target) throw new Error(`Paste target not found: ${targetSelector}`);
      const dt = new DataTransfer();
      if (payload.html !== undefined) dt.setData("text/html", payload.html);
      if (payload.plain !== undefined) dt.setData("text/plain", payload.plain);
      if (payload.customMime) {
        for (const [k, v] of Object.entries(payload.customMime)) {
          dt.setData(k, v);
        }
      }
      const ev = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      target.dispatchEvent(ev);
    },
    { payload, targetSelector },
  );
}

async function emitMenu(page: Page, action: string): Promise<void> {
  await page.evaluate(async (act) => {
    const ipc = await import("/src/ipc.ts" as string);
    await ipc.emitMockMenuAction(act, null);
  }, action);
  await nextFrames(page);
}

test.describe("#174 Smart Paste & Paste as Plain Text", () => {
  test.beforeEach(async ({ context, page }) => {
    await context
      .grantPermissions(["clipboard-read", "clipboard-write"])
      .catch(() => null);
    await boot(page);
  });

  test("lazy-loads HTML→Markdown engine on first HTML paste and converts webpage content + single-step undo", async ({
    page,
  }) => {
    const urls: string[] = [];
    page.on("request", (req) => urls.push(req.url()));

    await setDoc(page, "Before ", 7);

    // Before any HTML paste, the converter chunk must NOT be loaded yet.
    const loadedBefore = await page.evaluate(async () => {
      const sp = await import("/src/editor/smart-paste.ts" as string);
      return sp.isSmartPasteEngineLoaded();
    });
    expect(loadedBefore).toBe(false);
    expect(urls.filter((u) => /smart-paste-convert|turndown/i.test(u))).toEqual(
      [],
    );

    const webHtml = `
      <article class="content">
        <h1>文章標題</h1>
        <p>這是一段 <strong>粗體</strong> 與 <a href="https://example.com/guide?ref=1&amp;utm_source=web&amp;fbclid=xyz">連結</a>。</p>
        <ul>
          <li>清單項目 A</li>
          <li>清單項目 B</li>
        </ul>
        <table>
          <thead><tr><th align="left">欄位</th><th align="right">數值</th></tr></thead>
          <tbody><tr><td>A</td><td>42</td></tr></tbody>
        </table>
      </article>
    `;

    await dispatchHtmlPaste(page, {
      html: webHtml,
      plain: "文章標題\n這是一段 粗體 與 連結。",
    });

    await expect.poll(() => getDoc(page)).toContain("# 文章標題");

    const doc = await getDoc(page);
    expect(doc).toContain("**粗體**");
    expect(doc).toContain("[連結](https://example.com/guide?ref=1)");
    expect(doc).not.toContain("utm_source");
    expect(doc).not.toContain("fbclid");
    expect(doc).toContain("- 清單項目 A\n- 清單項目 B");
    expect(doc).toContain("| 欄位 | 數值 |");
    expect(doc).toContain("| :--- | ---: |");
    expect(doc).toContain("| A | 42 |");

    // Converter chunk is now loaded.
    const loadedAfter = await page.evaluate(async () => {
      const sp = await import("/src/editor/smart-paste.ts" as string);
      return sp.isSmartPasteEngineLoaded();
    });
    expect(loadedAfter).toBe(true);

    // Single Cmd/Ctrl+Z reverts the entire pasted content back to "Before ".
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(() => getDoc(page)).toBe("Before ");
  });

  test("converts Google Docs HTML cleanly without spans, styles, or docs-internal-guid", async ({
    page,
  }) => {
    await setDoc(page, "", 0);

    const googleDocsHtml = `
      <b style="font-weight:normal;" id="docs-internal-guid-12345">
        <p dir="ltr"><span style="font-weight:700;">Google Docs 粗體</span> 與 <span style="font-style:italic;">斜體</span></p>
        <p dir="ltr"><br></p>
        <ul>
          <li dir="ltr"><p dir="ltr"><span>清單一</span></p></li>
          <ul><li dir="ltr"><p dir="ltr"><span>子項目</span></p></li></ul>
        </ul>
        <table><tbody>
          <tr><td><p><span style="font-weight:700;">名稱</span></p></td><td><p><span style="font-weight:700;">分數</span></p></td></tr>
          <tr><td><p><span>測試</span></p></td><td><p><span>100</span></p></td></tr>
        </tbody></table>
      </b>
    `;

    await dispatchHtmlPaste(page, {
      html: googleDocsHtml,
      plain: "Google Docs 粗體 與 斜體\n清單一\n子項目",
    });

    await expect.poll(() => getDoc(page)).toContain("**Google Docs 粗體**");

    const doc = await getDoc(page);
    expect(doc).toContain("*斜體*");
    expect(doc).toContain("- 清單一\n  - 子項目");
    expect(doc).toContain("| **名稱** | **分數** |");
    expect(doc).toContain("| 測試 | 100 |");
    expect(doc).not.toContain("<span");
    expect(doc).not.toContain("style=");
    expect(doc).not.toContain("docs-internal-guid");
  });

  test("pastes plain text only inside a code block and inside a table cell widget", async ({
    page,
  }) => {
    const codeDoc = "```ts\nconst x = 1;\n```";
    const insideCode = codeDoc.indexOf("const x");
    await setDoc(page, codeDoc, insideCode);

    await dispatchHtmlPaste(page, {
      html: "<strong>hello</strong>",
      plain: "hello",
    });

    await expect.poll(() => getDoc(page)).toBe("```ts\nhelloconst x = 1;\n```");

    // Table cell widget paste must remain plain text and unaffected.
    const tableDoc = "intro\n\n| A | B |\n| - | - |\n| cell | b |\n\nend";
    await setDoc(page, tableDoc, 0);
    const cell = page
      .getByTestId("table-widget")
      .locator('[data-row="1"][data-col="0"] .k-table-cell-content');
    await expect(cell).toBeVisible();
    await cell.click();
    await page.keyboard.press("End");

    await dispatchHtmlPaste(
      page,
      { html: "<strong>bold</strong>", plain: " plain" },
      '[data-testid="table-widget"] [data-row="1"][data-col="0"] .k-table-cell-content',
    );
    await expect(cell).toHaveText("cell plain");
    await expect.poll(() => getDoc(page)).toContain("| cell plain | b |");
  });

  test("keeps Kalamos self-copied Markdown verbatim when pasted back", async ({
    page,
  }) => {
    const original = "# Heading\n\n**bold** and `code`";
    await setDoc(page, original, 0);
    await selectRange(page, 0, original.length);

    await page.keyboard.press(`${MOD}+c`);
    await setDoc(page, "", 0);
    await page.keyboard.press(`${MOD}+v`);

    await expect.poll(() => getDoc(page)).toBe(original);
  });

  test("Cmd/Ctrl+Alt+Shift+V and Edit > Paste as Plain Text always paste plain text", async ({
    page,
  }) => {
    await setDoc(page, "Prefix: ", 8);

    // Seed mock clipboard text (works deterministically across headless platforms)
    // and also write HTML+plain to browser clipboard when allowed.
    await page.evaluate(async () => {
      const ipc = await import("/src/ipc.ts" as string);
      ipc.setMockClipboardText("plain from rich clipboard");
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/html": new Blob(
                ["<h1>Heading</h1><p><strong>bold</strong></p>"],
                {
                  type: "text/html",
                },
              ),
              "text/plain": new Blob(["plain from rich clipboard"], {
                type: "text/plain",
              }),
            }),
          ]);
        } catch {
          // Headless fallback uses mockClipboardText.
        }
      }
    });

    // Shortcut Cmd/Ctrl+Alt+Shift+V
    await page.keyboard.press(`${MOD}+Alt+Shift+KeyV`);
    await expect
      .poll(() => getDoc(page))
      .toBe("Prefix: plain from rich clipboard");

    // Undo once reverts the plain-text paste.
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(() => getDoc(page)).toBe("Prefix: ");

    // Menu action Edit > Paste as Plain Text
    await emitMenu(page, "edit.pastePlainText");
    await expect
      .poll(() => getDoc(page))
      .toBe("Prefix: plain from rich clipboard");
  });

  test("turning off Smart Paste preference disables HTML conversion and persists", async ({
    page,
  }) => {
    await emitMenu(page, "app.preferences");
    await page.getByTestId("pref-tab-editor").click();
    const toggle = page.getByTestId("pref-smart-paste");
    await expect(toggle).toBeVisible();
    await expect(toggle).toBeChecked();

    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();

    await expect
      .poll(() =>
        page.evaluate(async () => {
          const ipc = await import("/src/ipc.ts" as string);
          return (await ipc.getSettings()).smartPaste;
        }),
      )
      .toBe(false);

    await page.getByTestId("pref-close").click();
    await expect(page.getByTestId("preferences")).toHaveCount(0);

    await setDoc(page, "", 0);
    await dispatchHtmlPaste(page, {
      html: "<h1>Heading</h1><p><strong>bold</strong></p>",
      plain: "Heading bold",
    });
    await expect.poll(() => getDoc(page)).toBe("Heading bold");
  });

  test("Preferences Editor tab and Shortcuts modal render cleanly across Papyros, Melan, and Nyx themes", async ({
    page,
  }) => {
    const shotsDir = process.env.KALAMOS_SHOTS_174_DIR;
    await setDoc(page, "# Smart Paste\n\n支援 **智慧貼上** 與貼上純文字。", 0);

    for (const theme of ["papyros", "melan", "nyx"] as const) {
      await page.evaluate(async (t) => {
        const main = await import("/src/main.ts" as string);
        main.applyTheme(t);
      }, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      // 1. Preferences > Editor tab showing the new Smart Paste toggle & hint.
      await emitMenu(page, "app.preferences");
      await page.getByTestId("pref-tab-editor").click();
      await expect(page.getByTestId("pref-smart-paste")).toBeVisible();
      await expect(page.getByTestId("pref-panel-editor")).toContainText(
        "貼上網頁內容時轉成 Markdown",
      );
      if (shotsDir) {
        await page.screenshot({
          path: `${shotsDir}/prefs-editor-${theme}.png`,
          fullPage: false,
          animations: "disabled",
        });
      }
      await page.getByTestId("pref-close").click();
      await expect(page.getByTestId("preferences")).toHaveCount(0);

      // 2. Keyboard Shortcuts modal showing Edit > 貼上純文字.
      await emitMenu(page, "help.shortcuts");
      const search = page.getByTestId("shortcuts-search");
      await expect(search).toBeVisible();
      await search.fill("貼上");
      await expect(
        page.getByTestId("shortcut-row").filter({ hasText: "貼上純文字" }),
      ).toHaveCount(1);
      if (shotsDir) {
        await page.screenshot({
          path: `${shotsDir}/shortcuts-paste-${theme}.png`,
          fullPage: false,
          animations: "disabled",
        });
      }
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
    }
  });
});
