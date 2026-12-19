import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  DEFAULT_SETTINGS,
  getSettings,
  resetMockState,
  seedMockFirstLaunch,
  seedMockSettings,
  setMockSettingsWriteError,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import {
  FEATURE_NOTICE_IDS,
  mergeSeenNotices,
  planFeatureNoticeMigration,
  sanitizeSeenNotices,
} from "./feature-notices";

function setupDom(): void {
  document.body.innerHTML = `
    <div id="app">
      <aside id="sidebar" data-visible="false"></aside>
      <main id="editor-container"></main>
      <div id="status" data-testid="status" role="status"></div>
    </div>
  `;
}

describe("#213 feature notice registry & migration planner", () => {
  it("sanitizes and merges seenNotices without failing on malformed input", () => {
    expect(sanitizeSeenNotices(undefined)).toEqual([]);
    expect(sanitizeSeenNotices(null)).toEqual([]);
    expect(sanitizeSeenNotices("bad")).toEqual([]);
    expect(sanitizeSeenNotices(123)).toEqual([]);
    expect(sanitizeSeenNotices({})).toEqual([]);
    expect(
      sanitizeSeenNotices([
        123,
        null,
        "",
        "   ",
        "auto-pair-markdown",
        "auto-pair-markdown",
        " other-notice ",
      ]),
    ).toEqual(["auto-pair-markdown", "other-notice"]);

    expect(
      mergeSeenNotices(["auto-pair-markdown"], ["auto-pair-markdown", "next"]),
    ).toEqual(["auto-pair-markdown", "next"]);
  });

  it("plans upgrade migration for existing settings without seenNotices", () => {
    const plan = planFeatureNoticeMigration({
      ...DEFAULT_SETTINGS,
      welcomeShown: true,
      autoPairMarkdown: false,
      seenNotices: [],
    });
    expect(plan).toEqual({
      noticesToShow: ["auto-pair-markdown"],
      enableAutoPairMarkdown: true,
      nextSeenNotices: ["auto-pair-markdown"],
      shouldPersist: true,
    });
  });

  it("skips upgrade banner on fresh install while recording all notice IDs", () => {
    const plan = planFeatureNoticeMigration({
      ...DEFAULT_SETTINGS,
      welcomeShown: false,
      recentFiles: [],
      openTabs: [],
      lastFolder: null,
      seenNotices: [],
    });
    expect(plan).toEqual({
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: [...FEATURE_NOTICE_IDS],
      shouldPersist: true,
    });
  });

  it("is a no-op when settings is null or all notices are already seen", () => {
    expect(planFeatureNoticeMigration(null)).toEqual({
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: [],
      shouldPersist: false,
    });
    expect(
      planFeatureNoticeMigration({
        ...DEFAULT_SETTINGS,
        autoPairMarkdown: false,
        seenNotices: [...FEATURE_NOTICE_IDS],
      }),
    ).toEqual({
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: [...FEATURE_NOTICE_IDS],
      shouldPersist: false,
    });
  });

  it("#253 plans image-save-dir-overrides-upload notice only when both imageSaveDir and uploadOnInsert are set", () => {
    // Only uploadOnInsert set (empty or whitespace imageSaveDir): no notice.
    for (const imageSaveDir of ["", "   "]) {
      expect(
        planFeatureNoticeMigration({
          ...DEFAULT_SETTINGS,
          welcomeShown: true,
          imageSaveDir,
          uploadOnInsert: true,
          seenNotices: ["auto-pair-markdown"],
        }),
      ).toEqual({
        noticesToShow: [],
        enableAutoPairMarkdown: false,
        nextSeenNotices: ["auto-pair-markdown"],
        shouldPersist: false,
      });
    }

    // Only imageSaveDir set: no notice.
    expect(
      planFeatureNoticeMigration({
        ...DEFAULT_SETTINGS,
        welcomeShown: true,
        imageSaveDir: "../images",
        uploadOnInsert: false,
        seenNotices: ["auto-pair-markdown"],
      }),
    ).toEqual({
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: ["auto-pair-markdown"],
      shouldPersist: false,
    });

    // Both set and unseen: shows once and marks seen.
    expect(
      planFeatureNoticeMigration({
        ...DEFAULT_SETTINGS,
        welcomeShown: true,
        imageSaveDir: "../images",
        uploadOnInsert: true,
        seenNotices: ["auto-pair-markdown"],
      }),
    ).toEqual({
      noticesToShow: ["image-save-dir-overrides-upload"],
      enableAutoPairMarkdown: false,
      nextSeenNotices: [
        "auto-pair-markdown",
        "image-save-dir-overrides-upload",
      ],
      shouldPersist: true,
    });

    // Both unseen at once: shows one per launch and only marks the shown notice seen.
    expect(
      planFeatureNoticeMigration({
        ...DEFAULT_SETTINGS,
        welcomeShown: true,
        imageSaveDir: "../images",
        uploadOnInsert: true,
        seenNotices: [],
      }),
    ).toEqual({
      noticesToShow: ["auto-pair-markdown"],
      enableAutoPairMarkdown: true,
      nextSeenNotices: ["auto-pair-markdown"],
      shouldPersist: true,
    });
  });
});

