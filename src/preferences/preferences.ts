import "./preferences.css";

import { formatBytes } from "../history/diff";
import {
  getUiLocale,
  normalizeUiLocale,
  t,
  UI_LOCALES,
  type UiLocale,
} from "../i18n";
import { createImeGuard, isImeKey } from "../ime";
import {
  formatErrorMessage,
  type HistoryStats,
  type StartupBehavior,
  type SystemDarkTheme,
} from "../ipc";
import { actionShortcut } from "../menu/menu-dispatch";
import { IS_WINDOWS, shortcutLabel, toNativePath } from "../platform";

/**
 * #74 偏好設定 (Cmd+,): an in-app modal. Every control applies its change at
 * once through the host (which also writes settings.json); there is no
 * "apply" button. Built with textContent only (no HTML strings).
 */

/** Sets a number input's value unless it currently has keyboard focus. */
export function syncNumberInput(input: HTMLInputElement, value: number): void {
  if (input.ownerDocument.activeElement === input) return;
  input.value = String(value);
}

export type PreferencesTab = "general" | "editor" | "appearance" | "images";

const PREFERENCES_TABS: PreferencesTab[] = [
  "general",
  "editor",
  "appearance",
  "images",
];

const LANGUAGE_NAMES: Record<UiLocale, string> = {
  "zh-TW": "繁體中文",
  en: "English",
};

export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 28;
export const CONTENT_WIDTH_MIN = 480;
export const CONTENT_WIDTH_MAX = 1400;
export const CONTENT_WIDTH_STEP = 20;
export const HISTORY_MAX_VERSIONS_MIN = 1;
export const HISTORY_MAX_VERSIONS_MAX = 500;
export const HISTORY_MAX_TOTAL_MB_MIN = 10;
export const HISTORY_MAX_TOTAL_MB_MAX = 2048;

export interface PreferencesValues {
  uiLocale: UiLocale;
  startupBehavior: StartupBehavior;
  autoSave: boolean;
  autoCheckUpdates: boolean;
  historyEnabled: boolean;
  historyMaxVersions: number;
  historyMaxTotalMb: number;
  fontSize: number;
  contentWidth: number;
  autoPairBrackets: boolean;
  autoPairMarkdown: boolean;
  smartPaste: boolean;
  slashMenu: boolean;
  codeLineNumbers: boolean;
  mathAutoNumber: boolean;
  theme: string;
  systemDarkTheme: SystemDarkTheme;
  imageRootDir: string | null;
  imageSaveDir?: string;
  templatesDir?: string | null;
  uploadOnInsert: boolean;
  uploadCommand: string | null;
  uploadArgs: string[];
}

/** Values the modal can change directly (the image root and upload program have their own flows). */
export type PreferencesPatch = Partial<
  Pick<
    PreferencesValues,
    | "startupBehavior"
    | "autoSave"
    | "autoCheckUpdates"
    | "historyEnabled"
    | "historyMaxVersions"
    | "historyMaxTotalMb"
    | "fontSize"
    | "contentWidth"
    | "autoPairBrackets"
    | "autoPairMarkdown"
    | "smartPaste"
    | "slashMenu"
    | "codeLineNumbers"
    | "mathAutoNumber"
    | "theme"
    | "systemDarkTheme"
    | "uploadOnInsert"
  >
>;

export interface PreferencesHost {
  getValues: () => PreferencesValues;
  getThemes: () => Array<{ id: string; label: string }>;
  /** Reload theme list / upload settings before the modal is shown. */
  refresh?: () => Promise<void>;
  applyChange: (patch: PreferencesPatch) => void | Promise<void>;
  saveUiLocale: (locale: UiLocale) => Promise<void>;
  restartApp: () => Promise<void>;
  pickImageRootDir: () => Promise<unknown>;
  clearImageRootDir: () => Promise<unknown>;
  setImageSaveDir?: (path: string) => Promise<void>;
  pickImageSaveDir?: () => Promise<unknown>;
  openThemesDir: () => Promise<unknown>;
  pickTemplatesDir?: () => Promise<unknown>;
  clearTemplatesDir?: () => Promise<unknown>;
  openTemplatesDir?: () => Promise<unknown>;
  getHistoryStats?: () => Promise<HistoryStats>;
  clearAllHistory?: () => Promise<void>;
}

export interface PreferencesController {
  open: (tab?: PreferencesTab) => Promise<void>;
  close: () => void;
  isOpen: () => boolean;
  getTab: () => PreferencesTab;
  /** Re-read the host values into the controls (state changed elsewhere). */
  sync: () => void;
  destroy: () => void;
}

