import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale, t, type UiLocale } from "../i18n";
import {
  createPreferences,
  type PreferencesHost,
  type PreferencesValues,
} from "./preferences";

function makeValues(
  overrides: Partial<PreferencesValues> = {},
): PreferencesValues {
  return {
    uiLocale: "zh-TW",
    startupBehavior: "restoreFolder",
    autoSave: true,
    autoCheckUpdates: true,
    historyEnabled: true,
    historyMaxVersions: 50,
    historyMaxTotalMb: 200,
    fontSize: 17,
    contentWidth: 720,
    autoPairBrackets: true,
    autoPairMarkdown: true,
    smartPaste: true,
    slashMenu: true,
    codeLineNumbers: false,
    mathAutoNumber: false,
    theme: "papyros",
    systemDarkTheme: "melan",
    imageRootDir: null,
    uploadOnInsert: false,
    uploadCommand: null,
    uploadArgs: [],
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("preferences language notice", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    initUiLocale(DEFAULT_UI_LOCALE);
    vi.restoreAllMocks();
  });

  it("keeps the save error notice across subsequent sync() calls until cleared", async () => {
    const values = makeValues();
    let shouldFail = true;
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange: () => {},
      saveUiLocale: async (locale: UiLocale) => {
        if (shouldFail) throw new Error("disk full");
        values.uiLocale = locale;
      },
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("general");
      const select = document.querySelector<HTMLSelectElement>(
        '[data-testid="pref-language"]',
      )!;
      const notice = document.querySelector<HTMLElement>(
        "#k-pref-language-notice",
      )!;
      const dialog = document.querySelector<HTMLDialogElement>(
        "dialog.k-pref-restart",
      )!;
      dialog.showModal = vi.fn();

      select.value = "en";
      select.dispatchEvent(new Event("change"));
      await flushMicrotasks();

      expect(select.value).toBe("zh-TW");
      expect(notice.textContent).toBe(t("prefs.languageSaveError"));

      // A follow-up sync (e.g. from scheduleMenuSync after refresh or another control)
      // must not wipe the save failure notice.
      prefs.sync();
      expect(select.value).toBe("zh-TW");
      expect(notice.textContent).toBe(t("prefs.languageSaveError"));

      // Succeeding on retry replaces the error with the restart hint.
      shouldFail = false;
      select.value = "en";
      select.dispatchEvent(new Event("change"));
      await flushMicrotasks();

      expect(select.value).toBe("en");
      expect(notice.textContent).toBe(t("prefs.languageOnRestart"));
      expect(dialog.showModal).toHaveBeenCalledTimes(1);

      // Closing and reopening starts with a clean notice state.
      prefs.close();
      await prefs.open("general");
      const reopenedNotice = document.querySelector<HTMLElement>(
        "#k-pref-language-notice",
      )!;
      expect(reopenedNotice.textContent).toBe(t("prefs.languageOnRestart"));
    } finally {
      prefs.destroy();
    }
  });

  it("keeps the restart failure notice across subsequent sync() calls", async () => {
    const values = makeValues({ uiLocale: "en" });
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange: () => {},
      saveUiLocale: async (locale: UiLocale) => {
        values.uiLocale = locale;
      },
      restartApp: async () => {
        throw new Error("restart failed");
      },
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("general");
      const select = document.querySelector<HTMLSelectElement>(
        '[data-testid="pref-language"]',
      )!;
      const notice = document.querySelector<HTMLElement>(
        "#k-pref-language-notice",
      )!;
      const prompt = document.querySelector<HTMLDialogElement>(
        "dialog.k-pref-restart",
      )!;

      prompt.returnValue = "restart";
      prompt.dispatchEvent(new Event("close"));
      await flushMicrotasks();

      expect(notice.textContent).toBe(t("prefs.restartFailed"));

      prefs.sync();
      expect(notice.textContent).toBe(t("prefs.restartFailed"));

      // Changing the language back clears the restart error.
      select.value = "zh-TW";
      select.dispatchEvent(new Event("change"));
      await flushMicrotasks();

      expect(select.value).toBe("zh-TW");
      expect(notice.textContent).toBe("");
    } finally {
      prefs.destroy();
    }
  });

  it("does not overwrite the select while saveUiLocale is in flight", async () => {
    const values = makeValues();
    let resolveSave!: () => void;
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange: () => {},
      saveUiLocale: (locale: UiLocale) =>
        new Promise<void>((resolve) => {
          resolveSave = () => {
            values.uiLocale = locale;
            resolve();
          };
        }),
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("general");
      const select = document.querySelector<HTMLSelectElement>(
        '[data-testid="pref-language"]',
      )!;
      const dialog = document.querySelector<HTMLDialogElement>(
        "dialog.k-pref-restart",
      )!;
      dialog.showModal = vi.fn();

      select.value = "en";
      select.dispatchEvent(new Event("change"));
      expect(select.disabled).toBe(true);

      prefs.sync();
      expect(select.value).toBe("en");

      resolveSave();
      await flushMicrotasks();

      expect(select.disabled).toBe(false);
      expect(select.value).toBe("en");
    } finally {
      prefs.destroy();
    }
  });

  it("lets the user choose Melan or Nyx for the system dark theme in Appearance", async () => {
    const values = makeValues({ theme: "system", systemDarkTheme: "melan" });
    const applyChange = vi.fn();
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [
        { id: "system", label: "跟隨系統" },
        { id: "papyros", label: "Papyros（莎草紙）" },
        { id: "melan", label: "Melan（墨）" },
        { id: "nyx", label: "Nyx（夜）" },
      ],
      applyChange,
      saveUiLocale: async () => {},
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("appearance");
      const darkSelect = document.querySelector<HTMLSelectElement>(
        '[data-testid="pref-system-dark-theme"]',
      )!;
      expect(darkSelect).not.toBeNull();
      expect(darkSelect.value).toBe("melan");
      expect(Array.from(darkSelect.options).map((o) => o.value)).toEqual([
        "melan",
        "nyx",
      ]);

      darkSelect.value = "nyx";
      darkSelect.dispatchEvent(new Event("change"));
      expect(applyChange).toHaveBeenCalledWith({ systemDarkTheme: "nyx" });
    } finally {
      prefs.destroy();
    }
  });

  it("lets the user toggle local history, adjust retention limits, and clear history", async () => {
    const values = makeValues({
      historyEnabled: true,
      historyMaxVersions: 50,
      historyMaxTotalMb: 200,
    });
    const applyChange = vi.fn((patch) => {
      Object.assign(values, patch);
    });
    const clearAllHistory = vi.fn(async () => {});
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange,
      saveUiLocale: async () => {},
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      openThemesDir: async () => null,
      getHistoryStats: async () => ({
        totalBytes: 2048,
        totalVersions: 3,
        fileCount: 1,
      }),
      clearAllHistory,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("general");
      await flushMicrotasks();

      const enabled = document.querySelector<HTMLInputElement>(
        '[data-testid="pref-history-enabled"]',
      )!;
      const maxVersions = document.querySelector<HTMLInputElement>(
        '[data-testid="pref-history-max-versions"]',
      )!;
      const maxMb = document.querySelector<HTMLInputElement>(
        '[data-testid="pref-history-max-mb"]',
      )!;
      const notice = document.querySelector<HTMLElement>(
        '[data-testid="pref-history-notice"]',
      )!;
      const dialog = document.querySelector<HTMLDialogElement>(
        '[data-testid="pref-history-clear-dialog"]',
      )!;
      dialog.showModal = vi.fn();

      expect(enabled.checked).toBe(true);
      expect(maxVersions.value).toBe("50");
      expect(maxMb.value).toBe("200");
      expect(notice.textContent).toContain("2.0 KB");

      maxVersions.value = "25";
      maxVersions.dispatchEvent(new Event("change"));
      expect(applyChange).toHaveBeenCalledWith({ historyMaxVersions: 25 });

      maxMb.value = "120";
      maxMb.dispatchEvent(new Event("change"));
      expect(applyChange).toHaveBeenCalledWith({ historyMaxTotalMb: 120 });

      enabled.checked = false;
      enabled.dispatchEvent(new Event("change"));
      expect(applyChange).toHaveBeenCalledWith({ historyEnabled: false });
      prefs.sync();
      expect(maxVersions.disabled).toBe(true);
      expect(maxMb.disabled).toBe(true);

      // Clear all history via confirmation dialog
      const clearBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="pref-history-clear"]',
      )!;
      clearBtn.click();
      expect(dialog.showModal).toHaveBeenCalledTimes(1);

      dialog.returnValue = "clear";
      dialog.dispatchEvent(new Event("close"));
      await flushMicrotasks();

      expect(clearAllHistory).toHaveBeenCalledTimes(1);
      expect(notice.textContent).toBe(t("prefs.historyCleared"));
    } finally {
      prefs.destroy();
    }
  });

  it("shows the auto-pair undo hint in Editor preferences (#209)", async () => {
    const values = makeValues({ autoPairMarkdown: false });
    const applyChange = vi.fn();
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange,
      saveUiLocale: async () => {},
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("editor");
      const panel = document.querySelector<HTMLElement>(
        '[data-testid="pref-panel-editor"]',
      )!;
      expect(panel.textContent).toContain("按 ⌘Z 可以只移除自動補上的符號");
      const mdCheckbox = panel.querySelector<HTMLInputElement>(
        '[data-testid="pref-auto-pair-markdown"]',
      )!;
      expect(mdCheckbox.checked).toBe(false);
      mdCheckbox.checked = true;
      mdCheckbox.dispatchEvent(new Event("change"));
      expect(applyChange).toHaveBeenCalledWith({ autoPairMarkdown: true });
    } finally {
      prefs.destroy();
    }
  });

  it("shows Ctrl+Z in the auto-pair undo hint on Windows for both zh-TW and en (#209)", async () => {
    const originalUa = navigator.userAgent;
    const originalPlatform = navigator.platform;
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0",
      configurable: true,
    });
    Object.defineProperty(navigator, "platform", {
      value: "Win32",
      configurable: true,
    });
    vi.resetModules();
    try {
      const winI18n = await import("../i18n");
      const { createPreferences: createWinPrefs } = await import(
        "./preferences"
      );
      const values = makeValues({ autoPairMarkdown: false });
      const host: PreferencesHost = {
        getValues: () => ({ ...values }),
        getThemes: () => [{ id: "papyros", label: "Papyros" }],
        applyChange: () => {},
        saveUiLocale: async () => {},
        restartApp: async () => {},
        pickImageRootDir: async () => null,
        clearImageRootDir: async () => null,
        openThemesDir: async () => null,
      };

      winI18n.initUiLocale("zh-TW");
      const prefsZh = createWinPrefs(host, document);
      try {
        await prefsZh.open("editor");
        const panel = document.querySelector<HTMLElement>(
          '[data-testid="pref-panel-editor"]',
        )!;
        expect(panel.textContent).toContain(
          "按 Ctrl+Z 可以只移除自動補上的符號。",
        );
        expect(panel.textContent).not.toContain("⌘");
      } finally {
        prefsZh.destroy();
      }

      winI18n.initUiLocale("en");
      const prefsEn = createWinPrefs(host, document);
      try {
        await prefsEn.open("editor");
        const panel = document.querySelector<HTMLElement>(
          '[data-testid="pref-panel-editor"]',
        )!;
        expect(panel.textContent).toContain(
          "Press Ctrl+Z to remove only the auto-inserted closing symbol.",
        );
        expect(panel.textContent).not.toContain("⌘");
      } finally {
        prefsEn.destroy();
      }
    } finally {
      Object.defineProperty(navigator, "userAgent", {
        value: originalUa,
        configurable: true,
      });
      Object.defineProperty(navigator, "platform", {
        value: originalPlatform,
        configurable: true,
      });
      vi.resetModules();
    }
  });
});