describe("#213 one-time auto-pair migration & banner app integration", () => {
  let app: KalamosApp | null = null;

  beforeEach(() => {
    resetMockState();
    initUiLocale(DEFAULT_UI_LOCALE);
    setupDom();
  });

  afterEach(() => {
    setMockSettingsWriteError(null);
    app?.destroy();
    app = null;
    initUiLocale(DEFAULT_UI_LOCALE);
  });

  it("migrates legacy autoPairMarkdown=false to true once, shows notice, writes seenNotices immediately, and stays silent on relaunch", async () => {
    seedMockSettings({ theme: "melan", autoPairMarkdown: false });
    app = createKalamosApp(document);
    await app.init();

    // Auto-pair is turned on and persisted immediately (before clicking any button).
    expect(app.editor.isAutoPairMarkdown()).toBe(true);
    const persisted = await getSettings();
    expect(persisted.autoPairMarkdown).toBe(true);
    expect(persisted.seenNotices).toContain("auto-pair-markdown");

    // Non-blocking banner is visible with expected copy, ARIA, and controls.
    const banner = document.querySelector<HTMLElement>(
      '[data-testid="feature-notice-banner"]',
    );
    expect(banner?.dataset.visible).toBe("true");
    expect(banner?.getAttribute("role")).toBe("region");
    expect(banner?.getAttribute("aria-label")).toBe("新功能提醒");
    expect(
      document.querySelector('[data-testid="feature-notice-message"]')
        ?.textContent,
    ).toBe(
      "新功能：已開啟 Markdown 符號自動配對。輸入 ` 或 ** 會自動補上結尾；補齊後按 ⌘Z 可以只移除補上的符號。",
    );
    expect(
      document.querySelector('[data-testid="feature-notice-hint"]')
        ?.textContent,
    ).toBe("也可以在 偏好設定 > 編輯器 調整");

    // Clicking "知道了" hides the banner.
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="feature-notice-dismiss"]',
      )
      ?.click();
    expect(banner?.dataset.visible).toBe("false");

    // Second launch: no banner; if user turns feature off, relaunch keeps it off.
    app.editor.setAutoPairMarkdown(false, true);
    await Promise.resolve();
    app.destroy();
    setupDom();
    app = createKalamosApp(document);
    await app.init();

    expect(app.editor.isAutoPairMarkdown()).toBe(false);
    expect((await getSettings()).autoPairMarkdown).toBe(false);
    expect(
      document.querySelector('[data-testid="feature-notice-banner"]'),
    ).toBeNull();
  });

  it("disables autoPairMarkdown when clicking '關閉這個功能', updates status bar, and stays off across relaunches", async () => {
    seedMockSettings({ theme: "papyros", autoPairMarkdown: false });
    app = createKalamosApp(document);
    await app.init();

    const disableBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="feature-notice-disable"]',
    );
    expect(disableBtn?.textContent).toBe("關閉這個功能");
    disableBtn?.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(app.editor.isAutoPairMarkdown()).toBe(false);
    expect(document.getElementById("status")?.textContent).toBe(
      "自動配對 Markdown 符號：關",
    );
    expect(
      document.querySelector<HTMLElement>(
        '[data-testid="feature-notice-banner"]',
      )?.dataset.visible,
    ).toBe("false");
    const saved = await getSettings();
    expect(saved.autoPairMarkdown).toBe(false);
    expect(saved.seenNotices).toContain("auto-pair-markdown");

    // Relaunch stays false and does not show the banner again.
    app.destroy();
    setupDom();
    app = createKalamosApp(document);
    await app.init();

    expect(app.editor.isAutoPairMarkdown()).toBe(false);
    expect(
      document.querySelector('[data-testid="feature-notice-banner"]'),
    ).toBeNull();
  });

  it("opens Preferences > Editor from the banner link and dismisses on Escape inside banner", async () => {
    seedMockSettings({ theme: "nyx", autoPairMarkdown: false });
    app = createKalamosApp(document);
    await app.init();

    document
      .querySelector<HTMLButtonElement>('[data-testid="feature-notice-prefs"]')
      ?.click();
    await new Promise((r) => setTimeout(r, 0));

    const editorPanel = document.querySelector<HTMLElement>(
      '[data-testid="pref-panel-editor"]',
    );
    expect(editorPanel).not.toBeNull();
    expect(editorPanel?.hidden).toBe(false);

    // Close preferences and press Escape inside the notice banner to dismiss it.
    document
      .querySelector<HTMLButtonElement>('[data-testid="pref-close"]')
      ?.click();
    const banner = document.querySelector<HTMLElement>(
      '[data-testid="feature-notice-banner"]',
    );
    banner?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(banner?.dataset.visible).toBe("false");
  });

  it("does not show upgrade banner on fresh install and records seenNotices", async () => {
    seedMockFirstLaunch();
    app = createKalamosApp(document);
    await app.init();

    expect(app.editor.isAutoPairMarkdown()).toBe(true);
    expect(
      document.querySelector('[data-testid="feature-notice-banner"]'),
    ).toBeNull();
    const saved = await getSettings();
    expect(saved.autoPairMarkdown).toBe(true);
    expect(saved.seenNotices).toContain("auto-pair-markdown");
    expect(saved.welcomeShown).toBe(true);
  });

  it("renders English copy cleanly and survives malformed seenNotices or settings write failure", async () => {
    initUiLocale("en");
    seedMockSettings({
      theme: "melan",
      autoPairMarkdown: false,
      seenNotices: "not-an-array" as unknown as string[],
    });
    setMockSettingsWriteError(new Error("disk full"));

    app = createKalamosApp(document);
    await expect(app.init()).resolves.toBeUndefined();

    expect(app.editor.isAutoPairMarkdown()).toBe(true);
    expect(
      document.querySelector('[data-testid="feature-notice-message"]')
        ?.textContent,
    ).toContain("New feature: Markdown symbol auto-pairing is now on.");
    expect(
      document.querySelector('[data-testid="feature-notice-dismiss"]')
        ?.textContent,
    ).toBe("Got It");
    expect(
      document.querySelector('[data-testid="feature-notice-disable"]')
        ?.textContent,
    ).toBe("Turn Off");
  });

  it("#253 shows one-time image-save-dir-overrides-upload notice when both settings are active, keeps uploadOnInsert intact, and stays silent on relaunch", async () => {
    seedMockSettings({
      theme: "papyros",
      imageSaveDir: "../images",
      uploadOnInsert: true,
      seenNotices: ["auto-pair-markdown"],
    });
    app = createKalamosApp(document);
    await app.init();

    const banner = document.querySelector<HTMLElement>(
      '[data-testid="feature-notice-banner"]',
    );
    expect(banner?.dataset.visible).toBe("true");
    expect(banner?.dataset.noticeId).toBe("image-save-dir-overrides-upload");
    expect(
      document.querySelector('[data-testid="feature-notice-message"]')
        ?.textContent,
    ).toContain("貼上圖片存放資料夾");
    expect(
      document.querySelector<HTMLButtonElement>(
        '[data-testid="feature-notice-disable"]',
      )?.hidden,
    ).toBe(true);

    // Persisted immediately and uploadOnInsert is NOT modified.
    const saved = await getSettings();
    expect(saved.uploadOnInsert).toBe(true);
    expect(saved.imageSaveDir).toBe("../images");
    expect(saved.seenNotices).toContain("image-save-dir-overrides-upload");

    // Link opens Preferences > Images with the hint visible and checkbox checked.
    document
      .querySelector<HTMLButtonElement>('[data-testid="feature-notice-prefs"]')
      ?.click();
    await new Promise((r) => setTimeout(r, 0));
    const imagesPanel = document.querySelector<HTMLElement>(
      '[data-testid="pref-panel-images"]',
    );
    expect(imagesPanel?.hidden).toBe(false);
    expect(
      document.querySelector<HTMLInputElement>(
        '[data-testid="pref-upload-on-insert"]',
      )?.checked,
    ).toBe(true);
    expect(
      document.querySelector<HTMLElement>(
        '[data-testid="pref-upload-on-insert-hint"]',
      )?.hidden,
    ).toBe(false);

    // Relaunch stays silent.
    app.destroy();
    setupDom();
    app = createKalamosApp(document);
    await app.init();
    expect(
      document.querySelector('[data-testid="feature-notice-banner"]'),
    ).toBeNull();
  });
});
