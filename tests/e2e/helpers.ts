import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
} from "@playwright/test";

/**
 * Shared helpers for the Kalamos e2e suite.
 *
 * The app runs in a plain browser, so src/ipc.ts uses its in-memory mock.
 * We reach the mock and the app object with dynamic imports of the same
 * Vite module URLs the page already loaded (module instances are shared).
 */

export const MOD = "ControlOrMeta";

/** The Windows clipboard turns text/plain line breaks into CRLF. */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

const PLATFORM_PROFILES = {
  macos: {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    platform: "MacIntel",
    uaDataPlatform: "macOS",
  },
  windows: {
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    platform: "Win32",
    uaDataPlatform: "Windows",
  },
} as const;

/**
 * Creates a BrowserContext that consistently simulates macOS or Windows across
 * every source platform detection may read (userAgent, navigator.platform,
 * navigator.userAgentData), regardless of the host OS running Playwright.
 */
export async function newPlatformContext(
  browser: Browser,
  target: keyof typeof PLATFORM_PROFILES,
): Promise<BrowserContext> {
  const profile = PLATFORM_PROFILES[target];
  const ctx = await browser.newContext({ userAgent: profile.userAgent });
  await ctx.addInitScript(({ platform, uaDataPlatform }) => {
    Object.defineProperty(navigator, "platform", {
      configurable: true,
      get: () => platform,
    });
    Object.defineProperty(navigator, "userAgentData", {
      configurable: true,
      get: () => ({
        brands: [],
        mobile: false,
        platform: uaDataPlatform,
        getHighEntropyValues: async () => ({ platform: uaDataPlatform }),
      }),
    });
  }, profile);
  return ctx;
}

export async function boot(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(window.__kalamos));
  await page.waitForFunction(async () => {
    const main = await import("/src/main.ts" as string);
    return Boolean(main.getActiveApp());
  });
  // Let init() (settings / theme menu / sidebar / recovery) settle.
  await nextFrames(page, 8);
}

/** Replace the whole document (as if a file had been opened) and focus it. */
export async function setDoc(
  page: Page,
  content: string,
  cursor = 0,
): Promise<void> {
  await page.evaluate(
    async ({ content, cursor }) => {
      const main = await import("/src/main.ts" as string);
      const app = main.getActiveApp();
      app.editor.setContent(content, { dirty: false });
      app.editor.setCursor(cursor);
      app.editor.view.focus();
    },
    { content, cursor },
  );
  await nextFrames(page);
}

export async function getDoc(page: Page): Promise<string> {
  return page.evaluate(() => window.__kalamos!.getDoc());
}

export async function setCursor(page: Page, pos: number): Promise<void> {
  await page.evaluate((p) => window.__kalamos!.setCursor(p), pos);
  await nextFrames(page);
}

export async function getSelection(
  page: Page,
): Promise<{ anchor: number; head: number }> {
  return page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    const sel = main.getActiveApp().editor.view.state.selection.main;
    return { anchor: sel.anchor, head: sel.head };
  });
}

export async function selectRange(
  page: Page,
  from: number,
  to: number,
): Promise<void> {
  await page.evaluate(
    async ({ from, to }) => {
      const main = await import("/src/main.ts" as string);
      const view = main.getActiveApp().editor.view;
      view.focus();
      view.dispatch({ selection: { anchor: from, head: to } });
    },
    { from, to },
  );
  await nextFrames(page);
}

export async function nextFrames(page: Page, n = 2): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count;
        const tick = () =>
          --left <= 0 ? resolve() : requestAnimationFrame(tick);
        requestAnimationFrame(tick);
      }),
    n,
  );
}

/** Element width collapsed (k-mark-hidden uses font-size: 0). */
export async function isCollapsed(
  page: Page,
  selector: string,
  index = 0,
): Promise<boolean> {
  return page.evaluate(
    ({ selector, index }) => {
      const el = document.querySelectorAll(selector)[index] as
        | HTMLElement
        | undefined;
      if (!el) return false;
      return el.getBoundingClientRect().width < 0.5;
    },
    { selector, index },
  );
}

/** Text of a given 1-based editor line as rendered (.cm-line). */
export function line(page: Page, n: number) {
  return page.locator(".cm-content .cm-line").nth(n - 1);
}

export async function editorLocator(page: Page) {
  const ed = page.getByTestId("editor");
  await expect(ed).toBeVisible();
  return ed;
}

/** Run code against the mock IPC module inside the page. */
export async function withIpc<T>(
  page: Page,
  fn: string,
  arg?: unknown,
): Promise<T> {
  return page.evaluate(
    async ({ fn, arg }) => {
      const ipc = await import("/src/ipc.ts" as string);
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const f = new Function("ipc", "arg", `return (async () => { ${fn} })();`);
      return f(ipc, arg);
    },
    { fn, arg },
  ) as Promise<T>;
}

/**
 * Types `insert` at the cursor, then sends `keys` in the very frame the
 * autocomplete option `optionSelector` first appears. CodeMirror's
 * `acceptCompletion` refuses for 75 ms (`interactionDelay`) after a tooltip
 * opens, which is where a slow machine or a fast typist lands (#229, #232).
 * Deterministic: it polls per frame instead of waiting.
 */
export async function pressKeyAsCompletionOpens(
  page: Page,
  opts: {
    insert: string;
    optionSelector: string;
    /** Sent back to back in that frame. */
    keys: readonly ("Enter" | "Tab" | "ArrowDown" | "ArrowUp")[];
  },
): Promise<void> {
  await page.evaluate(async ({ insert, optionSelector, keys }) => {
    const main = await import("/src/main.ts" as string);
    const { view } = main.getActiveApp().editor;
    const head = view.state.selection.main.head;
    view.dispatch({
      changes: { from: head, insert },
      selection: { anchor: head + insert.length },
      userEvent: "input.type",
    });
    await new Promise<void>((resolve, reject) => {
      const deadline = performance.now() + 4000;
      const tick = () => {
        if (document.querySelector(optionSelector)) {
          for (const key of keys) {
            view.contentDOM.dispatchEvent(
              new KeyboardEvent("keydown", {
                key,
                code: key,
                keyCode: { Enter: 13, Tab: 9, ArrowDown: 40, ArrowUp: 38 }[key],
                bubbles: true,
                cancelable: true,
              }),
            );
          }
          resolve();
        } else if (performance.now() > deadline) {
          reject(new Error(`${optionSelector} never appeared`));
        } else {
          requestAnimationFrame(tick);
        }
      };
      tick();
    });
  }, opts);
}

/**
 * Presses `<modifier>+Shift+<lowercase letter>`. Playwright then sends
 * key="o" even though a real keyboard sends "O" while Shift is held, so use it
 * only to test that a shortcut survives a lowercase key (Caps Lock, synthetic
 * events, #88). Everywhere else write `Shift+O`: the lowercase form hides
 * bindings that match on `key` (#231: Mod-Shift-z undid twice on Windows).
 */
export async function pressLowercaseShiftChord(
  page: Page,
  modifier: string,
  letter: string,
): Promise<void> {
  await page.keyboard.press(`${modifier}+Shift+${letter}`);
}