describe("syncNumberInput", () => {
  it("updates an unfocused number input", async () => {
    const { syncNumberInput } = await import("./preferences");
    const input = document.createElement("input");
    input.type = "number";
    document.body.append(input);
    syncNumberInput(input, 200);
    expect(input.value).toBe("200");
    input.remove();
  });

  it("keeps the value the user is typing in a focused input", async () => {
    const { syncNumberInput } = await import("./preferences");
    const input = document.createElement("input");
    input.type = "number";
    document.body.append(input);
    input.focus();
    input.value = "150";
    syncNumberInput(input, 200);
    expect(input.value).toBe("150");
    input.remove();
  });
});

describe("preferences imageSaveDir (#248)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    initUiLocale(DEFAULT_UI_LOCALE);
    vi.restoreAllMocks();
  });

  it("saves via Enter/blur, respects IME, shows validation errors across sync, picks folder, and resets", async () => {
    const values = makeValues({ imageSaveDir: "" });
    const setImageSaveDir = vi.fn(async (raw: string) => {
      if (raw.includes("bad") || raw.includes("\0")) {
        throw {
          kind: "InvalidPath",
          message: "Image save folder points to a file",
        };
      }
      values.imageSaveDir = raw.trim();
    });
    const pickImageSaveDir = vi.fn(async () => {
      values.imageSaveDir = "/tmp/kalamos-test/site/images";
      return true;
    });
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange: () => {},
      saveUiLocale: async () => {},
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      setImageSaveDir,
      pickImageSaveDir,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("images");
      const input = document.querySelector<HTMLInputElement>(
        '[data-testid="pref-image-save-dir"]',
      )!;
      const pickBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="pref-image-save-dir-pick"]',
      )!;
      const resetBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="pref-image-save-dir-reset"]',
      )!;
      const errorEl = document.querySelector<HTMLElement>(
        '[data-testid="pref-image-save-dir-error"]',
      )!;

      expect(input.value).toBe("");
      expect(resetBtn.disabled).toBe(true);
      expect(errorEl.hidden).toBe(true);

      // IME composition Enter must NOT submit.
      input.focus();
      input.value = "../圖片";
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("compositionstart"));
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await flushMicrotasks();
      expect(setImageSaveDir).not.toHaveBeenCalled();

      // Confirming composition then pressing Enter saves the value.
      input.dispatchEvent(new Event("compositionend"));
      input.value = "../images";
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await flushMicrotasks();
      expect(setImageSaveDir).toHaveBeenCalledWith("../images");
      expect(values.imageSaveDir).toBe("../images");
      expect(resetBtn.disabled).toBe(false);
      expect(errorEl.hidden).toBe(true);

      // Invalid value displays inline error and survives subsequent sync().
      input.value = "/tmp/kalamos-test/bad";
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await flushMicrotasks();
      expect(errorEl.hidden).toBe(false);
      expect(errorEl.textContent).toContain(
        "Image save folder points to a file",
      );
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(values.imageSaveDir).toBe("../images");

      prefs.sync();
      expect(errorEl.hidden).toBe(false);
      expect(input.value).toBe("/tmp/kalamos-test/bad");

      // Picking a folder clears the error and updates the input.
      pickBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      pickBtn.click();
      await flushMicrotasks();
      expect(pickImageSaveDir).toHaveBeenCalledTimes(1);
      expect(errorEl.hidden).toBe(true);
      expect(input.value).toBe("/tmp/kalamos-test/site/images");

      // Resetting clears the setting to empty and disables reset.
      resetBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      resetBtn.click();
      await flushMicrotasks();
      expect(values.imageSaveDir).toBe("");
      expect(input.value).toBe("");
      expect(resetBtn.disabled).toBe(true);
      expect(errorEl.hidden).toBe(true);
    } finally {
      prefs.destroy();
    }
  });

  it("#253 shows overridden hint under When to upload only when both imageSaveDir and uploadOnInsert are set, without changing the checkbox", async () => {
    const values = makeValues({
      imageSaveDir: "../images",
      uploadOnInsert: true,
    });
    const applyChange = vi.fn((patch: Partial<PreferencesValues>) => {
      Object.assign(values, patch);
    });
    const setImageSaveDir = vi.fn(async (raw: string) => {
      values.imageSaveDir = raw.trim();
    });
    const host: PreferencesHost = {
      getValues: () => ({ ...values }),
      getThemes: () => [{ id: "papyros", label: "Papyros" }],
      applyChange,
      saveUiLocale: async () => {},
      restartApp: async () => {},
      pickImageRootDir: async () => null,
      clearImageRootDir: async () => null,
      setImageSaveDir,
      openThemesDir: async () => null,
    };

    const prefs = createPreferences(host, document);
    try {
      await prefs.open("images");
      const uploadCheck = document.querySelector<HTMLInputElement>(
        '[data-testid="pref-upload-on-insert"]',
      )!;
      const uploadHint = document.querySelector<HTMLElement>(
        '[data-testid="pref-upload-on-insert-hint"]',
      )!;
      const saveInput = document.querySelector<HTMLInputElement>(
        '[data-testid="pref-image-save-dir"]',
      )!;

      // Both set: checkbox stays checked and hint is shown.
      expect(uploadCheck.checked).toBe(true);
      expect(uploadHint.hidden).toBe(false);
      expect(uploadHint.textContent).toBe(
        "已設定「貼上圖片存放資料夾」時，貼上的圖片會存到該資料夾並以相對路徑連結，不會自動上傳。",
      );

      // Unchecking uploadOnInsert hides the hint.
      uploadCheck.checked = false;
      uploadCheck.dispatchEvent(new Event("change"));
      expect(values.uploadOnInsert).toBe(false);
      expect(uploadHint.hidden).toBe(true);

      // Re-checking uploadOnInsert shows the hint again.
      uploadCheck.checked = true;
      uploadCheck.dispatchEvent(new Event("change"));
      expect(values.uploadOnInsert).toBe(true);
      expect(uploadHint.hidden).toBe(false);

      // Clearing imageSaveDir hides the hint while keeping uploadOnInsert checked.
      saveInput.value = "";
      saveInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await flushMicrotasks();
      expect(values.imageSaveDir).toBe("");
      expect(uploadCheck.checked).toBe(true);
      expect(uploadHint.hidden).toBe(true);
    } finally {
      prefs.destroy();
    }
  });
});