export function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return 17;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(value)));
}

export function clampContentWidth(value: number): number {
  if (!Number.isFinite(value)) return 720;
  const stepped = Math.round(value / CONTENT_WIDTH_STEP) * CONTENT_WIDTH_STEP;
  return Math.min(CONTENT_WIDTH_MAX, Math.max(CONTENT_WIDTH_MIN, stepped));
}

export function clampHistoryMaxVersions(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.min(
    HISTORY_MAX_VERSIONS_MAX,
    Math.max(HISTORY_MAX_VERSIONS_MIN, Math.round(value)),
  );
}

export function clampHistoryMaxTotalMb(value: number): number {
  if (!Number.isFinite(value)) return 200;
  return Math.min(
    HISTORY_MAX_TOTAL_MB_MAX,
    Math.max(HISTORY_MAX_TOTAL_MB_MIN, Math.round(value)),
  );
}

export function createPreferences(
  host: PreferencesHost,
  doc: Document = document,
): PreferencesController {
  let backdrop: HTMLElement | null = null;
  let currentTab: PreferencesTab = "general";
  let previousFocus: HTMLElement | null = null;
  const syncers: Array<(v: PreferencesValues) => void> = [];

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function row(
    label: string,
    control: HTMLElement,
    hint?: string | HTMLElement,
  ): HTMLElement {
    const wrap = el("div", "k-pref-row");
    const labelEl = el("label", "k-pref-label", label);
    if (control.id) labelEl.htmlFor = control.id;
    const body = el("div", "k-pref-control");
    body.append(control);
    if (hint)
      body.append(
        typeof hint === "string" ? el("div", "k-pref-hint", hint) : hint,
      );
    wrap.append(labelEl, body);
    return wrap;
  }

  function checkbox(
    key:
      | "autoSave"
      | "autoCheckUpdates"
      | "historyEnabled"
      | "autoPairBrackets"
      | "autoPairMarkdown"
      | "smartPaste"
      | "slashMenu"
      | "codeLineNumbers"
      | "mathAutoNumber"
      | "uploadOnInsert",
    text: string,
    testId: string,
  ): HTMLElement {
    const wrap = el("label", "k-pref-check");
    const input = el("input");
    input.type = "checkbox";
    input.dataset.testid = testId;
    input.addEventListener("change", () => {
      void host.applyChange({ [key]: input.checked } as PreferencesPatch);
    });
    syncers.push((v) => {
      input.checked = Boolean(v[key]);
    });
    wrap.append(input, el("span", undefined, text));
    return wrap;
  }

  function slider(
    key: "fontSize" | "contentWidth",
    min: number,
    max: number,
    step: number,
    clamp: (n: number) => number,
    testId: string,
  ): HTMLElement {
    const wrap = el("div", "k-pref-slider");
    const input = el("input");
    input.type = "range";
    input.id = `k-pref-${key}`;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.dataset.testid = testId;
    const out = el("output", "k-pref-value");
    out.dataset.testid = `${testId}-value`;
    const show = (n: number) => {
      out.textContent = `${n} px`;
    };
    input.addEventListener("input", () => {
      const n = clamp(Number(input.value));
      show(n);
      void host.applyChange({ [key]: n } as PreferencesPatch);
    });
    syncers.push((v) => {
      input.value = String(v[key]);
      show(v[key]);
    });
    wrap.append(input, out);
    return wrap;
  }

  function buildLanguageRow(): HTMLElement {
    const select = el("select");
    select.id = "k-pref-language";
    select.dataset.testid = "pref-language";
    for (const locale of UI_LOCALES) {
      const opt = el("option", undefined, LANGUAGE_NAMES[locale]);
      opt.value = locale;
      opt.lang = locale;
      select.append(opt);
    }
    const notice = el("div", "k-pref-hint");
    notice.id = "k-pref-language-notice";
    notice.setAttribute("role", "status");
    select.setAttribute("aria-describedby", notice.id);
    let errorNotice: string | null = null;
    let lastSyncedLocale: UiLocale | null = null;
    const updateNotice = (locale: UiLocale): void => {
      notice.textContent =
        errorNotice ??
        (locale === getUiLocale() ? "" : t("prefs.languageOnRestart"));
    };
    const prompt = el("dialog", "k-pref-restart");
    const title = el("h1", undefined, t("prefs.restartQuestion"));
    title.id = "k-pref-restart-title";
    prompt.setAttribute("aria-labelledby", title.id);
    const actions = el("form");
    actions.method = "dialog";
    const later = el("button", "k-pref-button", t("prefs.restartLater"));
    later.value = "later";
    later.autofocus = true;
    const now = el("button", "k-pref-button", t("prefs.restartNow"));
    now.value = "restart";
    actions.append(later, now);
    prompt.append(title, actions);
    prompt.addEventListener("keydown", (event) => event.stopPropagation());
    prompt.addEventListener("close", async () => {
      const confirmed = prompt.returnValue === "restart";
      prompt.returnValue = "";
      if (!confirmed || !prompt.isConnected) return;
      select.disabled = true;
      errorNotice = null;
      try {
        await host.restartApp();
        updateNotice(host.getValues().uiLocale);
      } catch {
        errorNotice = t("prefs.restartFailed");
        updateNotice(host.getValues().uiLocale);
      } finally {
        select.disabled = false;
      }
    });
    syncers.push((values) => {
      if (select.disabled) return;
      if (lastSyncedLocale !== null && values.uiLocale !== lastSyncedLocale) {
        errorNotice = null;
      }
      lastSyncedLocale = values.uiLocale;
      select.value = values.uiLocale;
      updateNotice(values.uiLocale);
    });
    select.addEventListener("change", async () => {
      select.disabled = true;
      errorNotice = null;
      try {
        await host.saveUiLocale(normalizeUiLocale(select.value));
        const saved = host.getValues().uiLocale;
        lastSyncedLocale = saved;
        select.value = saved;
        updateNotice(saved);
      } catch {
        const saved = host.getValues().uiLocale;
        lastSyncedLocale = saved;
        select.value = saved;
        errorNotice = t("prefs.languageSaveError");
        updateNotice(saved);
        return;
      } finally {
        select.disabled = false;
      }
      if (prompt.isConnected && host.getValues().uiLocale !== getUiLocale()) {
        prompt.showModal();
      }
    });
    const field = row(t("prefs.language"), select, notice);
    field.append(prompt);
    return field;
  }

  let refreshHistoryUsage: (() => Promise<void>) | null = null;

  function buildHistoryRow(): HTMLElement {
    const stack = el("div", "k-pref-stack");
    const enabledToggle = checkbox(
      "historyEnabled",
      t("prefs.historyEnabled"),
      "pref-history-enabled",
    );

    const limits = el("div", "k-pref-history-limits");

    const maxVersionsLabel = el("label", "k-pref-number-field");
    maxVersionsLabel.append(
      el("span", undefined, t("prefs.historyMaxVersions")),
    );
    const maxVersionsInput = el("input", "k-pref-number");
    maxVersionsInput.type = "number";
    maxVersionsInput.min = String(HISTORY_MAX_VERSIONS_MIN);
    maxVersionsInput.max = String(HISTORY_MAX_VERSIONS_MAX);
    maxVersionsInput.step = "1";
    maxVersionsInput.dataset.testid = "pref-history-max-versions";
    maxVersionsInput.addEventListener("change", () => {
      const clamped = clampHistoryMaxVersions(Number(maxVersionsInput.value));
      maxVersionsInput.value = String(clamped);
      void host.applyChange({ historyMaxVersions: clamped });
    });
    maxVersionsLabel.append(maxVersionsInput);

    const maxMbLabel = el("label", "k-pref-number-field");
    maxMbLabel.append(el("span", undefined, t("prefs.historyMaxTotalMb")));
    const maxMbInput = el("input", "k-pref-number");
    maxMbInput.type = "number";
    maxMbInput.min = String(HISTORY_MAX_TOTAL_MB_MIN);
    maxMbInput.max = String(HISTORY_MAX_TOTAL_MB_MAX);
    maxMbInput.step = "10";
    maxMbInput.dataset.testid = "pref-history-max-mb";
    maxMbInput.addEventListener("change", () => {
      const clamped = clampHistoryMaxTotalMb(Number(maxMbInput.value));
      maxMbInput.value = String(clamped);
      void host.applyChange({ historyMaxTotalMb: clamped });
    });
    maxMbLabel.append(maxMbInput);

    limits.append(maxVersionsLabel, maxMbLabel);

    const clearRow = el("div", "k-pref-inline");
    const clearBtn = el("button", "k-pref-button", t("prefs.historyClear"));
    clearBtn.type = "button";
    clearBtn.dataset.testid = "pref-history-clear";
    const usageNotice = el("span", "k-pref-hint");
    usageNotice.dataset.testid = "pref-history-notice";
    usageNotice.setAttribute("aria-live", "polite");
    clearRow.append(clearBtn, usageNotice);

    const confirmDialog = el("dialog", "k-pref-restart");
    confirmDialog.dataset.testid = "pref-history-clear-dialog";
    const confirmTitle = el("h1", undefined, t("prefs.historyClearQuestion"));
    confirmTitle.id = "k-pref-history-clear-title";
    confirmDialog.setAttribute("aria-labelledby", confirmTitle.id);
    const confirmForm = el("form");
    confirmForm.method = "dialog";
    const cancelBtn = el("button", "k-pref-button", t("dialog.cancel"));
    cancelBtn.value = "cancel";
    cancelBtn.dataset.testid = "pref-history-clear-cancel";
    cancelBtn.autofocus = true;
    const confirmBtn = el(
      "button",
      "k-pref-button",
      t("prefs.historyClearConfirm"),
    );
    confirmBtn.value = "clear";
    confirmBtn.dataset.testid = "pref-history-clear-confirm";
    confirmForm.append(cancelBtn, confirmBtn);
    confirmDialog.append(confirmTitle, confirmForm);
    confirmDialog.addEventListener("keydown", (event) =>
      event.stopPropagation(),
    );

    let customNotice: string | null = null;
    let lastStats: HistoryStats | null = null;
    const renderNotice = () => {
      if (customNotice !== null) {
        usageNotice.textContent = customNotice;
        return;
      }
      if (!lastStats) {
        usageNotice.textContent = "";
        return;
      }
      if (lastStats.totalVersions === 0) {
        usageNotice.textContent = t("prefs.historyUsageEmpty");
      } else {
        usageNotice.textContent = t(
          lastStats.totalVersions === 1
            ? "prefs.historyUsageOne"
            : "prefs.historyUsage",
          {
            size: formatBytes(lastStats.totalBytes),
            versions: lastStats.totalVersions,
          },
        );
      }
    };

    refreshHistoryUsage = async () => {
      if (!host.getHistoryStats) return;
      try {
        lastStats = await host.getHistoryStats();
        customNotice = null;
        renderNotice();
      } catch {
        // Keep previous notice if stats cannot be read.
      }
    };

    const runClear = async () => {
      if (!host.clearAllHistory) return;
      clearBtn.disabled = true;
      try {
        await host.clearAllHistory();
        lastStats = { totalBytes: 0, totalVersions: 0, fileCount: 0 };
        customNotice = t("prefs.historyCleared");
        renderNotice();
      } catch {
        customNotice = t("prefs.historyClearError");
        renderNotice();
      } finally {
        clearBtn.disabled = false;
      }
    };

    confirmDialog.addEventListener("close", () => {
      const confirmed = confirmDialog.returnValue === "clear";
      confirmDialog.returnValue = "";
      if (confirmed && confirmDialog.isConnected) {
        void runClear();
      }
    });

    clearBtn.addEventListener("click", () => {
      if (!host.clearAllHistory) return;
      if (typeof confirmDialog.showModal === "function") {
        confirmDialog.showModal();
      } else {
        void runClear();
      }
    });

    syncers.push((v) => {
      // Do not overwrite a field the user is editing: saving one field
      // re-syncs all of them, which used to revert a value typed into the
      // other field before its change event fired.
      syncNumberInput(maxVersionsInput, v.historyMaxVersions);
      syncNumberInput(maxMbInput, v.historyMaxTotalMb);
      maxVersionsInput.disabled = !v.historyEnabled;
      maxMbInput.disabled = !v.historyEnabled;
    });

    stack.append(enabledToggle, limits, clearRow);
    const field = row(
      t("prefs.history"),
      stack,
      shortcutLabel(t("prefs.historyHint")),
    );
    field.append(confirmDialog);
    return field;
  }

  function buildTemplatesRow(): HTMLElement {
    const stack = el("div", "k-pref-stack");
    const pathEl = el("code", "k-pref-path");
    pathEl.dataset.testid = "pref-templates-dir";

    const actions = el("div", "k-pref-inline");
    const pick = el("button", "k-pref-button", t("prefs.choose"));
    pick.type = "button";
    pick.dataset.testid = "pref-templates-dir-pick";
    pick.addEventListener("click", () => {
      void host.pickTemplatesDir?.().then(sync);
    });

    const reset = el("button", "k-pref-button", t("prefs.resetDefault"));
    reset.type = "button";
    reset.dataset.testid = "pref-templates-dir-reset";
    reset.addEventListener("click", () => {
      void host.clearTemplatesDir?.().then(sync);
    });

    const openBtn = el(
      "button",
      "k-pref-button",
      t("prefs.openTemplatesFolder"),
    );
    openBtn.type = "button";
    openBtn.dataset.testid = "pref-open-templates-dir";
    openBtn.addEventListener("click", () => {
      void host.openTemplatesDir?.();
    });

    syncers.push((v) => {
      const dir = v.templatesDir?.trim() || null;
      pathEl.textContent = dir
        ? toNativePath(dir)
        : t("prefs.templatesDirDefault");
      pathEl.dataset.empty = dir ? "false" : "true";
      reset.disabled = !dir;
    });

    actions.append(pick, reset, openBtn);
    stack.append(pathEl, actions);
    return row(
      t("prefs.templatesFolder"),
      stack,
      t("prefs.templatesFolderHint"),
    );
  }

  function buildGeneral(): HTMLElement {
    const panel = el("div", "k-pref-panel");
    const select = el("select");
    select.id = "k-pref-startup";
    select.dataset.testid = "pref-startup";
    for (const [value, label] of [
      ["restoreFolder", t("prefs.reopenFolder")],
      ["blank", t("prefs.blankDocument")],
    ] as const) {
      const opt = el("option", undefined, label);
      opt.value = value;
      select.append(opt);
    }
    select.addEventListener("change", () => {
      void host.applyChange({
        startupBehavior: select.value as StartupBehavior,
      });
    });
    syncers.push((v) => {
      select.value = v.startupBehavior;
    });
    panel.append(
      buildLanguageRow(),
      row(
        t("prefs.onStartup"),
        select,
        IS_WINDOWS ? t("prefs.startupWindowsHint") : t("prefs.startupMacHint"),
      ),
      row(
        t("prefs.autoSave"),
        checkbox("autoSave", t("prefs.autoSaveDescription"), "pref-auto-save"),
        shortcutLabel(t("prefs.autoSaveHint")),
      ),
      buildHistoryRow(),
      buildTemplatesRow(),
      row(
        t("prefs.updates"),
        checkbox(
          "autoCheckUpdates",
          t("prefs.autoCheckUpdates"),
          "pref-auto-check-updates",
        ),
        t("prefs.autoCheckUpdatesHint"),
      ),
    );
    return panel;
  }

  function buildEditor(): HTMLElement {
    const panel = el("div", "k-pref-panel");
    panel.append(
      row(
        t("prefs.fontSize"),
        slider(
          "fontSize",
          FONT_SIZE_MIN,
          FONT_SIZE_MAX,
          1,
          clampFontSize,
          "pref-font-size",
        ),
      ),
      row(
        t("prefs.contentWidth"),
        slider(
          "contentWidth",
          CONTENT_WIDTH_MIN,
          CONTENT_WIDTH_MAX,
          CONTENT_WIDTH_STEP,
          clampContentWidth,
          "pref-content-width",
        ),
      ),
    );
    const pairs = el("div", "k-pref-stack");
    pairs.append(
      checkbox(
        "autoPairBrackets",
        shortcutLabel(t("prefs.autoPairBrackets")),
        "pref-auto-pair-brackets",
      ),
      checkbox(
        "autoPairMarkdown",
        shortcutLabel(t("prefs.autoPairMarkdown")),
        "pref-auto-pair-markdown",
      ),
    );
    const blocks = el("div", "k-pref-stack");
    blocks.append(
      checkbox(
        "codeLineNumbers",
        shortcutLabel(t("prefs.codeLineNumbers")),
        "pref-code-line-numbers",
      ),
      checkbox(
        "mathAutoNumber",
        shortcutLabel(t("prefs.mathAutoNumber")),
        "pref-math-auto-number",
      ),
    );
    panel.append(
      row(t("prefs.autoPair"), pairs, shortcutLabel(t("prefs.autoPairHint"))),
      row(t("prefs.blocks"), blocks),
      row(
        t("prefs.paste"),
        checkbox("smartPaste", t("prefs.smartPaste"), "pref-smart-paste"),
        t("prefs.smartPasteHint", {
          shortcut: actionShortcut("edit.pastePlainText"),
        }),
      ),
      row(
        t("prefs.slashMenu"),
        checkbox(
          "slashMenu",
          t("prefs.slashMenuDescription"),
          "pref-slash-menu",
        ),
        t("prefs.slashMenuHint"),
      ),
    );
    return panel;
  }

  function buildAppearance(): HTMLElement {
    const panel = el("div", "k-pref-panel");
    const select = el("select");
    select.id = "k-pref-theme";
    select.dataset.testid = "pref-theme";
    select.addEventListener("change", () => {
      void host.applyChange({ theme: select.value });
    });
    syncers.push((v) => {
      select.replaceChildren();
      for (const theme of host.getThemes()) {
        const opt = el("option", undefined, theme.label);
        opt.value = theme.id;
        select.append(opt);
      }
      select.value = v.theme;
    });
    const darkSelect = el("select");
    darkSelect.id = "k-pref-system-dark-theme";
    darkSelect.dataset.testid = "pref-system-dark-theme";
    for (const [value, label] of [
      ["melan", t("theme.melan")],
      ["nyx", t("theme.nyx")],
    ] as const) {
      const opt = el("option", undefined, label);
      opt.value = value;
      darkSelect.append(opt);
    }
    darkSelect.addEventListener("change", () => {
      void host.applyChange({
        systemDarkTheme: darkSelect.value as SystemDarkTheme,
      });
    });
    syncers.push((v) => {
      darkSelect.value = v.systemDarkTheme;
    });
    const openBtn = el("button", "k-pref-button", t("prefs.openThemesFolder"));
    openBtn.type = "button";
    openBtn.dataset.testid = "pref-open-themes-dir";
    openBtn.addEventListener("click", () => {
      void host.openThemesDir();
    });
    panel.append(
      row(
        t("prefs.theme"),
        select,
        t("prefs.themeHint", { shortcut: actionShortcut("view.cycleTheme") }),
      ),
      row(
        t("prefs.systemDarkTheme"),
        darkSelect,
        t("prefs.systemDarkThemeHint"),
      ),
      row(t("prefs.customTheme"), openBtn, t("prefs.customThemeHint")),
    );
    return panel;
  }

  function buildImages(): HTMLElement {
    const panel = el("div", "k-pref-panel");

    // #248: paste / drop image save folder (`imageSaveDir`)
    const saveStack = el("div", "k-pref-stack");
    const saveInput = el("input", "k-pref-text-input");
    saveInput.type = "text";
    saveInput.id = "k-pref-image-save-dir";
    saveInput.dataset.testid = "pref-image-save-dir";
    saveInput.placeholder = t("prefs.imageSaveDirPlaceholder");
    saveInput.autocomplete = "off";
    saveInput.spellcheck = false;

    const saveActions = el("div", "k-pref-inline");
    const savePick = el("button", "k-pref-button", t("prefs.chooseFolder"));
    savePick.type = "button";
    savePick.dataset.testid = "pref-image-save-dir-pick";
    const saveReset = el(
      "button",
      "k-pref-button",
      t("prefs.imageSaveDirReset"),
    );
    saveReset.type = "button";
    saveReset.dataset.testid = "pref-image-save-dir-reset";
    saveActions.append(savePick, saveReset);

    const saveError = el("div", "k-pref-error");
    saveError.id = "k-pref-image-save-dir-error";
    saveError.dataset.testid = "pref-image-save-dir-error";
    saveError.setAttribute("role", "alert");
    saveError.hidden = true;
    saveInput.setAttribute("aria-describedby", saveError.id);

    let saveDirError: string | null = null;
    let saveDirRequestId = 0;
    let skipNextBlurCommit = false;

    const renderSaveDirError = (): void => {
      saveError.textContent = saveDirError ?? "";
      saveError.hidden = !saveDirError;
      saveInput.setAttribute("aria-invalid", saveDirError ? "true" : "false");
    };

    const updateSaveResetDisabled = (savedValue: string): void => {
      saveReset.disabled =
        !savedValue && !saveInput.value.trim() && saveDirError === null;
    };

    const commitSaveDir = async (raw: string, force = false): Promise<void> => {
      const current = (host.getValues().imageSaveDir ?? "").trim();
      const hasNul = raw.includes("\0");
      const trimmed = raw.trim();
      if (!force && !hasNul && trimmed === current && saveDirError === null) {
        if (saveInput.value !== current) saveInput.value = current;
        updateSaveResetDisabled(current);
        return;
      }
      const reqId = ++saveDirRequestId;
      try {
        await host.setImageSaveDir?.(raw);
        if (reqId !== saveDirRequestId || !backdrop) return;
        saveDirError = null;
        renderSaveDirError();
        const latest = (host.getValues().imageSaveDir ?? "").trim();
        saveInput.value = latest;
        sync();
      } catch (err) {
        if (reqId !== saveDirRequestId || !backdrop) return;
        saveDirError = formatErrorMessage(t("prefs.imageSaveDirError"), err);
        renderSaveDirError();
        updateSaveResetDisabled(current);
      }
    };

    const isSaveInputIme = createImeGuard(saveInput);
    saveInput.addEventListener("input", () => {
      const saved = (host.getValues().imageSaveDir ?? "").trim();
      updateSaveResetDisabled(saved);
    });
    saveInput.addEventListener("keydown", (event) => {
      if (isSaveInputIme(event)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        void commitSaveDir(saveInput.value);
      } else if (event.key === "Escape") {
        const saved = (host.getValues().imageSaveDir ?? "").trim();
        if (saveInput.value !== saved || saveDirError !== null) {
          event.preventDefault();
          event.stopPropagation();
          saveDirRequestId++;
          saveDirError = null;
          saveInput.value = saved;
          renderSaveDirError();
          updateSaveResetDisabled(saved);
        }
      }
    });
    saveInput.addEventListener("blur", () => {
      if (!backdrop) return;
      if (skipNextBlurCommit) {
        skipNextBlurCommit = false;
        return;
      }
      void commitSaveDir(saveInput.value);
    });

    savePick.addEventListener("mousedown", () => {
      skipNextBlurCommit = true;
    });
    savePick.addEventListener("click", () => {
      skipNextBlurCommit = false;
      const reqId = ++saveDirRequestId;
      void Promise.resolve(host.pickImageSaveDir?.()).then(
        () => {
          if (reqId !== saveDirRequestId) return;
          saveDirError = null;
          renderSaveDirError();
          saveInput.value = (host.getValues().imageSaveDir ?? "").trim();
          sync();
        },
        (err) => {
          if (reqId !== saveDirRequestId) return;
          saveDirError = formatErrorMessage(t("prefs.imageSaveDirError"), err);
          renderSaveDirError();
          updateSaveResetDisabled((host.getValues().imageSaveDir ?? "").trim());
        },
      );
    });

    saveReset.addEventListener("mousedown", () => {
      skipNextBlurCommit = true;
    });
    saveReset.addEventListener("click", () => {
      skipNextBlurCommit = false;
      saveInput.value = "";
      void commitSaveDir("", true);
    });

    syncers.push((v) => {
      const saved = (v.imageSaveDir ?? "").trim();
      if (doc.activeElement !== saveInput && saveDirError === null) {
        saveInput.value = saved;
      }
      renderSaveDirError();
      updateSaveResetDisabled(saved);
    });

    saveStack.append(saveInput, saveActions, saveError);

    const rootWrap = el("div", "k-pref-inline");
    const rootPath = el("code", "k-pref-path");
    rootPath.dataset.testid = "pref-image-root";
    const pick = el("button", "k-pref-button", t("prefs.choose"));
    pick.type = "button";
    pick.dataset.testid = "pref-image-root-pick";
    pick.addEventListener("click", () => {
      void host.pickImageRootDir().then(sync);
    });
    const clear = el("button", "k-pref-button", t("prefs.clear"));
    clear.type = "button";
    clear.dataset.testid = "pref-image-root-clear";
    clear.addEventListener("click", () => {
      void host.clearImageRootDir().then(sync);
    });
    syncers.push((v) => {
      rootPath.textContent = v.imageRootDir
        ? toNativePath(v.imageRootDir)
        : t("prefs.notSet");
      rootPath.dataset.empty = v.imageRootDir ? "false" : "true";
      clear.disabled = !v.imageRootDir;
    });
    rootWrap.append(rootPath, pick, clear);

    const uploader = el("code", "k-pref-path");
    uploader.dataset.testid = "pref-upload-command";
    syncers.push((v) => {
      const cmd = v.uploadCommand?.trim();
      uploader.textContent = cmd
        ? [cmd, ...v.uploadArgs].join(" ")
        : t("prefs.notSet");
      uploader.dataset.empty = cmd ? "false" : "true";
    });

    const saveRow = row(
      t("prefs.imageSaveDir"),
      saveStack,
      t("prefs.imageSaveDirHint"),
    );
    const saveLabel = saveRow.querySelector<HTMLLabelElement>(".k-pref-label");
    if (saveLabel) saveLabel.htmlFor = saveInput.id;

    const uploadWhenCheck = checkbox(
      "uploadOnInsert",
      t("prefs.uploadOnInsert"),
      "pref-upload-on-insert",
    );
    const uploadWhenInput = uploadWhenCheck.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    const uploadWhenHint = el("div", "k-pref-hint");
    uploadWhenHint.dataset.testid = "pref-upload-on-insert-hint";
    const updateUploadWhenHint = (
      saveDir: string | undefined,
      uploadOnInsert: boolean,
    ): void => {
      const overridden = Boolean((saveDir ?? "").trim()) && uploadOnInsert;
      uploadWhenHint.textContent = overridden
        ? t("prefs.uploadOnInsertOverriddenHint")
        : "";
      uploadWhenHint.hidden = !overridden;
    };
    uploadWhenInput?.addEventListener("change", () => {
      updateUploadWhenHint(
        host.getValues().imageSaveDir,
        uploadWhenInput.checked,
      );
    });
    syncers.push((v) => {
      updateUploadWhenHint(v.imageSaveDir, Boolean(v.uploadOnInsert));
    });

    panel.append(
      saveRow,
      row(
        t("prefs.imageRoot"),
        rootWrap,
        shortcutLabel(t("prefs.imageRootHint")),
      ),
      row(t("prefs.uploader"), uploader, t("prefs.uploaderHint")),
      row(t("prefs.uploadWhen"), uploadWhenCheck, uploadWhenHint),
    );
    return panel;
  }

  const panels = new Map<PreferencesTab, HTMLElement>();
  const tabButtons = new Map<PreferencesTab, HTMLButtonElement>();

  function selectTab(tab: PreferencesTab): void {
    currentTab = tab;
    for (const [id, btn] of tabButtons) {
      const active = id === tab;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
    }
    for (const [id, panel] of panels) panel.hidden = id !== tab;
  }

  function sync(): void {
    if (!backdrop) return;
    const values = host.getValues();
    for (const fn of syncers) fn(values);
  }

  function build(): HTMLElement {
    syncers.length = 0;
    panels.clear();
    tabButtons.clear();
    const root = el("div", "k-pref-backdrop");
    const dialog = el("div", "k-pref-dialog");
    dialog.dataset.testid = "preferences";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "k-pref-title");

    const header = el("div", "k-pref-header");
    const title = el("div", "k-pref-title", t("prefs.title"));
    title.id = "k-pref-title";
    header.append(title);
    const done = el("button", "k-pref-done", t("prefs.done"));
    done.type = "button";
    done.dataset.testid = "pref-close";
    done.addEventListener("click", close);
    header.append(done);

    const tabs = el("div", "k-pref-tabs");
    tabs.setAttribute("role", "tablist");
    const builders: Record<PreferencesTab, () => HTMLElement> = {
      general: buildGeneral,
      editor: buildEditor,
      appearance: buildAppearance,
      images: buildImages,
    };
    const body = el("div", "k-pref-body");
    for (const id of PREFERENCES_TABS) {
      const btn = el("button", "k-pref-tab", t(`prefs.tab.${id}`));
      btn.type = "button";
      btn.dataset.testid = `pref-tab-${id}`;
      btn.setAttribute("role", "tab");
      btn.addEventListener("click", () => selectTab(id));
      tabButtons.set(id, btn);
      tabs.append(btn);
      const panel = builders[id]();
      panel.setAttribute("role", "tabpanel");
      panel.dataset.testid = `pref-panel-${id}`;
      panels.set(id, panel);
      body.append(panel);
    }
    dialog.append(header, tabs, body);
    root.append(dialog);
    root.addEventListener("mousedown", (event) => {
      if (event.target === root) close();
    });
    return root;
  }

  const onKeydown = (event: KeyboardEvent): void => {
    if (!backdrop || backdrop.querySelector("dialog[open]")) return;
    if (isImeKey(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target?.getAttribute("role") === "tab" &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      event.preventDefault();
      const ids = PREFERENCES_TABS;
      const idx = ids.indexOf(currentTab);
      const next =
        ids[
          (idx + (event.key === "ArrowRight" ? 1 : -1) + ids.length) %
            ids.length
        ];
      selectTab(next);
      tabButtons.get(next)?.focus();
    }
  };

  async function open(tab?: PreferencesTab): Promise<void> {
    await host.refresh?.().catch(() => null);
    if (!backdrop) {
      previousFocus = doc.activeElement as HTMLElement | null;
      backdrop = build();
      doc.body.append(backdrop);
      doc.addEventListener("keydown", onKeydown, true);
    }
    selectTab(tab ?? currentTab);
    sync();
    void refreshHistoryUsage?.();
    tabButtons.get(currentTab)?.focus();
  }

  function close(): void {
    if (!backdrop) return;
    const toRemove = backdrop;
    backdrop = null;
    doc.removeEventListener("keydown", onKeydown, true);
    toRemove.remove();
    refreshHistoryUsage = null;
    previousFocus?.focus?.();
    previousFocus = null;
  }

  return {
    open,
    close,
    isOpen: () => backdrop !== null,
    getTab: () => currentTab,
    sync,
    destroy: close,
  };
}
