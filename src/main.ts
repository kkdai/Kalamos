import "@fontsource/source-serif-4";
import "@fontsource/noto-serif-tc";
import "@fontsource/inter";
import "@fontsource/noto-sans-tc";
import "@fontsource/jetbrains-mono";
import "./styles/tokens.css";
import "./styles/themes/papyros.css";
import "./styles/themes/melan.css";
import "./styles/themes/nyx.css";
import "./styles/editor.css";

import type { StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createEditor, type DocSession, type KalamosEditor } from "./editor";
import {
  AUTO_PAIR_BRACKETS_MESSAGE,
  AUTO_PAIR_MARKDOWN_MESSAGE,
} from "./editor/auto-pair";
import { createBrokenLinksProvider } from "./editor/broken-links";
import { createSnippetSourceProvider } from "./editor/code-snippet-status";
import type { UploadTarget } from "./editor/image-upload";
import {
  imageExtFromMime,
  insertImageMarkdown,
  isImageFilePath,
  readFileAsBase64,
} from "./editor/images";
import {
  bindWindowShortcuts,
  toggleEmphasis,
  toggleInlineCode,
  toggleLink,
  toggleStrikethrough,
  toggleStrong,
} from "./editor/keymaps";
import {
  createLinkAutocompleteProvider,
  isSameFilePath,
} from "./editor/link-autocomplete";
import {
  jumpToHeadingSlug,
  resolveRelativeMarkdownPath,
  toggleBulletList,
  toggleOrderedList,
  toggleTaskList,
} from "./editor/lists";
import {
  insertCodeBlock,
  insertMathBlock,
  type ReplaceRange,
  setHeadingLevel,
  toggleBlockquote,
} from "./editor/paragraph-commands";
import {
  findNextMatch,
  findPreviousMatch,
  lineColumnToRange,
  openFind,
  revealRange,
} from "./editor/search";
import {
  getLoadedSlashMenuRegistry,
  loadSlashMenuRegistry,
} from "./editor/slash-menu";
import { insertPastedText } from "./editor/smart-paste";
import { pastePlainTextIntoTableCell } from "./editor/tables";
import { createWordCounter, type WordCounter } from "./editor/word-count-view";
import {
  FOCUS_MODE_MESSAGE,
  TYPEWRITER_MODE_MESSAGE,
} from "./editor/writing-modes";
import type { PandocFormat } from "./export/pandoc";
import { sha256Hex } from "./external-changes/content-hash";
import { createExternalChangeBanner } from "./external-changes/external-change-banner";
import {
  applySaveFileResult,
  canAutosave,
  createExternalChangeState,
  type DiskSnapshot,
  type ExternalChangeState,
  type ExternalChangeStatus,
  evaluateDiskCheck,
  isPathAffectedByFsEvent,
  needsAttentionBeforeClose,
} from "./external-changes/external-change-state";
import {
  createHistoryModal,
  type HistoryModalController,
} from "./history/history-modal";
import { DEFAULT_UI_LOCALE, getUiLocale, initUiLocale, t } from "./i18n";
import { isImeKey } from "./ime";
import {
  allowAssetDir,
  appErrorDetail,
  askSaveChanges,
  checkFilesReadable,
  checkForUpdate,
  clearAllHistory,
  clearRecovery,
  createFileWithContent,
  DEFAULT_SETTINGS,
  exportPandoc,
  exportPdf,
  type FileSnapshot,
  formatErrorMessage,
  getActiveUiLocale,
  getHistoryStats,
  getSettings,
  importImage,
  importImageBytes,
  importPandoc,
  isAssetDirTooBroadError,
  listHistory,
  listMarkdownPaths,
  listRecovery,
  listTemplates,
  type MenuSyncState,
  type OpenFilesRequest,
  onFileDrop,
  onFsChanged,
  onMenuAction,
  onOpenFilesChanged,
  onOpenFilesRequested,
  onWindowCloseRequested,
  openFile,
  openFileSnapshot,
  openTemplatesDir,
  openThemesDir,
  pandocStatus,
  pickImportPath,
  pickOpenFilePath,
  pickOpenFolderPath,
  pickOpenImagePath,
  pickSaveExportPath,
  pickSaveFilePath,
  pickSavePdfPath,
  quitApp,
  type RecoveryEntry,
  readClipboardText,
  readHistoryVersion,
  readSourceFile,
  readTemplate,
  restartApp,
  revealExportedFile,
  type SavedTab,
  type Settings,
  saveChangesLabels,
  saveFileChecked,
  setSettings,
  setUiLocale,
  setWebviewZoom,
  setWindowTitle,
  statFileSnapshot,
  syncMenuState,
  takePendingOpenFiles,
  uploadImages,
  watchOpenFiles,
  writeClipboardHtml,
  writeClipboardText,
  writeRecovery,
} from "./ipc";
import {
  createMenuDispatcher,
  type MenuActionContext,
  type MenuCommand,
  type MenuDispatcher,
} from "./menu/menu-dispatch";
import type { FeatureNoticeBanner } from "./notices/feature-notice-banner";
import { planFeatureNoticeMigration } from "./notices/feature-notices";
import { IS_WINDOWS, shortcutLabel, toNativePath, USES_CTRL } from "./platform";
import {
  clampContentWidth,
  clampFontSize,
  clampHistoryMaxTotalMb,
  clampHistoryMaxVersions,
  createPreferences,
  type PreferencesController,
  type PreferencesPatch,
} from "./preferences/preferences";
import {
  createQuickOpen,
  type QuickOpenController,
} from "./quick-open/quick-open";
import {
  addRecentFile,
  recentMenuEntries,
  removeRecentFile,
  renameRecentFiles,
  sanitizeRecentFiles,
} from "./quick-open/recent-files";
import {
  createShortcutsModal,
  type ShortcutsModalController,
} from "./shortcuts/shortcuts-modal";
import { createSidebar, type SidebarController } from "./sidebar/sidebar";
import { openSlideViewer } from "./slides/viewer";
import { createTabBar, type TabBar } from "./tabs/tab-bar";
import {
  activeIndexAfterClose,
  baseNameOf,
  type ClosedTabEntry,
  cycleIndex,
  isMarkdownPath,
  moveItem,
  nextUntitledNumber,
  type OpenMode,
  pushClosedTab,
  removeClosedTab,
  renameClosedTabs,
  resolveOpenTarget,
  resolveRestoredActiveIndex,
  sanitizeSavedTabs,
  tabLabels,
  unsavedChangesMessage,
} from "./tabs/tab-model";
import type { TemplatePickerController } from "./templates/template-picker";
import {
  applySystemDarkTheme,
  applyThemeWithCustomCss,
  CUSTOM_THEME_STYLE_ID,
  createThemeMenu,
  normalizeSystemDarkTheme,
  type ThemeMenuController,
} from "./theme/theme-menu";
import { createUpdater, type UpdaterController } from "./updater/updater";
import {
  getWelcomeContent,
  shouldShowWelcomeOnStartup,
} from "./welcome/welcome";

export const NAMED_AUTOSAVE_DELAY_MS = 1000;
export const UNTITLED_RECOVERY_INTERVAL_MS = 5000;
export const STARTUP_UPDATE_CHECK_DELAY_MS = 3000;

export function applyTheme(theme: string): void {
  if (typeof document === "undefined") return;
  if (theme && theme.startsWith("custom:")) {
    void applyThemeWithCustomCss(theme);
    return;
  }
  const existingCustomStyle = document.getElementById(CUSTOM_THEME_STYLE_ID);
  if (existingCustomStyle) {
    existingCustomStyle.remove();
  }
  document.documentElement.removeAttribute("data-custom-theme");
  if (!theme || theme === "system") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", theme);
  }
}

function generateDocId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `doc-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

/** #67: status line for unsupported files received from the OS. */
export function openWithStatusMessage(rejected: string[]): string {
  return rejected.length > 0
    ? t("app.openWithRejected", {
        files: rejected.join(t("app.pathSeparator")),
      })
    : "";
}

export const ZOOM_LEVELS = [
  0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3,
];

export const WHEEL_ZOOM_THRESHOLD_PX = 100;
export const WHEEL_DELTA_LINE_PX = 40;
export const WHEEL_DELTA_PAGE_PX = 800;
export const WHEEL_ZOOM_RESET_MS = 300;
/** #164: auto-clear timeout for export/import completion messages with a reveal action. */
export const STATUS_ACTION_CLEAR_MS = 8000;

export function normalizeWheelDeltaY(event: WheelEvent): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * WHEEL_DELTA_LINE_PX;
  }
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * WHEEL_DELTA_PAGE_PX;
  }
  return event.deltaY;
}

/** #74 檢視 > 放大 / 縮小: the next zoom level in `direction` (+1 / -1). */
export function nextZoomLevel(current: number, direction: 1 | -1): number {
  if (direction > 0) {
    return (
      ZOOM_LEVELS.find((z) => z > current + 1e-6) ??
      ZOOM_LEVELS[ZOOM_LEVELS.length - 1]
    );
  }
  const smaller = ZOOM_LEVELS.filter((z) => z < current - 1e-6);
  return smaller.length > 0 ? smaller[smaller.length - 1] : ZOOM_LEVELS[0];
}

/** #81: one open document. The single EditorView shows the active tab's `doc`. */
export interface DocumentTab {
  id: string;
  /** Recovery file id. */
  docId: string;
  /** null = untitled. */
  path: string | null;
  /** 「未命名 n」 while untitled. */
  untitledNumber: number;
  /** #147: optional custom label for an untitled tab (e.g. welcome document). */
  customLabel?: string;
  /** #147: true while this tab holds the untitled welcome document. */
  isWelcome?: boolean;
  /** EditorState + saved content + dirty flag, or null while deferred (#169). */
  doc: DocSession | null;
  /** #169: cursor & scrollTop to apply once a deferred tab is hydrated. */
  pendingRestore: { cursor: number; scrollTop: number } | null;
  /** #169: in-flight hydration promise for a deferred tab. */
  loadingPromise: Promise<boolean> | null;
  scrollTop: number;
  scrollSnapshot: StateEffect<unknown> | null;
  autosaveTimer: ReturnType<typeof setTimeout> | null;
  /** #145: external modification / deletion state and disk baseline snapshot. */
  external: ExternalChangeState;
  saving: boolean;
  recheckAfterSave: boolean;
  checkingDisk: boolean;
  recheckPending: boolean;
}

export interface TabInfo {
  id: string;
  label: string;
  path: string | null;
  docId: string;
  dirty: boolean;
  active: boolean;
  externalStatus: ExternalChangeStatus;
  /** #169: false while an inactive restored tab is still deferred (lazy). */
  loaded: boolean;
}

export interface KalamosApp {
  editor: KalamosEditor;
  tabBar: TabBar;
  /** #81: open tabs in display order. */
  getTabs: () => TabInfo[];
  getActiveTabId: () => string;
  /** #81: Cmd+T / Cmd+N / ＋ — a new blank untitled tab. */
  newTab: () => boolean;
  /** #81: Cmd+W — false when cancelled at the unsaved prompt. */
  closeTab: (id?: string) => Promise<boolean>;
  /** #170: Cmd+Shift+T / Ctrl+Shift+T — reopens the most recently closed named tab. */
  reopenClosedTab: () => Promise<boolean>;
  /** #170: closed named tabs currently in the in-memory reopen stack (oldest first). */
  getClosedTabs: () => ClosedTabEntry[];
  activateTab: (id: string) => boolean;
  /** #81: Ctrl+Tab / Ctrl+Shift+Tab. */
  cycleTab: (delta: 1 | -1) => boolean;
  moveTab: (id: string, toIndex: number) => boolean;
  /** #74: Cmd+, preferences modal. */
  preferences: PreferencesController;
  /** #148: local version history browser modal. */
  historyModal: HistoryModalController;
  /** #148: open the version history browser for the active tab. */
  openVersionHistory: () => Promise<void>;
  /** #91: in-app auto-updater modal & background check controller. */
  updater: UpdaterController;
  /** #91: check for app updates (manual shows up-to-date/error feedback). */
  checkForUpdates: (options?: { manual?: boolean }) => Promise<void>;
  /** #104: Cmd+P Quick Open overlay. */
  quickOpen: QuickOpenController;
  /** #147: keyboard shortcuts cheatsheet overlay. */
  shortcuts: ShortcutsModalController;
  /** #147: opens the localized welcome document in an untitled tab. */
  openWelcomeDocument: () => boolean;
  /** #187: opens the New from Template picker dialog. */
  openNewFromTemplate: () => Promise<void>;
  /** #187: set (path) or reset (null) the custom templates folder. */
  setTemplatesDir: (path: string | null) => Promise<void>;
  /** #187: pick a custom templates folder via native dialog; false when cancelled. */
  pickTemplatesDir: () => Promise<boolean>;
  getTemplatesDir: () => string | null;
  /** #104: recently opened / saved files (newest first, up to 20). */
  getRecentFiles: () => string[];
  /** #104: clear recently opened files list. */
  clearRecentFiles: () => Promise<void>;
  /** #74: native menu action dispatcher (menu-action events land here). */
  menu: MenuDispatcher;
  getZoom: () => number;
  sidebar: SidebarController;
  themeMenu: ThemeMenuController;
  wordCounter: WordCounter;
  getDocId: () => string;
  getCurrentPath: () => string | null;
  getPendingRecovery: () => RecoveryEntry | null;
  getStatusText: () => string;
  /** Cmd+O: a new tab, or the tab the file is already open in, or the blank one. */
  openDocument: (explicitPath?: string) => Promise<boolean>;
  /** #81 B: open `path` per the tab rules ("tab" / "current" = sidebar click / "newTab" = Cmd+click). */
  openPath: (path: string, mode: OpenMode) => Promise<boolean>;
  /** #81 B: red button / ⌘Q — settles every tab's unsaved changes; false = stay open. */
  requestCloseWindow: () => Promise<boolean>;
  /** #81 B: ⌘Q. */
  quit: () => Promise<boolean>;
  /** #67 / #81 B: open what Finder / Dock / `open -a` handed over, each file in its own tab. */
  openRequestedFiles: (req: OpenFilesRequest) => Promise<boolean>;
  openFolder: (explicitPath?: string) => Promise<boolean>;
  toggleSidebar: () => Promise<boolean>;
  saveDocument: () => Promise<boolean>;
  saveDocumentAs: (explicitPath?: string) => Promise<boolean>;
  newDocument: () => Promise<boolean>;
  /** IM-04: pick the image root folder (Cmd+Opt+R); false when cancelled. */
  pickImageRootDir: () => Promise<boolean>;
  /** IM-05: upload the local images under the cursor (or all of them) and use the URLs (Cmd+Opt+U). */
  uploadDocumentImages: () => Promise<boolean>;
  /** IM-04: set (path) or clear (null, Cmd+Opt+Shift+R) the image root folder. */
  setImageRootDir: (path: string | null) => Promise<void>;
  getImageRootDir: () => string | null;
  /** EX-02: export via Pandoc (Cmd+Opt+E); asks for the format / path when omitted. */
  exportDocumentAs: (
    format?: PandocFormat,
    explicitPath?: string,
  ) => Promise<boolean>;
  isExportingPandoc: () => boolean;
  /** EX-03: import a DOCX / ODT / EPUB / LaTeX / HTML / MediaWiki file as a new untitled document (Cmd+Opt+I). */
  importDocument: (explicitPath?: string) => Promise<boolean>;
  /** EX-01: export the current document to PDF (Cmd+Shift+E). */
  exportDocumentPdf: (explicitPath?: string) => Promise<boolean>;
  isExportingPdf: () => boolean;
  /** #144: copy selection or whole document as rich text / HTML (Cmd+Opt+Shift+C). */
  copyRichText: () => Promise<boolean>;
  isCopyingRichText: () => boolean;
  /** #174: paste clipboard content as plain text (Cmd+Opt+Shift+V). */
  pastePlainText: () => Promise<boolean>;
  dropImageFiles: (
    paths: string[],
    position?: { x: number; y: number },
  ) => Promise<boolean>;
  insertPastedImages: (files: File[], pos: number) => Promise<boolean>;
  restoreRecovery: () => Promise<boolean>;
  discardRecovery: () => Promise<boolean>;
  /** #145: check all open named tabs against their on-disk state. */
  checkExternalChanges: () => Promise<void>;
  flushBeforeClose: () => Promise<void>;
  init: () => Promise<void>;
  destroy: () => void;
}

export interface CreateKalamosAppOptions {
  /** Override whether the Windows-only top-left quick controls are shown (defaults to `IS_WINDOWS`). */
  showQuickButtons?: boolean;
  /** Override the background update check delay after startup (defaults to `STARTUP_UPDATE_CHECK_DELAY_MS`). */
  startupUpdateCheckDelayMs?: number;
  /** Override the auto-clear delay for export/import status messages with actions (defaults to `STATUS_ACTION_CLEAR_MS`). */
  statusActionClearMs?: number;
}

export function createKalamosApp(
  root: Document | HTMLElement = document,
  options?: CreateKalamosAppOptions,
): KalamosApp {
  const editorContainer =
    root.querySelector<HTMLElement>("#editor-container") ??
    (root instanceof HTMLElement ? root : document.body);
  let sidebarEl = root.querySelector<HTMLElement>("#sidebar");
  if (!sidebarEl) {
    sidebarEl = document.createElement("aside");
    sidebarEl.id = "sidebar";
    sidebarEl.dataset.testid = "sidebar";
    sidebarEl.dataset.visible = "false";
    editorContainer.parentElement?.insertBefore(sidebarEl, editorContainer);
  }
  editorContainer.setAttribute("aria-label", t("app.editor"));
  sidebarEl.setAttribute("aria-label", t("app.sidebar"));
  const recoveryBanner = root.querySelector<HTMLElement>("#recovery-banner");
  const recoveryMessage = root.querySelector<HTMLElement>("#recovery-message");
  if (recoveryMessage) recoveryMessage.textContent = t("app.recoveryMessage");
  const restoreBtn = root.querySelector<HTMLButtonElement>(
    "#recovery-restore-btn",
  );
  const discardBtn = root.querySelector<HTMLButtonElement>(
    "#recovery-discard-btn",
  );
  if (restoreBtn) restoreBtn.textContent = t("app.restore");
  if (discardBtn) discardBtn.textContent = t("app.discard");
  const statusAreaEl = root.querySelector<HTMLElement>("#status-area");
  const statusEl = root.querySelector<HTMLElement>("#status");
  let statusActionBtn: HTMLButtonElement | null = null;
  if (statusEl) {
    const ownerDoc = statusEl.ownerDocument ?? document;
    statusActionBtn = ownerDoc.createElement("button");
    statusActionBtn.type = "button";
    statusActionBtn.className = "k-status-action";
    statusActionBtn.dataset.testid = "status-action";
    statusActionBtn.hidden = true;
    statusEl.insertAdjacentElement("afterend", statusActionBtn);
  }

  let pendingRecovery: RecoveryEntry | null = null;
  let unlistenClose: (() => void) | null = null;
  let unlistenQuickOpenFs: (() => void) | null = null;
  let unlistenOpenFilesChanged: (() => void) | null = null;
  let watchedOpenFilesSignature = "";
  let statusText = "";
  let statusActionHandler: (() => void | Promise<void>) | null = null;
  let statusClearTimer: ReturnType<typeof setTimeout> | null = null;
  let statusClearDelayMs: number | null = null;
  let statusClearDeferred = false;
  const statusActionClearMs =
    options?.statusActionClearMs ?? STATUS_ACTION_CLEAR_MS;
  let currentSettings: Settings = {
    ...DEFAULT_SETTINGS,
    recentFiles: [],
    openTabs: [],
    activeTab: null,
  };
  let recentFiles: string[] = [];
  let closedTabs: ClosedTabEntry[] = [];
  let sessionRestoreComplete = false;
  let openTabsWriteChain: Promise<unknown> = Promise.resolve();
  let lastPersistedTabsJson = "";
  let pendingActiveTabId: string | null = null;
  let cachedFolderRoot: string | null = null;
  let cachedFolderPaths: string[] = [];
  let cachedFolderTruncated = false;
  let quickOpenCacheSeq = 0;

  interface StatusAction {
    label: string;
    ariaLabel: string;
    onClick: () => void | Promise<void>;
  }

  interface StatusOptions {
    action?: StatusAction;
    autoClearMs?: number;
  }

  function clearStatusTimer(): void {
    if (statusClearTimer !== null) {
      clearTimeout(statusClearTimer);
      statusClearTimer = null;
    }
    statusClearDelayMs = null;
    statusClearDeferred = false;
  }

  function scheduleStatusAutoClear(delayMs: number): void {
    clearStatusTimer();
    if (delayMs <= 0) return;
    statusClearDelayMs = delayMs;
    statusClearTimer = setTimeout(() => {
      statusClearTimer = null;
      if (
        statusActionBtn &&
        !statusActionBtn.hidden &&
        document.activeElement === statusActionBtn
      ) {
        statusClearDeferred = true;
        return;
      }
      setStatus("", false);
    }, delayMs);
  }

  const onStatusActionClick = () => {
    const handler = statusActionHandler;
    if (handler) {
      void handler();
    }
  };
  const onStatusActionBlur = () => {
    if (statusClearDeferred) {
      statusClearDeferred = false;
      setStatus("", false);
    } else if (statusClearDelayMs !== null && statusClearTimer === null) {
      scheduleStatusAutoClear(statusClearDelayMs);
    }
  };
  statusActionBtn?.addEventListener("click", onStatusActionClick);
  statusActionBtn?.addEventListener("blur", onStatusActionBlur);

  function setStatus(
    message: string,
    isError = false,
    statusOptions?: StatusOptions,
  ): void {
    clearStatusTimer();
    statusText = message;
    const errorFlag = isError && message.length > 0 ? "true" : "false";
    if (statusEl) {
      statusEl.textContent = message;
      statusEl.title = message;
      statusEl.dataset.error = errorFlag;
    }
    if (statusAreaEl) {
      statusAreaEl.dataset.error = errorFlag;
    }
    const action =
      !isError && message.length > 0 ? statusOptions?.action : undefined;
    statusActionHandler = action?.onClick ?? null;
    if (statusActionBtn) {
      if (action) {
        statusActionBtn.textContent = action.label;
        statusActionBtn.setAttribute("aria-label", action.ariaLabel);
        statusActionBtn.hidden = false;
      } else {
        statusActionBtn.textContent = "";
        statusActionBtn.removeAttribute("aria-label");
        statusActionBtn.hidden = true;
      }
    }
    if (!isError && message.length > 0 && statusOptions?.autoClearMs) {
      scheduleStatusAutoClear(statusOptions.autoClearMs);
    }
  }

  function revealStatusOptions(
    path: string,
    labels: {
      revealInDirLabel: () => string;
      revealInDirAriaLabel: (p: string) => string;
      revealErrorMessage: (err: unknown) => string;
    },
  ): StatusOptions {
    return {
      action: {
        label: labels.revealInDirLabel(),
        ariaLabel: labels.revealInDirAriaLabel(path),
        onClick: async () => {
          try {
            await revealExportedFile(path);
          } catch (err) {
            if (!destroyed) {
              setStatus(labels.revealErrorMessage(err), true);
            }
          }
        },
      },
      autoClearMs: statusActionClearMs,
    };
  }

  // Image paths, asset scope and the front-matter image root follow the active tab.
  let syncedDocPath: string | null = null;
  function syncDocumentPath(): void {
    const path = active.path;
    editor.setDocumentPath(path);
    if (syncedDocPath === path) return;
    syncedDocPath = path;
    if (path !== null) {
      void allowAssetDir(path).catch(() => null);
    }
  }

  function clearAutosaveTimer(tab: DocumentTab = active): void {
    if (tab.autosaveTimer !== null) {
      clearTimeout(tab.autosaveTimer);
      tab.autosaveTimer = null;
    }
  }

  function setRecoveryBannerVisible(visible: boolean): void {
    if (recoveryBanner) {
      recoveryBanner.dataset.visible = visible ? "true" : "false";
    }
  }

  async function persistFileToPath(
    targetPath: string,
    tab: DocumentTab,
    contentToSave: string,
    saveOptions?: { force?: boolean; isAutosave?: boolean },
  ): Promise<boolean> {
    const force = Boolean(saveOptions?.force);
    const isAutosave = Boolean(saveOptions?.isAutosave);
    const expectedHash =
      !force && tab.path === targetPath
        ? (tab.external.baseline?.hash ?? null)
        : null;
    tab.saving = true;
    try {
      const previousPath = tab.path;
      const result = await saveFileChecked(
        targetPath,
        contentToSave,
        expectedHash,
        { isAutosave },
      );
      const outcome = applySaveFileResult(tab.external, result);
      if (outcome.kind === "conflict" || outcome.kind === "missing") {
        if (tabs.includes(tab)) {
          tab.external = outcome.nextState;
          clearAutosaveTimer(tab);
          renderTabs();
          if (tab === active) renderExternalBanner();
        }
        return false;
      }
      setStatus("", false);
      if (tabs.includes(tab)) {
        tab.path = targetPath;
        tab.customLabel = undefined;
        tab.isWelcome = false;
        tab.external = outcome.nextState;
        if (tab.doc !== null) {
          editor.markSessionClean(tab.doc, contentToSave);
        }
        if (tab === active) {
          syncDocumentPath();
          renderExternalBanner();
        }
        renderTabs();
        syncWatchedOpenFiles();
        await clearRecovery(tab.docId).catch(() => null);
        if (
          tabs.includes(tab) &&
          tab.doc !== null &&
          editor.isSessionDirty(tab.doc) &&
          tab.path !== null &&
          canAutosave(tab.external)
        ) {
          scheduleNamedAutosave(tab);
        }
      }
      brokenLinks.invalidate(
        previousPath && previousPath !== targetPath
          ? [previousPath, targetPath]
          : [targetPath],
      );
      if (previousPath !== targetPath) {
        recordRecentFile(targetPath);
        void persistOpenTabs();
        linkAutocomplete.invalidate();
        if (
          cachedFolderRoot &&
          targetPath.startsWith(
            cachedFolderRoot === "/" ? "/" : `${cachedFolderRoot}/`,
          ) &&
          !cachedFolderPaths.includes(targetPath)
        ) {
          void refreshQuickOpenFolderCache(cachedFolderRoot);
        }
      }
      return true;
    } catch (err) {
      const open = tabs.includes(tab);
      if (open && tab.doc !== null) {
        editor.markSessionDirty(tab.doc);
        renderTabs();
      }
      setStatus(formatErrorMessage(t("app.saveFailed"), err), true);
      const latestContent =
        open && tab.doc !== null
          ? editor.getSessionContent(tab.doc)
          : contentToSave;
      await writeRecovery(
        tab.docId,
        latestContent,
        targetPath,
        tab.external.baseline?.hash ?? null,
      ).catch(() => null);
      return false;
    } finally {
      tab.saving = false;
      if (tab.recheckAfterSave) {
        tab.recheckAfterSave = false;
        if (!destroyed && tabs.includes(tab)) {
          void checkTabExternalChange(tab);
        }
      }
    }
  }

  /** #81: every tab keeps its own autosave timer, so a tab switched away from still saves. */
  function scheduleNamedAutosave(tab: DocumentTab = active): void {
    clearAutosaveTimer(tab);
    if (tab.path === null || tab.doc === null) return;
    // #145: pause autosave while a tab has an unresolved external conflict or missing file.
    if (!canAutosave(tab.external)) return;
    // #74 preference: autosave off = only explicit saves (and switching / closing) write the file.
    if (currentSettings.autoSave === false) return;
    const targetPath = tab.path;
    tab.autosaveTimer = setTimeout(() => {
      tab.autosaveTimer = null;
      if (
        tabs.includes(tab) &&
        tab.path === targetPath &&
        tab.doc !== null &&
        canAutosave(tab.external) &&
        editor.isSessionDirty(tab.doc)
      ) {
        void persistFileToPath(
          targetPath,
          tab,
          editor.getSessionContent(tab.doc),
          { isAutosave: true },
        );
      }
    }, NAMED_AUTOSAVE_DELAY_MS);
  }

  async function persistEditorSettingPatch(
    patch: Partial<Settings>,
  ): Promise<void> {
    currentSettings = {
      ...currentSettings,
      theme: themeMenu.getCurrentTheme(),
      sidebarVisible: sidebar.isVisible(),
      sidebarTab: sidebar.getTab(),
      lastFolder: sidebar.getCurrentFolder() ?? currentSettings.lastFolder,
      sourceMode: editor.isSourceMode(),
      codeLineNumbers: editor.isCodeLineNumbers(),
      mathAutoNumber: editor.isMathAutoNumber(),
      imageRootDir: editor.getImageRootDir(),
      focusMode: editor.isFocusMode(),
      typewriterMode: editor.isTypewriterMode(),
      autoPairBrackets: editor.isAutoPairBrackets(),
      autoPairMarkdown: editor.isAutoPairMarkdown(),
      smartPaste: editor.isSmartPaste(),
      slashMenu: editor.isSlashMenu(),
      recentFiles: [...recentFiles],
      ...patch,
    };
    scheduleMenuSync();
    await setSettings(currentSettings).catch(() => null);
  }

  async function applyRecentFiles(
    next: string[],
    persist = true,
  ): Promise<void> {
    recentFiles = sanitizeRecentFiles(next);
    currentSettings = { ...currentSettings, recentFiles: [...recentFiles] };
    quickOpen.setRecentFiles(recentFiles);
    scheduleMenuSync();
    if (persist) {
      const existing = await getSettings().catch(() => null);
      await setSettings({
        ...(existing ?? currentSettings),
        recentFiles: [...recentFiles],
      }).catch(() => null);
    }
  }

  function recordRecentFile(path: string): void {
    const next = addRecentFile(recentFiles, path);
    if (
      next.length === recentFiles.length &&
      next.every((p, i) => p === recentFiles[i])
    ) {
      return;
    }
    void applyRecentFiles(next, true);
  }

  async function clearRecentFiles(): Promise<void> {
    await applyRecentFiles([], true);
  }

  async function refreshQuickOpenFolderCache(
    folder: string | null,
  ): Promise<void> {
    const seq = ++quickOpenCacheSeq;
    if (!folder) {
      cachedFolderRoot = null;
      cachedFolderPaths = [];
      cachedFolderTruncated = false;
      quickOpen.setFolderPaths(null, [], false);
      return;
    }
    try {
      const result = await listMarkdownPaths(folder);
      if (destroyed || seq !== quickOpenCacheSeq) return;
      cachedFolderRoot = folder;
      cachedFolderPaths = result.paths;
      cachedFolderTruncated = result.truncated;
      quickOpen.setFolderPaths(folder, result.paths, result.truncated);
    } catch {
      if (destroyed || seq !== quickOpenCacheSeq) return;
      cachedFolderRoot = folder;
      cachedFolderPaths = [];
      cachedFolderTruncated = false;
      quickOpen.setFolderPaths(folder, [], false);
    }
  }

  /** #225: 插入程式碼片段… (menu, the `/` menu and a dropped source file) and 重新選取範圍. */
  async function openSnippetDialog(options: {
    view?: EditorView;
    initialPath?: string;
    reselectFrom?: number;
    replaceRange?: ReplaceRange;
  }): Promise<void> {
    const view = options.view ?? editor.view;
    if (destroyed || view.state.readOnly) return;
    const startDoc = view.state.doc;
    const { openCodeSnippetDialog } = await import(
      "./editor/code-snippet-dialog"
    );
    if (destroyed || view.state.readOnly) return;
    await openCodeSnippetDialog({
      view,
      folder: sidebar.getCurrentFolder(),
      provider: snippetSources,
      initialPath: options.initialPath,
      reselectFrom: options.reselectFrom,
      replaceRange:
        options.replaceRange && view.state.doc === startDoc
          ? options.replaceRange
          : undefined,
    });
  }

  const handlers = {
    onOpenFile: async () => {
      await openDocument();
    },
    onSaveFile: async () => {
      await saveDocument();
    },
    onSaveFileAs: async () => {
      await saveDocumentAs();
    },
    onNewFile: async () => {
      await newDocument();
    },
  };

  const linkAutocomplete = createLinkAutocompleteProvider({
    getFolderState: () => ({
      root: cachedFolderRoot,
      paths: cachedFolderPaths,
    }),
    listMarkdownPaths,
    getOpenTabContent: (targetPath) => {
      const tab = tabs.find(
        (t) => t.path !== null && isSameFilePath(t.path, targetPath),
      );
      return tab?.doc ? editor.getSessionContent(tab.doc) : null;
    },
    readFileContent: (targetPath) => openFile(targetPath).catch(() => null),
  });

  const brokenLinks = createBrokenLinksProvider({
    checkFilesReadable,
    getOpenTabContent: (targetPath) => {
      const tab = tabs.find(
        (t) => t.path !== null && isSameFilePath(t.path, targetPath),
      );
      return tab?.doc ? editor.getSessionContent(tab.doc) : null;
    },
    readFileContent: (targetPath) => openFile(targetPath).catch(() => null),
  });

  // #225: code snippets read their source files through a cache that goes stale
  // together with the broken link cache (window focus, saves, folder changes).
  const snippetSources = createSnippetSourceProvider({
    readSource: readSourceFile,
  });
  brokenLinks.subscribe(() => snippetSources.invalidate());

  const editor = createEditor({
    parent: editorContainer,
    initialContent: "",
    handlers,
    onUserChange: (_content, info) => {
      if (
        active.path !== null &&
        !info?.skipAutosave &&
        canAutosave(active.external)
      ) {
        scheduleNamedAutosave(active);
      }
      renderTabs();
    },
    onSourceModeChange: (sourceMode) => {
      void persistEditorSettingPatch({ sourceMode });
    },
    onCodeLineNumbersChange: (codeLineNumbers) => {
      void persistEditorSettingPatch({ codeLineNumbers });
    },
    onMathAutoNumberChange: (mathAutoNumber) => {
      void persistEditorSettingPatch({ mathAutoNumber });
    },
    onFocusModeChange: (focusMode) => {
      setStatus(FOCUS_MODE_MESSAGE(focusMode), false);
      void persistEditorSettingPatch({ focusMode });
    },
    onTypewriterModeChange: (typewriterMode) => {
      setStatus(TYPEWRITER_MODE_MESSAGE(typewriterMode), false);
      void persistEditorSettingPatch({ typewriterMode });
    },
    onAutoPairBracketsChange: (autoPairBrackets) => {
      setStatus(AUTO_PAIR_BRACKETS_MESSAGE(autoPairBrackets), false);
      void persistEditorSettingPatch({ autoPairBrackets });
    },
    onAutoPairMarkdownChange: (autoPairMarkdown) => {
      setStatus(AUTO_PAIR_MARKDOWN_MESSAGE(autoPairMarkdown), false);
      void persistEditorSettingPatch({ autoPairMarkdown });
    },
    onSmartPasteChange: (smartPaste) => {
      void persistEditorSettingPatch({ smartPaste });
    },
    onSlashMenuChange: (slashMenu) => {
      void persistEditorSettingPatch({ slashMenu });
    },
    onSlashMenuAction: (actionId, replaceRange) =>
      menu.dispatch(actionId, null, { replaceRange, fromSlashMenu: true }),
    onOpenRelativeLink: async (relativePath, slug, view) => {
      if (active.path === null) {
        setStatus(t("app.saveBeforeRelativeLink"), true);
        return;
      }
      const targetPath = resolveRelativeMarkdownPath(active.path, relativePath);
      // Like a click in the sidebar: this tab, or a new one when it has unsaved changes.
      const opened = await openPath(targetPath, "current");
      if (opened && slug) {
        jumpToHeadingSlug(view, slug);
      }
    },
    linkAutocomplete,
    brokenLinks,
    onPasteImages: async (files, view) => {
      await insertPastedImages(files, view.state.selection.main.head);
    },
    onImageRootTooBroad: (root) => {
      setStatus(t("app.imageRootTooBroad", { path: toNativePath(root) }), true);
    },
    codeSnippetHost: {
      provider: snippetSources,
      reselect: (view, blockFrom) => {
        // Resolved lazily: the dialog is only loaded when it is used.
        return openSnippetDialog({ view, reselectFrom: blockFrom });
      },
    },
    onCopyCode: async (text) => {
      try {
        await writeClipboardText(text);
        setStatus(t("editor.codeBlock.copied"), false);
      } catch (err) {
        setStatus(
          formatErrorMessage(t("editor.codeBlock.copyFailed"), err),
          true,
        );
      }
    },
  });

  // ---- #81: document tabs ----

  /** #200: baseline for a restored copy whose recovery entry has no disk hash; matches no file. */
  const UNKNOWN_RECOVERY_BASELINE_HASH = "";

  let tabSeq = 0;
  function makeTab(
    doc: DocSession,
    path: string | null,
    docId = generateDocId(),
    baseline: DiskSnapshot | null = null,
  ): DocumentTab {
    return {
      id: `tab-${++tabSeq}`,
      docId,
      path,
      untitledNumber:
        path === null ? nextUntitledNumber(untitledNumbersInUse()) : 0,
      doc,
      pendingRestore: null,
      loadingPromise: null,
      scrollTop: 0,
      scrollSnapshot: null,
      autosaveTimer: null,
      external: createExternalChangeState(baseline),
      saving: false,
      recheckAfterSave: false,
      checkingDisk: false,
      recheckPending: false,
    };
  }

  /** #169: lightweight placeholder tab whose file content & EditorState load on first activation. */
  function makeDeferredTab(entry: SavedTab): DocumentTab {
    return {
      id: `tab-${++tabSeq}`,
      docId: generateDocId(),
      path: entry.path,
      untitledNumber: 0,
      doc: null,
      pendingRestore: {
        cursor: entry.cursor,
        scrollTop: entry.scrollTop,
      },
      loadingPromise: null,
      scrollTop: entry.scrollTop,
      scrollSnapshot: null,
      autosaveTimer: null,
      external: createExternalChangeState(null),
      saving: false,
      recheckAfterSave: false,
      checkingDisk: false,
      recheckPending: false,
    };
  }

  function isTabDirty(tab: DocumentTab): boolean {
    return tab.doc !== null && editor.isSessionDirty(tab.doc);
  }

  function tabCursorOffset(tab: DocumentTab): number {
    if (tab.doc === null) return tab.pendingRestore?.cursor ?? 0;
    return editor.getSessionState(tab.doc).selection.main.head;
  }

  function tabScrollTop(tab: DocumentTab): number {
    if (tab.doc === null) return tab.pendingRestore?.scrollTop ?? tab.scrollTop;
    if (tab === active)
      return Math.max(0, Math.round(editor.view.scrollDOM.scrollTop));
    return Math.max(0, Math.round(tab.scrollTop));
  }

  function applySessionCursor(doc: DocSession, cursor: number): void {
    const clamped = Math.max(
      0,
      Math.min(Math.floor(cursor), doc.state.doc.length),
    );
    if (clamped > 0) {
      doc.state = doc.state.update({
        selection: { anchor: clamped, head: clamped },
      }).state;
    }
  }

  function applyRestoredScroll(target: DocumentTab, scrollTop: number): void {
    const top = Math.max(0, Math.round(scrollTop));
    target.scrollTop = top;
    editor.view.scrollDOM.scrollTop = top;
    if (top <= 0) return;
    const apply = () => {
      if (!destroyed && active === target && target.scrollTop === top) {
        editor.view.scrollDOM.scrollTop = top;
      }
    };
    editor.view.requestMeasure({ read() {}, write: apply });
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
      });
    }
  }

  function buildOpenTabsSnapshot(): {
    openTabs: SavedTab[];
    activeTab: string | null;
  } {
    const openTabs: SavedTab[] = [];
    const seen = new Set<string>();
    for (const tab of tabs) {
      if (tab.path === null || seen.has(tab.path)) continue;
      seen.add(tab.path);
      openTabs.push({
        path: tab.path,
        cursor: Math.max(0, Math.floor(tabCursorOffset(tab))),
        scrollTop: Math.max(0, Math.round(tabScrollTop(tab))),
      });
    }
    const effectiveActive =
      (pendingActiveTabId ? findTab(pendingActiveTabId) : null) ?? active;
    const activeTab =
      effectiveActive.path !== null && seen.has(effectiveActive.path)
        ? effectiveActive.path
        : null;
    return { openTabs, activeTab };
  }

  function persistOpenTabs(force = false): Promise<void> {
    if (destroyed || !sessionRestoreComplete) return Promise.resolve();
    const snapshot = buildOpenTabsSnapshot();
    const json = JSON.stringify(snapshot);
    if (!force && json === lastPersistedTabsJson) {
      return openTabsWriteChain.then(() => undefined);
    }
    lastPersistedTabsJson = json;
    currentSettings = {
      ...currentSettings,
      openTabs: snapshot.openTabs,
      activeTab: snapshot.activeTab,
    };
    const write = async () => {
      if (destroyed) return;
      const existing = await getSettings().catch(() => null);
      await setSettings({
        ...(existing ?? currentSettings),
        openTabs: snapshot.openTabs,
        activeTab: snapshot.activeTab,
      }).catch(() => null);
    };
    const next = openTabsWriteChain.then(write, write);
    openTabsWriteChain = next;
    return next;
  }

  const tabs: DocumentTab[] = [];
  function untitledNumbersInUse(): number[] {
    return tabs
      .filter((t) => t.path === null && !t.customLabel)
      .map((t) => t.untitledNumber);
  }

  let active: DocumentTab = makeTab(editor.getSession(), null);
  tabs.push(active);

  const tabBar = createTabBar({
    parent: editorContainer.parentElement ?? document.body,
    before: editorContainer.parentElement ? editorContainer : null,
    onSelect: (id) => {
      activateTab(id);
    },
    onClose: (id) => {
      void closeTab(id);
    },
    onNew: () => {
      newTab();
    },
    onReorder: (id, toIndex) => {
      moveTab(id, toIndex);
    },
  });

  // ---- #145: external file modification / deletion banner & watcher ----

  const externalBanner = createExternalChangeBanner({
    parent: editorContainer.parentElement ?? document.body,
    before: editorContainer.parentElement ? editorContainer : null,
    onKeepMine: async () => {
      const tab = active;
      if (
        tab.path === null ||
        tab.doc === null ||
        tab.external.status !== "conflict"
      )
        return;
      const saved = await persistFileToPath(
        tab.path,
        tab,
        editor.getSessionContent(tab.doc),
        { force: true },
      );
      if (saved && tab === active) {
        setStatus(t("externalChange.keptMine"), false);
      }
    },
    onLoadDisk: async () => {
      const tab = active;
      const targetPath = tab.path;
      if (targetPath === null) return;
      try {
        const snap = await openFileSnapshot(targetPath);
        if (destroyed || !tabs.includes(tab) || tab.path !== targetPath) return;
        await reloadTabFromDisk(tab, snap, tab === active);
      } catch (err) {
        const kind = (err as { kind?: string } | null)?.kind;
        if (kind === "NotFound") {
          if (tabs.includes(tab) && tab.path === targetPath) {
            tab.external = {
              status: "missing",
              baseline: tab.external.baseline,
              diskSnapshot: null,
            };
            clearAutosaveTimer(tab);
            renderTabs();
            if (tab === active) renderExternalBanner();
          }
          return;
        }
        setStatus(formatErrorMessage(t("app.openFailed"), err), true);
      }
    },
    onSaveAs: async () => {
      await saveDocumentAs();
    },
    onRecreate: async () => {
      const tab = active;
      if (
        tab.path === null ||
        tab.doc === null ||
        tab.external.status !== "missing"
      )
        return;
      const saved = await persistFileToPath(
        tab.path,
        tab,
        editor.getSessionContent(tab.doc),
        { force: true },
      );
      if (saved && tab === active) {
        setStatus(t("externalChange.recreated"), false);
      }
    },
  });

  function renderExternalBanner(): void {
    if (active.path === null || active.external.status === "synced") {
      externalBanner.render({ kind: "hidden" });
      return;
    }
    externalBanner.render({
      kind: active.external.status,
      fileName: baseNameOf(active.path),
    });
  }

  // ---- #213: one-time feature notice banner (lazy-loaded only when shown) ----

  let featureNoticeBanner: FeatureNoticeBanner | null = null;

  function syncWatchedOpenFiles(): void {
    if (destroyed) return;
    const unique = Array.from(
      new Set(
        tabs.map((tab) => tab.path).filter((p): p is string => p !== null),
      ),
    ).sort();
    const sig = JSON.stringify(unique);
    if (sig === watchedOpenFilesSignature) return;
    watchedOpenFilesSignature = sig;
    void watchOpenFiles(unique).catch(() => null);
  }

  async function reloadTabFromDisk(
    tab: DocumentTab,
    snap: FileSnapshot,
    notifyStatus: boolean,
  ): Promise<void> {
    if (tab.doc === null) return;
    clearAutosaveTimer(tab);
    tab.external = createExternalChangeState({
      hash: snap.hash,
      mtimeMs: snap.mtimeMs,
      size: snap.size,
    });
    if (tab !== active) {
      tab.scrollSnapshot = null;
    }
    editor.reloadSession(tab.doc, snap.content);
    await clearRecovery(tab.docId).catch(() => null);
    renderTabs();
    if (tab === active) {
      renderExternalBanner();
      sidebar.outline.refreshNow();
      wordCounter.flush();
      if (notifyStatus) {
        setStatus(t("externalChange.reloaded"), false);
      }
    }
  }

  async function checkTabExternalChange(tab: DocumentTab): Promise<void> {
    // Deferred tabs load fresh from disk on first activation.
    if (
      destroyed ||
      !tabs.includes(tab) ||
      tab.path === null ||
      tab.doc === null
    )
      return;
    if (tab.saving) {
      tab.recheckAfterSave = true;
      return;
    }
    if (tab.checkingDisk) {
      tab.recheckPending = true;
      return;
    }
    tab.checkingDisk = true;
    try {
      const targetPath = tab.path;
      const disk = await statFileSnapshot(targetPath).catch(() => null);
      if (
        !disk ||
        destroyed ||
        !tabs.includes(tab) ||
        tab.path !== targetPath ||
        tab.doc === null ||
        tab.saving
      ) {
        return;
      }
      const localDirty = editor.isSessionDirty(tab.doc);
      const localContent = editor.getSessionContent(tab.doc);
      const decision = evaluateDiskCheck({
        state: tab.external,
        localDirty,
        localContentHash: sha256Hex(localContent),
        disk,
      });

      if (decision.kind === "noop") {
        tab.external = decision.nextState;
        return;
      }
      if (decision.kind === "resolved") {
        tab.external = decision.nextState;
        if (decision.markClean) {
          editor.markSessionClean(tab.doc, localContent);
        } else if (
          editor.isSessionDirty(tab.doc) &&
          canAutosave(tab.external)
        ) {
          scheduleNamedAutosave(tab);
        }
        renderTabs();
        if (tab === active) renderExternalBanner();
        return;
      }
      if (decision.kind === "conflict" || decision.kind === "missing") {
        tab.external = decision.nextState;
        clearAutosaveTimer(tab);
        renderTabs();
        if (tab === active) renderExternalBanner();
        return;
      }
      if (decision.kind === "autoReload") {
        let snap: FileSnapshot;
        try {
          snap = await openFileSnapshot(targetPath);
        } catch (err) {
          const kind = (err as { kind?: string } | null)?.kind;
          if (
            kind === "NotFound" &&
            !destroyed &&
            tabs.includes(tab) &&
            tab.path === targetPath
          ) {
            tab.external = {
              status: "missing",
              baseline: tab.external.baseline,
              diskSnapshot: null,
            };
            clearAutosaveTimer(tab);
            renderTabs();
            if (tab === active) renderExternalBanner();
          }
          return;
        }
        if (
          destroyed ||
          !tabs.includes(tab) ||
          tab.path !== targetPath ||
          tab.saving
        ) {
          return;
        }
        // Guard against user typing while openFileSnapshot was in flight.
        if (editor.isSessionDirty(tab.doc)) {
          tab.external = {
            status: "conflict",
            baseline: tab.external.baseline,
            diskSnapshot: {
              hash: snap.hash,
              mtimeMs: snap.mtimeMs,
              size: snap.size,
            },
          };
          clearAutosaveTimer(tab);
          renderTabs();
          if (tab === active) renderExternalBanner();
          return;
        }
        await reloadTabFromDisk(tab, snap, tab === active);
      }
    } finally {
      tab.checkingDisk = false;
      if (tab.recheckPending) {
        tab.recheckPending = false;
        if (!destroyed && tabs.includes(tab)) {
          void checkTabExternalChange(tab);
        }
      }
    }
  }

  async function checkExternalChangesForPaths(
    changedPaths: readonly string[],
  ): Promise<void> {
    if (destroyed || changedPaths.length === 0) return;
    const targets = tabs.filter((tab) =>
      isPathAffectedByFsEvent(tab.path, changedPaths, IS_WINDOWS),
    );
    await Promise.all(targets.map((tab) => checkTabExternalChange(tab)));
  }

  async function checkAllOpenTabsExternalChanges(): Promise<void> {
    if (destroyed) return;
    const targets = tabs.filter((tab) => tab.path !== null);
    await Promise.all(targets.map((tab) => checkTabExternalChange(tab)));
  }

  const onWindowFocusCheck = () => {
    brokenLinks.invalidate();
    void checkAllOpenTabsExternalChanges();
  };
  const onVisibilityCheck = () => {
    if (!document.hidden) {
      brokenLinks.invalidate();
      void checkAllOpenTabsExternalChanges();
    }
  };

  let lastWindowTitle = "";
  function currentLabels(): Map<string, string> {
    return tabLabels(tabs);
  }

  function renderTabs(): void {
    const labels = currentLabels();
    const highlightedId = pendingActiveTabId ?? active.id;
    tabBar.render(
      tabs.map((tab) => {
        const baseTitle = tab.path
          ? toNativePath(tab.path)
          : (labels.get(tab.id) ?? "");
        const title =
          tab.external.status === "conflict"
            ? `${baseTitle} — ${t("externalChange.tabBadgeConflict")}`
            : tab.external.status === "missing"
              ? `${baseTitle} — ${t("externalChange.tabBadgeMissing")}`
              : baseTitle;
        return {
          id: tab.id,
          label: labels.get(tab.id) ?? "",
          title,
          dirty: isTabDirty(tab),
          active: tab.id === highlightedId,
          externalStatus: tab.external.status,
        };
      }),
    );
    const title = labels.get(highlightedId) ?? "Kalamos";
    if (title !== lastWindowTitle) {
      lastWindowTitle = title;
      void setWindowTitle(title).catch(() => null);
    }
  }

  function findTab(id: string | undefined): DocumentTab | undefined {
    return id === undefined ? active : tabs.find((t) => t.id === id);
  }

  /** #169: loads a deferred tab's file content and creates its EditorState on first activation. */
  async function hydrateTab(tab: DocumentTab): Promise<boolean> {
    if (tab.doc !== null) return true;
    if (tab.loadingPromise) return tab.loadingPromise;
    const targetPath = tab.path;
    if (targetPath === null) return false;
    const promise = (async (): Promise<boolean> => {
      try {
        const snapshot = await openFileSnapshot(targetPath);
        if (destroyed || !tabs.includes(tab) || tab.path !== targetPath) {
          return false;
        }
        const doc = editor.createSession(snapshot.content);
        if (tab.pendingRestore) {
          applySessionCursor(doc, tab.pendingRestore.cursor);
          tab.scrollTop = tab.pendingRestore.scrollTop;
        }
        tab.doc = doc;
        tab.pendingRestore = null;
        tab.external = createExternalChangeState({
          hash: snapshot.hash,
          mtimeMs: snapshot.mtimeMs,
          size: snapshot.size,
        });
        return true;
      } catch (err) {
        if (!destroyed && tabs.includes(tab) && tab.path === targetPath) {
          const idx = tabs.indexOf(tab);
          if (pendingActiveTabId === tab.id) pendingActiveTabId = null;
          if (idx >= 0) {
            if (tabs.length === 1) {
              tabs.splice(0, 1);
              const blank = makeTab(editor.createSession(""), null);
              tabs.push(blank);
              showTab(blank);
            } else {
              tabs.splice(idx, 1);
              renderTabs();
            }
            syncWatchedOpenFiles();
            void persistOpenTabs();
          }
          setStatus(formatErrorMessage(t("app.openFailed"), err), true);
        }
        return false;
      } finally {
        tab.loadingPromise = null;
      }
    })();
    tab.loadingPromise = promise;
    return promise;
  }

  async function activateTabAndLoad(tab: DocumentTab): Promise<boolean> {
    if (tab.doc !== null) {
      if (tab !== active || pendingActiveTabId !== null) showTab(tab);
      return true;
    }
    pendingActiveTabId = tab.id;
    renderTabs();
    const ok = await hydrateTab(tab);
    if (!ok || destroyed || !tabs.includes(tab)) {
      if (pendingActiveTabId === tab.id) {
        pendingActiveTabId = null;
        renderTabs();
      }
      return false;
    }
    if (pendingActiveTabId === tab.id) {
      pendingActiveTabId = null;
      showTab(tab);
    }
    return true;
  }

  /** Shows `target` in the editor; everything that follows the current document updates with it. */
  function showTab(target: DocumentTab): void {
    if (target.doc === null) {
      void activateTabAndLoad(target);
      return;
    }
    pendingActiveTabId = null;
    const { view } = editor;
    if (target !== active && tabs.includes(active)) {
      active.scrollTop = view.scrollDOM.scrollTop;
      active.scrollSnapshot = view.scrollSnapshot();
    }
    editor.switchSession(target.doc);
    active = target;
    syncDocumentPath();
    if (target.scrollSnapshot) {
      view.scrollDOM.scrollTop = target.scrollTop;
      view.dispatch({ effects: target.scrollSnapshot });
    } else if (target.scrollTop > 0) {
      applyRestoredScroll(target, target.scrollTop);
    } else {
      view.scrollDOM.scrollTop = 0;
    }
    sidebar.setActiveFile(target.path);
    sidebar.outline.refreshNow();
    wordCounter.flush();
    renderTabs();
    renderExternalBanner();
    scheduleMenuSync();
    void persistOpenTabs();
    if (
      !preferences.isOpen() &&
      !quickOpen.isOpen() &&
      !updater.isOpen() &&
      !historyModal.isOpen() &&
      !shortcuts.isOpen() &&
      !isTemplatePickerOpen()
    ) {
      if (target.scrollTop > 0 && !target.scrollSnapshot) {
        view.contentDOM.focus({ preventScroll: true });
      } else {
        view.focus();
      }
    }
  }

  function activateTab(id: string): boolean {
    const tab = findTab(id);
    if (!tab) return false;
    if (tab.doc === null) {
      void activateTabAndLoad(tab);
      return true;
    }
    if (tab !== active || pendingActiveTabId !== null) showTab(tab);
    return true;
  }

  function newTab(): boolean {
    const tab = makeTab(editor.createSession(""), null);
    tabs.push(tab);
    showTab(tab);
    setStatus("", false);
    return true;
  }

  /** Puts a different document in the active tab's place (open / import / restore in place). */
  function replaceActiveTab(next: DocumentTab): void {
    clearAutosaveTimer(active);
    const index = tabs.indexOf(active);
    tabs[index] = next;
    if (next.path === null && !next.customLabel) {
      // The replaced tab's number is free again.
      next.untitledNumber = nextUntitledNumber(
        tabs
          .filter((t) => t !== next && t.path === null && !t.customLabel)
          .map((t) => t.untitledNumber),
      );
    }
    showTab(next);
    syncWatchedOpenFiles();
  }

  /** Shows a newly made tab: in place of a blank untitled active tab, else as a new tab. */
  function placeNewTab(tab: DocumentTab): void {
    if (isPristine(active)) {
      replaceActiveTab(tab);
    } else {
      tabs.push(tab);
      showTab(tab);
    }
  }

  function isPristine(tab: DocumentTab): boolean {
    return (
      tab.path === null &&
      tab.doc !== null &&
      !editor.isSessionDirty(tab.doc) &&
      editor.getSessionContent(tab.doc).length === 0
    );
  }

  function cycleTab(delta: 1 | -1): boolean {
    if (tabs.length < 2) return false;
    const currentId = pendingActiveTabId ?? active.id;
    const currentIdx = tabs.findIndex((t) => t.id === currentId);
    const nextTab =
      tabs[cycleIndex(currentIdx < 0 ? 0 : currentIdx, tabs.length, delta)];
    activateTab(nextTab.id);
    return true;
  }

  function moveTab(id: string, toIndex: number): boolean {
    const from = tabs.findIndex((t) => t.id === id);
    if (from < 0) return false;
    const reordered = moveItem(tabs, from, toIndex);
    tabs.splice(0, tabs.length, ...reordered);
    renderTabs();
    void persistOpenTabs();
    return true;
  }

  /** Unsaved changes in a tab about to close: true = go ahead and close it. */
  async function settleBeforeClose(tab: DocumentTab): Promise<boolean> {
    if (tab.doc === null) return true;
    const localDirty = editor.isSessionDirty(tab.doc);
    if (!needsAttentionBeforeClose(tab.external, localDirty)) return true;
    // Autosave is on: a synced named file is simply written, as when switching documents.
    if (
      tab.path !== null &&
      currentSettings.autoSave !== false &&
      canAutosave(tab.external)
    ) {
      clearAutosaveTimer(tab);
      const saved = await persistFileToPath(
        tab.path,
        tab,
        editor.getSessionContent(tab.doc),
      );
      if (!saved && tab !== active && tabs.includes(tab)) showTab(tab);
      return saved;
    }
    // Show the tab being asked about.
    if (tab !== active) showTab(tab);
    const label = currentLabels().get(tab.id) ?? "";
    const choice = await askSaveChanges(t("app.confirmCloseTab", { label }));
    if (choice === "cancel" || !tabs.includes(tab)) return false;
    if (choice === "discard") {
      clearAutosaveTimer(tab);
      await clearRecovery(tab.docId).catch(() => null);
      return true;
    }
    if (tab.path !== null && tab.external.status !== "missing") {
      clearAutosaveTimer(tab);
      return persistFileToPath(
        tab.path,
        tab,
        editor.getSessionContent(tab.doc),
      );
    }
    if (tab !== active) showTab(tab);
    return saveDocumentAs();
  }

  let closing = false;
  async function closeTab(id?: string): Promise<boolean> {
    if (closing) return false;
    const tab = findTab(id);
    if (!tab) return false;
    closing = true;
    try {
      if (!(await settleBeforeClose(tab))) return false;
      const index = tabs.indexOf(tab);
      if (index < 0) return true;
      clearAutosaveTimer(tab);
      if (tab.path !== null) {
        closedTabs = pushClosedTab(closedTabs, {
          path: tab.path,
          index,
          cursor: tabCursorOffset(tab),
          scrollTop: tabScrollTop(tab),
        });
      }
      if (pendingActiveTabId === tab.id) pendingActiveTabId = null;
      if (tabs.length === 1) {
        // The last tab: the window stays, with a blank untitled tab.
        tabs.splice(0, 1);
        const blank = makeTab(editor.createSession(""), null);
        tabs.push(blank);
        showTab(blank);
      } else {
        const activeIndex = tabs.indexOf(active);
        const count = tabs.length;
        tabs.splice(index, 1);
        if (tab === active) {
          const next = tabs[activeIndexAfterClose(index, activeIndex, count)];
          if (next.doc === null) {
            void activateTabAndLoad(next);
          } else {
            showTab(next);
          }
        } else {
          renderTabs();
          scheduleMenuSync();
          void persistOpenTabs();
        }
      }
      setStatus("", false);
      syncWatchedOpenFiles();
      return true;
    } finally {
      closing = false;
    }
  }

  // #170: Reopen Closed Tab (⇧⌘T / Ctrl+Shift+T), serialized so rapid presses stay in order.
  let reopenChain: Promise<boolean> = Promise.resolve(false);
  function reopenClosedTab(): Promise<boolean> {
    if (closedTabs.length === 0) return Promise.resolve(false);
    const run = async (): Promise<boolean> => {
      let missingNotice: string | null = null;
      while (closedTabs.length > 0) {
        const entry = closedTabs[closedTabs.length - 1];
        closedTabs = closedTabs.slice(0, -1);
        scheduleMenuSync();

        const existing = tabs.find((t) => t.path === entry.path);
        if (existing) {
          const ok = await activateTabAndLoad(existing);
          if (ok) {
            if (missingNotice) setStatus(missingNotice, true);
            else setStatus("", false);
            return true;
          }
          missingNotice = t("app.reopenTabMissing", {
            path: toNativePath(entry.path),
          });
          continue;
        }

        let snapshot: FileSnapshot;
        try {
          snapshot = await openFileSnapshot(entry.path);
        } catch {
          missingNotice = t("app.reopenTabMissing", {
            path: toNativePath(entry.path),
          });
          continue;
        }
        if (destroyed) return false;

        const raceExisting = tabs.find((t) => t.path === entry.path);
        if (raceExisting) {
          const ok = await activateTabAndLoad(raceExisting);
          if (ok) {
            if (missingNotice) setStatus(missingNotice, true);
            else setStatus("", false);
            return true;
          }
          continue;
        }

        const doc = editor.createSession(snapshot.content);
        applySessionCursor(doc, entry.cursor);
        const tab = makeTab(doc, entry.path, undefined, {
          hash: snapshot.hash,
          mtimeMs: snapshot.mtimeMs,
          size: snapshot.size,
        });
        tab.scrollTop = entry.scrollTop;

        if (tabs.length === 1 && isPristine(tabs[0])) {
          replaceActiveTab(tab);
        } else {
          const insertAt = Math.max(0, Math.min(entry.index, tabs.length));
          tabs.splice(insertAt, 0, tab);
          showTab(tab);
          syncWatchedOpenFiles();
        }
        recordRecentFile(entry.path);
        if (missingNotice) setStatus(missingNotice, true);
        else setStatus("", false);
        return true;
      }

      if (missingNotice) {
        setStatus(missingNotice, true);
      }
      scheduleMenuSync();
      return false;
    };
    const next = reopenChain.then(run, run);
    reopenChain = next;
    return next;
  }

  function openWelcomeDocument(): boolean {
    const existing = tabs.find((tab) => tab.isWelcome && !isTabDirty(tab));
    if (existing) {
      activateTab(existing.id);
      return true;
    }
    const tab = makeTab(
      editor.createSession(getWelcomeContent(), { dirty: false }),
      null,
    );
    tab.customLabel = t("welcome.tabTitle");
    tab.untitledNumber = 0;
    tab.isWelcome = true;
    placeNewTab(tab);
    setStatus("", false);
    return true;
  }

  // Cmd+T new tab, Cmd+Shift+T reopen closed tab, Cmd+W close tab, Ctrl+Tab / Ctrl+Shift+Tab cycle tabs.
  const onTabKeydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      preferences.isOpen() ||
      quickOpen.isOpen() ||
      updater.isOpen() ||
      historyModal.isOpen() ||
      shortcuts.isOpen() ||
      isTemplatePickerOpen()
    )
      return;
    if (
      event.key === "Tab" &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      cycleTab(event.shiftKey ? -1 : 1);
      return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (event.metaKey && event.ctrlKey) return;
    if (event.shiftKey) {
      if (event.code === "KeyT" || event.key.toLowerCase() === "t") {
        event.preventDefault();
        void reopenClosedTab();
      }
      return;
    }
    if (event.code === "KeyT" || event.key.toLowerCase() === "t") {
      event.preventDefault();
      newTab();
    } else if (event.code === "KeyW" || event.key.toLowerCase() === "w") {
      event.preventDefault();
      void closeTab();
    }
  };
  window.addEventListener("keydown", onTabKeydown);

  const windowHandlers = {
    ...handlers,
    onToggleSourceMode: () => {
      editor.toggleSourceMode();
    },
    onToggleCodeLineNumbers: () => {
      editor.toggleCodeLineNumbers();
    },
    onToggleMathAutoNumber: () => {
      editor.toggleMathAutoNumber();
    },
    onToggleFocusMode: () => {
      editor.toggleFocusMode();
    },
    onToggleTypewriterMode: () => {
      editor.toggleTypewriterMode();
    },
    onToggleAutoPairBrackets: () => {
      editor.toggleAutoPairBrackets();
    },
    onToggleAutoPairMarkdown: () => {
      editor.toggleAutoPairMarkdown();
    },
  };

  const wordCounter = createWordCounter({
    view: editor.view,
    parent:
      root.querySelector<HTMLElement>("#statusbar") ??
      statusEl?.parentElement ??
      editorContainer.parentElement ??
      document.body,
  });

  const restoreEditorFocus = (prev: HTMLElement | null) => {
    if (
      prev &&
      prev.isConnected &&
      prev.classList.contains("k-table-cell-content") &&
      editor.view.contentDOM.contains(prev)
    ) {
      prev.focus();
    } else {
      editor.view.focus();
    }
  };

  const quickOpen = createQuickOpen({
    parent: editorContainer.parentElement ?? document.body,
    onOpenFile: (path, mode) => openPath(path, mode),
    onRestoreFocus: restoreEditorFocus,
  });

  const shortcuts = createShortcutsModal({
    parent: document.body,
    onRestoreFocus: restoreEditorFocus,
  });

  // #187: lazy-loaded template picker so template code stays out of the main bundle chunk.
  let templatePicker: TemplatePickerController | null = null;
  let templatePickerPromise: Promise<TemplatePickerController> | null = null;
  const isTemplatePickerOpen = (): boolean => Boolean(templatePicker?.isOpen());

  async function ensureTemplatePicker(): Promise<TemplatePickerController> {
    if (templatePicker) return templatePicker;
    if (!templatePickerPromise) {
      templatePickerPromise = Promise.all([
        import("./templates/template-picker"),
        import("./templates/engine"),
      ])
        .then(([pickerMod, engineMod]) => {
          const ctrl = pickerMod.createTemplatePicker({
            parent: editorContainer.parentElement ?? document.body,
            listTemplates,
            readTemplate,
            getCurrentFolder: () => sidebar.getCurrentFolder(),
            onOpenTemplatesDir: async () => {
              try {
                await openTemplatesDir();
              } catch (err) {
                setStatus(
                  formatErrorMessage(t("app.openTemplatesFolderFailed"), err),
                  true,
                );
              }
            },
            onCreate: async ({ rendered, overrideFilename, targetDir }) => {
              const desiredFilename = overrideFilename ?? rendered.filename;
              if (desiredFilename === null) {
                const doc = editor.createSession(rendered.content, {
                  dirty: true,
                });
                applySessionCursor(doc, rendered.cursorOffset);
                const tab = makeTab(doc, null);
                placeNewTab(tab);
                setStatus("", false);
                return { status: "created" };
              }

              let resolvedDir = targetDir ?? null;
              let targetPath: string;
              if (resolvedDir) {
                targetPath = engineMod.joinDirAndFilename(
                  resolvedDir,
                  desiredFilename,
                );
              } else {
                const folder = sidebar.getCurrentFolder();
                if (folder) {
                  resolvedDir = folder;
                  targetPath = engineMod.joinDirAndFilename(
                    folder,
                    desiredFilename,
                  );
                } else {
                  let picked: string | null;
                  try {
                    picked = await pickSaveFilePath(desiredFilename);
                  } catch (err) {
                    return { status: "error", message: appErrorDetail(err) };
                  }
                  if (!picked) return { status: "cancelled" };
                  targetPath = picked;
                  resolvedDir = engineMod.parentDirOf(picked);
                }
              }

              try {
                const meta = await createFileWithContent(
                  targetPath,
                  rendered.content,
                );
                const openFolder = sidebar.getCurrentFolder();
                if (openFolder) {
                  await sidebar.refresh().catch(() => null);
                  void refreshQuickOpenFolderCache(openFolder);
                }
                const opened = await openPath(meta.path, "tab");
                if (opened) {
                  editor.setCursor(rendered.cursorOffset);
                }
                return { status: "created" };
              } catch (err) {
                const kind = (err as { kind?: string } | null)?.kind;
                if (kind === "AlreadyExists") {
                  const existingFilename = engineMod.basenameOf(targetPath);
                  const effectiveDir =
                    engineMod.parentDirOf(targetPath) || resolvedDir || "";
                  const suggestedFilename =
                    await engineMod.findNonConflictingFilename(
                      effectiveDir,
                      existingFilename,
                      async (candidatePath) => {
                        const state = await statFileSnapshot(
                          candidatePath,
                        ).catch(() => null);
                        return state?.status === "exists";
                      },
                    );
                  return {
                    status: "conflict",
                    existingFilename,
                    suggestedFilename,
                    targetDir: effectiveDir,
                  };
                }
                return { status: "error", message: appErrorDetail(err) };
              }
            },
            onAfterCreate: () => {
              editor.view.focus();
            },
            onRestoreFocus: restoreEditorFocus,
          });
          templatePicker = ctrl;
          return ctrl;
        })
        .catch((err) => {
          templatePickerPromise = null;
          throw err;
        });
    }
    return templatePickerPromise;
  }

  async function openNewFromTemplate(): Promise<void> {
    if (destroyed) return;
    quickOpen.close(false);
    shortcuts.close(false);
    preferences.close();
    historyModal.close();
    const ctrl = await ensureTemplatePicker();
    if (destroyed) {
      ctrl.destroy();
      return;
    }
    await ctrl.open();
  }

  async function openInsertFromTemplate(
    replaceRange?: ReplaceRange,
  ): Promise<void> {
    if (destroyed) return;
    quickOpen.close(false);
    shortcuts.close(false);
    preferences.close();
    historyModal.close();
    const targetTab = active;
    const startDoc = editor.view.state.doc;
    const [ctrl, pickerMod] = await Promise.all([
      ensureTemplatePicker(),
      import("./templates/template-picker"),
    ]);
    if (destroyed || active !== targetTab) {
      if (destroyed) ctrl.destroy();
      return;
    }
    await ctrl.open({
      mode: "insert",
      onInsert: ({ rendered }) => {
        if (active !== targetTab) return { status: "cancelled" };
        const useReplace =
          replaceRange && editor.view.state.doc === startDoc
            ? replaceRange
            : null;
        if (
          !pickerMod.insertRenderedTemplateIntoEditor(
            editor.view,
            rendered,
            useReplace,
          )
        ) {
          return { status: "cancelled" };
        }
        setStatus("", false);
        return { status: "created" };
      },
    });
  }

  const unbindShortcuts = bindWindowShortcuts(window, windowHandlers, () =>
    preferences.isOpen() ||
    quickOpen.isOpen() ||
    updater.isOpen() ||
    historyModal.isOpen() ||
    shortcuts.isOpen() ||
    isTemplatePickerOpen()
      ? null
      : editor.view,
  );

  // #216: after a rename, offer to update the links that pointed at the old path.
  // Loaded on first use, so the startup chunk does not grow.
  type RenameLinksRuntime = {
    flow: { afterRename: (from: string, to: string) => Promise<void> };
    dialog: { destroy: () => void };
  };
  let renameLinksRuntime: Promise<RenameLinksRuntime> | null = null;
  let renameLinksDialogRef: { destroy: () => void } | null = null;
  function loadRenameLinks(): Promise<RenameLinksRuntime> {
    renameLinksRuntime ??= Promise.all([
      import("./sidebar/rename-links"),
      import("./sidebar/rename-links-dialog"),
    ]).then(([{ createRenameLinksFlow }, { createRenameLinksDialog }]) => {
      const dialog = createRenameLinksDialog(document);
      renameLinksDialogRef = dialog;
      const flow = createRenameLinksFlow({
        getFolder: () => sidebar.getCurrentFolder(),
        listMarkdownPaths,
        readFile: openFileSnapshot,
        saveChecked: (path, content, expectedHash) =>
          saveFileChecked(path, content, expectedHash),
        getTabText: (path) => {
          const tab = tabs.find((x) => x.path === path && x.doc !== null);
          return tab?.doc ? editor.getSessionContent(tab.doc) : null;
        },
        openTabPaths: () =>
          tabs.flatMap((x) => (x.path === null ? [] : [x.path])),
        applyTabEdits: (path, edits) => {
          const tab = tabs.find((x) => x.path === path && x.doc !== null);
          if (!tab?.doc) return false;
          editor.applySessionChanges(tab.doc, edits);
          if (isTabDirty(tab) && canAutosave(tab.external)) {
            scheduleNamedAutosave(tab);
          }
          renderTabs();
          return true;
        },
        confirm: (plan) => dialog.confirm(plan),
        report: (plan, outcomes) => dialog.showResults(plan, outcomes),
        onFilesWritten: (paths) => brokenLinks.invalidate(paths),
      });
      return { flow, dialog };
    });
    return renameLinksRuntime;
  }

  const sidebar = createSidebar({
    element: sidebarEl,
    editorView: editor.view,
    onSelectFile: async (path, selectOptions) => {
      // #81 B: click = this tab (a new one when it has unsaved changes); Cmd+click = a new tab.
      await openPath(path, selectOptions?.newTab ? "newTab" : "current");
    },
    onOpenSearchHit: async (hit) => {
      // #73 B / #81 B: an open document is switched to, never reopened.
      if (!(await openPath(hit.path, "tab"))) return;
      const range = lineColumnToRange(
        editor.view.state,
        hit.line,
        hit.column,
        hit.length,
      );
      revealRange(editor.view, range.from, range.to);
    },
    onPathRenamed: (from, to) => {
      // Every open tab follows the rename, so a background autosave never recreates the old path.
      for (const tab of tabs) {
        if (tab.path === null) continue;
        let renamed: string | null = null;
        if (tab.path === from) renamed = to;
        else if (tab.path.startsWith(`${from}/`))
          renamed = `${to}${tab.path.slice(from.length)}`;
        if (renamed === null) continue;
        tab.path = renamed;
        if (tab === active) {
          syncDocumentPath();
          sidebar.setActiveFile(tab.path);
        }
        if (isTabDirty(tab)) {
          scheduleNamedAutosave(tab);
        }
      }
      closedTabs = renameClosedTabs(closedTabs, from, to);
      const renamedRecent = renameRecentFiles(recentFiles, from, to);
      if (
        renamedRecent.length !== recentFiles.length ||
        renamedRecent.some((p, i) => p !== recentFiles[i])
      ) {
        void applyRecentFiles(renamedRecent, true);
      }
      renderTabs();
      syncWatchedOpenFiles();
      void persistOpenTabs();
      brokenLinks.invalidate([from, to]);
      void loadRenameLinks()
        .then(({ flow }) => flow.afterRename(from, to))
        .catch((err: unknown) => {
          setStatus(formatErrorMessage(t("renameLinks.failed"), err), true);
        });
    },
    onPathTrashed: (trashedPath) => {
      for (const tab of [...tabs]) {
        if (tab.path === null) continue;
        if (tab.path !== trashedPath && !tab.path.startsWith(`${trashedPath}/`))
          continue;
        clearAutosaveTimer(tab);
        if (tab.doc === null) {
          const idx = tabs.indexOf(tab);
          if (idx >= 0) tabs.splice(idx, 1);
          continue;
        }
        tab.path = null;
        tab.external = createExternalChangeState(null);
        tab.untitledNumber = nextUntitledNumber(untitledNumbersInUse());
        editor.markSessionDirty(tab.doc);
        if (tab === active) {
          syncDocumentPath();
          renderExternalBanner();
          sidebar.setActiveFile(null);
          setStatus(
            t(IS_WINDOWS ? "app.fileTrashedWindows" : "app.fileTrashed"),
            false,
          );
        }
      }
      const nextClosed = removeClosedTab(closedTabs, trashedPath);
      if (nextClosed.length !== closedTabs.length) {
        closedTabs = nextClosed;
        scheduleMenuSync();
      }
      const prunedRecent = removeRecentFile(recentFiles, trashedPath);
      if (prunedRecent.length !== recentFiles.length) {
        void applyRecentFiles(prunedRecent, true);
      }
      renderTabs();
      syncWatchedOpenFiles();
      void persistOpenTabs();
      brokenLinks.invalidate([trashedPath]);
    },
    onError: (prefix, err) => {
      setStatus(formatErrorMessage(prefix, err), true);
    },
    onLayoutChange: () => scheduleMenuSync(),
    onFolderChange: (folder) => {
      void refreshQuickOpenFolderCache(folder);
    },
    onFolderMutated: (folder) => {
      brokenLinks.invalidate();
      void refreshQuickOpenFolderCache(folder);
    },
  });

  const themeMenu = createThemeMenu({
    parent: editorContainer.parentElement ?? document.body,
    onThemeChange: (themeId) => {
      currentSettings = {
        ...currentSettings,
        theme: themeId,
      };
      scheduleMenuSync();
    },
    onError: (prefix, err) => {
      setStatus(formatErrorMessage(prefix, err), true);
    },
  });

  // ---- #74: layout preferences, zoom, preferences modal, native menu ----

  function applyLayoutSettings(): void {
    if (typeof document === "undefined") return;
    const style = document.documentElement.style;
    style.setProperty(
      "--k-font-size",
      `${clampFontSize(currentSettings.fontSize ?? 17)}px`,
    );
    style.setProperty(
      "--k-max-width",
      `${clampContentWidth(currentSettings.contentWidth ?? 720)}px`,
    );
    editor.view.requestMeasure();
  }

  let zoom = 1;
  let wheelZoomDelta = 0;
  let lastZoomWheelAt = Number.NEGATIVE_INFINITY;
  function setZoom(next: number): void {
    zoom = next;
    wheelZoomDelta = 0;
    void setWebviewZoom(next).catch(() => null);
    setStatus(t("app.zoom", { percent: Math.round(next * 100) }), false);
  }

  // #107: Both macOS and Windows intentionally use Ctrl (never Cmd on macOS)
  // for wheel zoom. On macOS, trackpad pinch emits WebKit gesture* events
  // rather than synthetic ctrl+wheel, so pinch is unaffected here. On Windows,
  // precision touchpad pinch synthesizes dense, small-delta ctrl+wheel events
  // in Chromium/WebView2 (and trackpads / high-resolution mice emit many small
  // wheel events per gesture), so we normalize deltaMode to pixels and
  // accumulate until WHEEL_ZOOM_THRESHOLD_PX (~1 notched mouse wheel click)
  // before stepping one zoom level.
  function onZoomWheel(event: Event): void {
    if (
      !(event instanceof WheelEvent) ||
      !event.cancelable ||
      event.defaultPrevented ||
      !event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      event.deltaY === 0
    ) {
      return;
    }
    event.preventDefault();

    const now = Date.now();
    if (now - lastZoomWheelAt >= WHEEL_ZOOM_RESET_MS) {
      wheelZoomDelta = 0;
    }
    lastZoomWheelAt = now;

    const delta = normalizeWheelDeltaY(event);
    if (
      wheelZoomDelta !== 0 &&
      Math.sign(delta) !== Math.sign(wheelZoomDelta)
    ) {
      wheelZoomDelta = 0;
    }
    wheelZoomDelta += delta;

    if (Math.abs(wheelZoomDelta) < WHEEL_ZOOM_THRESHOLD_PX) {
      return;
    }
    const direction: 1 | -1 = wheelZoomDelta < 0 ? 1 : -1;
    wheelZoomDelta = 0;
    const next = nextZoomLevel(zoom, direction);
    if (next !== zoom) setZoom(next);
  }
  root.addEventListener("wheel", onZoomWheel, { passive: false });

  const preferences = createPreferences({
    getValues: () => ({
      uiLocale: currentSettings.uiLocale ?? getUiLocale(),
      startupBehavior: currentSettings.startupBehavior ?? "restoreFolder",
      autoSave: currentSettings.autoSave ?? true,
      autoCheckUpdates: currentSettings.autoCheckUpdates ?? true,
      historyEnabled: currentSettings.historyEnabled ?? true,
      historyMaxVersions: clampHistoryMaxVersions(
        currentSettings.historyMaxVersions ?? 50,
      ),
      historyMaxTotalMb: clampHistoryMaxTotalMb(
        currentSettings.historyMaxTotalMb ?? 200,
      ),
      fontSize: clampFontSize(currentSettings.fontSize ?? 17),
      contentWidth: clampContentWidth(currentSettings.contentWidth ?? 720),
      autoPairBrackets: editor.isAutoPairBrackets(),
      autoPairMarkdown: editor.isAutoPairMarkdown(),
      smartPaste: editor.isSmartPaste(),
      slashMenu: editor.isSlashMenu(),
      codeLineNumbers: editor.isCodeLineNumbers(),
      mathAutoNumber: editor.isMathAutoNumber(),
      theme: themeMenu.getCurrentTheme(),
      systemDarkTheme: normalizeSystemDarkTheme(
        currentSettings.systemDarkTheme,
      ),
      imageRootDir: editor.getImageRootDir(),
      imageSaveDir: currentSettings.imageSaveDir ?? "",
      templatesDir: currentSettings.templatesDir ?? null,
      uploadOnInsert: Boolean(currentSettings.uploadOnInsert),
      uploadCommand: currentSettings.uploadCommand ?? null,
      uploadArgs: currentSettings.uploadArgs ?? [],
    }),
    getThemes: () =>
      themeMenu
        .getAvailableOptions()
        .map((o) => ({ id: o.id, label: o.label })),
    refresh: async () => {
      await themeMenu.refreshThemes();
      await refreshUploadSettings();
      scheduleMenuSync();
    },
    applyChange: applyPreferencesChange,
    saveUiLocale: async (locale) => {
      await setUiLocale(locale);
      currentSettings = { ...currentSettings, uiLocale: locale };
    },
    restartApp: restartAfterLanguageChange,
    pickImageRootDir: () => pickImageRootDir(),
    clearImageRootDir: () => setImageRootDir(null),
    setImageSaveDir: (path) => setImageSaveDir(path),
    pickImageSaveDir: () => pickImageSaveDir(),
    openThemesDir: async () => {
      try {
        await openThemesDir();
      } catch (err) {
        setStatus(
          formatErrorMessage(t("app.openThemeFolderFailed"), err),
          true,
        );
      }
    },
    pickTemplatesDir: () => pickTemplatesDir(),
    clearTemplatesDir: () => setTemplatesDir(null),
    openTemplatesDir: async () => {
      try {
        await openTemplatesDir();
      } catch (err) {
        setStatus(
          formatErrorMessage(t("app.openTemplatesFolderFailed"), err),
          true,
        );
      }
    },
    getHistoryStats: () => getHistoryStats(),
    clearAllHistory: () => clearAllHistory(),
  });

  const historyModal = createHistoryModal({
    getCurrentDocument: () => ({
      path: active.path,
      label: currentLabels().get(active.id) ?? "",
      content: editor.getContent(),
    }),
    isHistoryEnabled: () => currentSettings.historyEnabled !== false,
    listVersions: (path) => listHistory(path),
    readVersion: (path, versionId) => readHistoryVersion(path, versionId),
    restoreContent: (content) => {
      clearAutosaveTimer(active);
      editor.replaceContentUndoable(content, { skipAutosave: true });
      sidebar.outline.refreshNow();
      wordCounter.flush();
      renderTabs();
      setStatus(shortcutLabel(t("app.historyRestored")), false);
      editor.view.focus();
    },
    onRestoreFocus: () => {
      editor.view.focus();
    },
  });

  const updater = createUpdater({
    checkForUpdate,
    prepareForRestart: async () => {
      if (!(await requestCloseWindow())) return false;
      for (const tab of tabs) clearAutosaveTimer(tab);
      await persistOpenTabs(true);
      return true;
    },
    restartApp,
    restoreRecoveryAfterFailedInstall: restoreDirtyRecoveries,
  });

  async function applyPreferencesChange(
    patch: PreferencesPatch,
  ): Promise<void> {
    if (patch.theme !== undefined)
      await themeMenu.selectTheme(patch.theme, true);
    if (patch.autoPairBrackets !== undefined)
      editor.setAutoPairBrackets(patch.autoPairBrackets, true);
    if (patch.autoPairMarkdown !== undefined)
      editor.setAutoPairMarkdown(patch.autoPairMarkdown, true);
    if (patch.smartPaste !== undefined)
      editor.setSmartPaste(patch.smartPaste, true);
    if (patch.slashMenu !== undefined)
      editor.setSlashMenu(patch.slashMenu, true);
    if (patch.codeLineNumbers !== undefined)
      editor.setCodeLineNumbers(patch.codeLineNumbers, true);
    if (patch.mathAutoNumber !== undefined)
      editor.setMathAutoNumber(patch.mathAutoNumber, true);
    const plain: Partial<Settings> = {};
    if (patch.systemDarkTheme !== undefined)
      plain.systemDarkTheme = normalizeSystemDarkTheme(patch.systemDarkTheme);
    if (patch.startupBehavior !== undefined)
      plain.startupBehavior = patch.startupBehavior;
    if (patch.autoSave !== undefined) plain.autoSave = patch.autoSave;
    if (patch.autoCheckUpdates !== undefined)
      plain.autoCheckUpdates = patch.autoCheckUpdates;
    if (patch.historyEnabled !== undefined)
      plain.historyEnabled = patch.historyEnabled;
    if (patch.historyMaxVersions !== undefined)
      plain.historyMaxVersions = clampHistoryMaxVersions(
        patch.historyMaxVersions,
      );
    if (patch.historyMaxTotalMb !== undefined)
      plain.historyMaxTotalMb = clampHistoryMaxTotalMb(patch.historyMaxTotalMb);
    if (patch.fontSize !== undefined)
      plain.fontSize = clampFontSize(patch.fontSize);
    if (patch.contentWidth !== undefined)
      plain.contentWidth = clampContentWidth(patch.contentWidth);
    if (patch.uploadOnInsert !== undefined)
      plain.uploadOnInsert = patch.uploadOnInsert;
    if (Object.keys(plain).length > 0) {
      currentSettings = { ...currentSettings, ...plain };
      if (plain.systemDarkTheme !== undefined)
        applySystemDarkTheme(plain.systemDarkTheme);
      if (plain.fontSize !== undefined || plain.contentWidth !== undefined)
        applyLayoutSettings();
      for (const tab of tabs) {
        if (plain.autoSave === true && isTabDirty(tab))
          scheduleNamedAutosave(tab);
        if (plain.autoSave === false) clearAutosaveTimer(tab);
      }
      await persistEditorSettingPatch(plain);
    }
  }

  function computeMenuState(): MenuSyncState {
    const sidebarVisible = sidebar.isVisible();
    return {
      checks: {
        "view.sourceMode": editor.isSourceMode(),
        "view.sidebar": sidebarVisible,
        "view.outline": sidebarVisible && sidebar.getTab() === "outline",
        "view.focusMode": editor.isFocusMode(),
        "view.typewriterMode": editor.isTypewriterMode(),
        "view.codeLineNumbers": editor.isCodeLineNumbers(),
        "view.mathAutoNumber": editor.isMathAutoNumber(),
      },
      enabled: {
        "file.reopenClosedTab": closedTabs.length > 0,
      },
      theme: themeMenu.getCurrentTheme(),
      themes: themeMenu
        .getAvailableOptions()
        .map((o) => ({ id: o.id, label: o.label })),
      recentFiles: recentMenuEntries(recentFiles),
    };
  }

  let lastMenuStateJson = "";
  let menuSyncTimer: ReturnType<typeof setTimeout> | null = null;
  /** Coalesces state changes into one sync_menu_state call; `force` resends unchanged state. */
  function scheduleMenuSync(force = false): void {
    if (force) lastMenuStateJson = "";
    if (menuSyncTimer !== null) return;
    menuSyncTimer = setTimeout(() => {
      menuSyncTimer = null;
      if (destroyed) return;
      preferences.sync();
      const state = computeMenuState();
      const json = JSON.stringify(state);
      if (json === lastMenuStateJson) return;
      lastMenuStateJson = json;
      void syncMenuState(state).catch(() => null);
    }, 0);
  }

  /** Editing command: runs on the editor and gives it focus unless focus is already inside (e.g. a table cell). */
  const onEditor =
    (
      run: (view: EditorView, context?: MenuActionContext) => unknown,
    ): MenuCommand =>
    (_arg, context) => {
      const { view } = editor;
      const finish = (result: unknown) => {
        if (!view.dom.contains(document.activeElement)) view.focus();
        return result;
      };
      if (context?.replaceRange) {
        const range = context.replaceRange;
        const loaded = getLoadedSlashMenuRegistry();
        if (loaded) {
          return finish(
            loaded.runEditorCommandReplacingRange(view, range, (v) =>
              run(v, context),
            ),
          );
        }
        return loadSlashMenuRegistry().then((mod) =>
          finish(
            mod.runEditorCommandReplacingRange(view, range, (v) =>
              run(v, context),
            ),
          ),
        );
      }
      return finish(run(view, context));
    };

  const onLazySlashCommand =
    (
      pick: (
        mod: typeof import("./editor/slash-menu-registry"),
      ) => (view: EditorView) => unknown,
    ): MenuCommand =>
    (_arg, context) => {
      const run = (mod: typeof import("./editor/slash-menu-registry")) =>
        onEditor(pick(mod))(null, context);
      const loaded = getLoadedSlashMenuRegistry();
      return loaded ? run(loaded) : loadSlashMenuRegistry().then(run);
    };

  async function toggleOutline(): Promise<void> {
    if (sidebar.isVisible() && sidebar.getTab() === "outline") {
      await sidebar.setVisible(false);
      return;
    }
    await sidebar.setTab("outline");
    if (!sidebar.isVisible()) await sidebar.setVisible(true);
  }

  let closeSlides: (() => void) | null = null;
  function toggleSlides() {
    if (closeSlides) return closeSlides();
    if (
      editor.view.composing ||
      preferences.isOpen() ||
      quickOpen.isOpen() ||
      updater.isOpen() ||
      historyModal.isOpen() ||
      shortcuts.isOpen() ||
      isTemplatePickerOpen() ||
      document.querySelector("dialog[open]")
    )
      return;
    const prev = document.activeElement;
    closeSlides = openSlideViewer(
      editor.view.state,
      editor.isMathAutoNumber(),
      () => {
        closeSlides = null;
        if (!destroyed)
          restoreEditorFocus(prev instanceof HTMLElement ? prev : null);
      },
    );
  }

  // Same handlers as the keyboard shortcuts (keymaps.ts / the keydown listeners below).
  const menuCommands: Record<string, MenuCommand> = {
    "app.checkForUpdates": () => {
      quickOpen.close(false);
      shortcuts.close(false);
      templatePicker?.close(false);
      return updater.checkForUpdates({ manual: true });
    },
    "app.preferences": () => {
      quickOpen.close(false);
      shortcuts.close(false);
      templatePicker?.close(false);
      return preferences.open();
    },
    "file.new": () => newDocument(),
    "file.newTab": () => newTab(),
    "file.newFromTemplate": () => openNewFromTemplate(),
    "file.reopenClosedTab": () => reopenClosedTab(),
    "file.closeTab": () => (closeSlides ? closeSlides() : closeTab()),
    "window.nextTab": () => cycleTab(1),
    "window.previousTab": () => cycleTab(-1),
    "app.quit": () => quit(),
    "file.open": () => openDocument(),
    "file.quickOpen": () => {
      if (!preferences.isOpen() && !updater.isOpen()) {
        shortcuts.close(false);
        templatePicker?.close(false);
        quickOpen.toggle();
      }
    },
    "file.openRecent": (path) => (path ? openPath(path, "tab") : false),
    "file.clearRecent": () => clearRecentFiles(),
    "file.openFolder": (path) => sidebar.openFolder(path || undefined),
    "file.save": () => saveDocument(),
    "file.saveAs": () => saveDocumentAs(),
    "file.versionHistory": () => {
      quickOpen.close(false);
      templatePicker?.close(false);
      preferences.close();
      return historyModal.open();
    },
    "file.exportPdf": () => exportDocumentPdf(),
    "file.exportPandoc": () => exportDocumentAs(),
    "file.import": () => importDocument(),
    "edit.copyRichText": () => copyRichText(),
    "edit.pastePlainText": () => pastePlainText(),
    "edit.find": () => openFind(editor.view),
    "edit.replace": () => openFind(editor.view, { replace: true }),
    "edit.findNext": () => findNextMatch(editor.view),
    "edit.findPrevious": () => findPreviousMatch(editor.view),
    "edit.findInFolder": () => sidebar.openSearch(),
    "para.heading1": onEditor((v) => setHeadingLevel(v, 1)),
    "para.heading2": onEditor((v) => setHeadingLevel(v, 2)),
    "para.heading3": onEditor((v) => setHeadingLevel(v, 3)),
    "para.heading4": onEditor((v) => setHeadingLevel(v, 4)),
    "para.heading5": onEditor((v) => setHeadingLevel(v, 5)),
    "para.heading6": onEditor((v) => setHeadingLevel(v, 6)),
    "para.paragraph": onEditor((v) => setHeadingLevel(v, 0)),
    "para.orderedList": onEditor(toggleOrderedList),
    "para.bulletList": onEditor(toggleBulletList),
    "para.taskList": onEditor(toggleTaskList),
    "para.table": (_arg, ctx) =>
      import("./editor/table-insert-dialog").then((m) =>
        m.openInsertTableDialog(editor.view, {
          replaceRange: ctx?.replaceRange,
        }),
      ),
    "para.codeBlock": onEditor((v, ctx) =>
      insertCodeBlock(v, { cursorAtLang: Boolean(ctx?.fromSlashMenu) }),
    ),
    "para.codeSnippet": (_arg, ctx) => {
      void openSnippetDialog({ replaceRange: ctx?.replaceRange });
    },
    "para.mathBlock": onEditor(insertMathBlock),
    "para.mermaid": onLazySlashCommand((m) => m.insertMermaidBlock),
    "para.horizontalRule": onLazySlashCommand((m) => m.insertHorizontalRule),
    "para.footnote": onLazySlashCommand((m) => m.insertFootnote),
    "para.image": (_arg, ctx) => pickAndInsertImage(ctx?.replaceRange),
    "para.insertTemplate": (_arg, ctx) =>
      openInsertFromTemplate(ctx?.replaceRange),
    "para.quote": onEditor(toggleBlockquote),
    "fmt.bold": onEditor(toggleStrong),
    "fmt.italic": onEditor(toggleEmphasis),
    "fmt.code": onEditor(toggleInlineCode),
    "fmt.strike": onEditor(toggleStrikethrough),
    "fmt.link": onEditor(toggleLink),
    "view.slides": toggleSlides,
    "view.sourceMode": () => windowHandlers.onToggleSourceMode(),
    "view.sidebar": () => sidebar.toggleVisible(),
    "view.outline": () => toggleOutline(),
    "view.focusMode": () => windowHandlers.onToggleFocusMode(),
    "view.typewriterMode": () => windowHandlers.onToggleTypewriterMode(),
    "view.codeLineNumbers": () => windowHandlers.onToggleCodeLineNumbers(),
    "view.mathAutoNumber": () => windowHandlers.onToggleMathAutoNumber(),
    "view.cycleTheme": () => themeMenu.cycleTheme(),
    "view.setTheme": (themeId) =>
      themeId ? themeMenu.selectTheme(themeId, true) : false,
    "view.actualSize": () => setZoom(1),
    "view.zoomIn": () => setZoom(nextZoomLevel(zoom, 1)),
    "view.zoomOut": () => setZoom(nextZoomLevel(zoom, -1)),
    "help.shortcuts": () => {
      if (!preferences.isOpen() && !updater.isOpen()) {
        quickOpen.close(false);
        templatePicker?.close(false);
        shortcuts.toggle();
      }
    },
    "help.welcome": () => {
      shortcuts.close(false);
      quickOpen.close(false);
      templatePicker?.close(false);
      return openWelcomeDocument();
    },
  };

  const menu = createMenuDispatcher({
    commands: menuCommands,
    target: window,
    // While preferences, Quick Open, updater, or shortcuts is open, editing commands would act on the hidden document.
    canRun: (action) =>
      (!closeSlides ||
        ["view.slides", "file.closeTab", "app.quit"].includes(action)) &&
      !(
        (preferences.isOpen() ||
          quickOpen.isOpen() ||
          updater.isOpen() ||
          historyModal.isOpen() ||
          shortcuts.isOpen() ||
          isTemplatePickerOpen()) &&
        /^(edit|para|fmt)\./.test(action)
      ),
    afterRun: () => scheduleMenuSync(true),
  });

  // #104: Cmd+P / Ctrl+P toggles Quick Open (also offered by 檔案 > 快速開啟…).
  const onQuickOpenKeydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      preferences.isOpen() ||
      updater.isOpen() ||
      historyModal.isOpen() ||
      isTemplatePickerOpen()
    )
      return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey)
      return;
    if (event.metaKey && event.ctrlKey) return;
    if (event.code !== "KeyP" && event.key.toLowerCase() !== "p") return;
    event.preventDefault();
    shortcuts.close(false);
    quickOpen.toggle();
  };
  window.addEventListener("keydown", onQuickOpenKeydown);

  // #147: Cmd+Opt+/ / Ctrl+Alt+/ toggles the keyboard shortcuts cheatsheet.
  const onShortcutsKeydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      preferences.isOpen() ||
      updater.isOpen() ||
      isTemplatePickerOpen()
    )
      return;
    if (!(event.metaKey || event.ctrlKey) || !event.altKey || event.shiftKey)
      return;
    if (event.metaKey && event.ctrlKey) return;
    if (event.code !== "Slash" && event.key !== "/") return;
    event.preventDefault();
    quickOpen.close(false);
    shortcuts.toggle();
  };
  window.addEventListener("keydown", onShortcutsKeydown);

  // Cmd+, opens the preferences (also offered by the native menu; see menu-dispatch.ts).
  const onPreferencesKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey)
      return;
    if (event.code !== "Comma" && event.key !== ",") return;
    event.preventDefault();
    quickOpen.close(false);
    historyModal.close();
    shortcuts.close(false);
    templatePicker?.close(false);
    void preferences.open();
  };
  window.addEventListener("keydown", onPreferencesKeydown);

  // Windows-only top-left floating quick controls (toggle sidebar + open Markdown file).
  // Kept on Windows alongside the native menu bar; macOS does not show these.
  let navWidgetEl: HTMLDivElement | null = null;
  if (options?.showQuickButtons ?? IS_WINDOWS) {
    navWidgetEl = document.createElement("div");
    navWidgetEl.className = "k-sidebar-toggle-widget";

    const sidebarToggleBtn = document.createElement("button");
    sidebarToggleBtn.type = "button";
    sidebarToggleBtn.className = "k-theme-btn";
    sidebarToggleBtn.dataset.testid = "sidebar-toggle-button";
    sidebarToggleBtn.title = shortcutLabel(t("app.toggleSidebarShortcut"));
    sidebarToggleBtn.setAttribute("aria-label", t("app.toggleSidebar"));
    sidebarToggleBtn.innerHTML = `<svg class="k-icon" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 4v16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    sidebarToggleBtn.addEventListener("click", () => {
      void sidebar.toggleVisible();
    });

    const openFileQuickBtn = document.createElement("button");
    openFileQuickBtn.type = "button";
    openFileQuickBtn.className = "k-theme-btn";
    openFileQuickBtn.dataset.testid = "open-file-button";
    openFileQuickBtn.title = shortcutLabel(t("app.openFileShortcut"));
    openFileQuickBtn.setAttribute("aria-label", t("app.openFile"));
    openFileQuickBtn.innerHTML = `<svg class="k-icon" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 3v6h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    openFileQuickBtn.addEventListener("click", () => {
      void openDocument();
    });

    navWidgetEl.append(sidebarToggleBtn, openFileQuickBtn);
    (editorContainer.parentElement ?? document.body).appendChild(navWidgetEl);
  }

  // #89: fallback keydown handlers for menu accelerators (also deduplicated by
  // menu-dispatch.ts on macOS and Windows so a press never runs twice).
  const onMenuShortcutKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (
      event.key === "F5" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      if (!event.repeat && !isImeKey(event)) toggleSlides();
      return;
    }
    // Windows Alt+F4: settle unsaved changes across all tabs before closing.
    if (
      IS_WINDOWS &&
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === "F4" || event.code === "F4")
    ) {
      event.preventDefault();
      void quit();
      return;
    }
    const mod =
      (event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey);
    if (!mod) return;
    if (
      !event.altKey &&
      !event.shiftKey &&
      (event.code === "KeyQ" || event.key.toLowerCase() === "q")
    ) {
      event.preventDefault();
      void quit();
      return;
    }
    if (!event.altKey && event.shiftKey) {
      if (event.code === "Digit1") {
        event.preventDefault();
        void toggleOutline();
        return;
      }
      if (event.code === "Digit0") {
        event.preventDefault();
        setZoom(1);
        return;
      }
      if (event.code === "Equal") {
        event.preventDefault();
        setZoom(nextZoomLevel(zoom, 1));
        return;
      }
      if (event.code === "Minus") {
        event.preventDefault();
        setZoom(nextZoomLevel(zoom, -1));
        return;
      }
    }
    if (
      preferences.isOpen() ||
      quickOpen.isOpen() ||
      updater.isOpen() ||
      historyModal.isOpen() ||
      shortcuts.isOpen() ||
      isTemplatePickerOpen()
    )
      return;
    if (event.altKey && event.shiftKey && event.code === "KeyC") {
      event.preventDefault();
      void copyRichText();
      return;
    }
    if (event.altKey && event.shiftKey && event.code === "KeyV") {
      event.preventDefault();
      void pastePlainText();
      return;
    }
    if (event.code === "KeyF" && !event.shiftKey) {
      event.preventDefault();
      openFind(editor.view, { replace: event.altKey });
    } else if (event.code === "KeyG" && !event.altKey) {
      event.preventDefault();
      if (event.shiftKey) findPreviousMatch(editor.view);
      else findNextMatch(editor.view);
    }
  };
  window.addEventListener("keydown", onMenuShortcutKeydown);

  const onSidebarKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    // #170: Switch to Next Theme — Ctrl+Cmd+T on macOS, Ctrl+Alt+Shift+T on Windows/Linux.
    const isThemeCycleShortcut = USES_CTRL
      ? event.ctrlKey && !event.metaKey && event.altKey && event.shiftKey
      : event.ctrlKey && event.metaKey && !event.altKey && !event.shiftKey;
    if (
      isThemeCycleShortcut &&
      (event.code === "KeyT" || event.key.toLowerCase() === "t")
    ) {
      event.preventDefault();
      void themeMenu.cycleTheme();
      return;
    }
    if (
      !(event.metaKey || event.ctrlKey) ||
      (event.metaKey && event.ctrlKey) ||
      !event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "l") {
      event.preventDefault();
      void sidebar.toggleVisible();
    } else if (key === "o") {
      event.preventDefault();
      void sidebar.openFolder();
    } else if (key === "e" || event.code === "KeyE") {
      event.preventDefault();
      void exportDocumentPdf();
    } else if (key === "f" || event.code === "KeyF") {
      // #73 B: folder search.
      event.preventDefault();
      void sidebar.openSearch();
    }
  };
  window.addEventListener("keydown", onSidebarKeydown);

  async function setImageRootDir(path: string | null): Promise<void> {
    const normalized = path && path.trim() ? path.trim() : null;
    editor.setImageRootDir(normalized);
    setStatus(
      normalized
        ? t("app.imageRoot", { path: toNativePath(normalized) })
        : t("app.imageRootCleared"),
      false,
    );
    await persistEditorSettingPatch({ imageRootDir: normalized });
    if (!normalized) return;
    try {
      await allowAssetDir(normalized);
    } catch (err) {
      // Kept as the setting (images show their fallback), but say why.
      if (isAssetDirTooBroadError(err)) {
        setStatus(
          t("app.imageRootTooBroad", { path: toNativePath(normalized) }),
          true,
        );
      }
    }
  }

  async function pickImageRootDir(): Promise<boolean> {
    let picked: string | null;
    try {
      picked = await pickOpenFolderPath();
    } catch (err) {
      setStatus(formatErrorMessage(t("app.setImageRootFailed"), err), true);
      return false;
    }
    if (!picked) return false;
    await setImageRootDir(picked);
    return true;
  }

  async function setImageSaveDir(raw: string): Promise<void> {
    const candidate = raw.includes("\0") ? raw : raw.trim();
    const nextSettings: Settings = {
      ...currentSettings,
      theme: themeMenu.getCurrentTheme(),
      sidebarVisible: sidebar.isVisible(),
      sidebarTab: sidebar.getTab(),
      lastFolder: sidebar.getCurrentFolder() ?? currentSettings.lastFolder,
      sourceMode: editor.isSourceMode(),
      codeLineNumbers: editor.isCodeLineNumbers(),
      mathAutoNumber: editor.isMathAutoNumber(),
      imageRootDir: editor.getImageRootDir(),
      focusMode: editor.isFocusMode(),
      typewriterMode: editor.isTypewriterMode(),
      autoPairBrackets: editor.isAutoPairBrackets(),
      autoPairMarkdown: editor.isAutoPairMarkdown(),
      smartPaste: editor.isSmartPaste(),
      slashMenu: editor.isSlashMenu(),
      recentFiles: [...recentFiles],
      imageSaveDir: candidate,
    };
    await setSettings(nextSettings);
    const normalized = candidate.trim();
    currentSettings = { ...nextSettings, imageSaveDir: normalized };
    setStatus(
      normalized
        ? t("app.imageSaveDir", { path: toNativePath(normalized) })
        : t("app.imageSaveDirReset"),
      false,
    );
    scheduleMenuSync();
  }

  async function pickImageSaveDir(): Promise<boolean> {
    let picked: string | null;
    try {
      picked = await pickOpenFolderPath();
    } catch (err) {
      setStatus(formatErrorMessage(t("app.setImageSaveDirFailed"), err), true);
      throw err;
    }
    if (!picked) return false;
    await setImageSaveDir(picked);
    return true;
  }

  async function setTemplatesDir(path: string | null): Promise<void> {
    const normalized = path && path.trim() ? path.trim() : null;
    currentSettings = { ...currentSettings, templatesDir: normalized };
    setStatus(
      normalized
        ? t("app.templatesDir", { path: toNativePath(normalized) })
        : t("app.templatesDirReset"),
      false,
    );
    await persistEditorSettingPatch({ templatesDir: normalized });
  }

  async function pickTemplatesDir(): Promise<boolean> {
    let picked: string | null;
    try {
      picked = await pickOpenFolderPath();
    } catch (err) {
      setStatus(formatErrorMessage(t("app.setTemplatesDirFailed"), err), true);
      return false;
    }
    if (!picked) return false;
    await setTemplatesDir(picked);
    return true;
  }

  // IM-04: Cmd+Opt+R picks the image root folder, Cmd+Opt+Shift+R clears it.
  // event.code is used because Option changes event.key on macOS.
  const onImageRootKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (!(event.metaKey || event.ctrlKey) || !event.altKey) return;
    if (event.code !== "KeyR" && event.key.toLowerCase() !== "r") return;
    event.preventDefault();
    if (event.shiftKey) {
      void setImageRootDir(null);
    } else {
      void pickImageRootDir();
    }
  };
  window.addEventListener("keydown", onImageRootKeydown);

  async function isPandocAvailable(): Promise<boolean> {
    const status = await pandocStatus().catch(() => null);
    if (status?.available) return true;
    const { pandocMissingMessage } = await import("./export/pandoc");
    setStatus(pandocMissingMessage(), true);
    return false;
  }

  let exportingPandoc = false;

  async function exportDocumentAs(
    format?: PandocFormat,
    explicitPath?: string,
  ): Promise<boolean> {
    if (exportingPandoc) return false;
    exportingPandoc = true;
    try {
      if (!(await isPandocAvailable())) return false;
      const [pandoc, picker] = await Promise.all([
        import("./export/pandoc"),
        format ? Promise.resolve(null) : import("./export/format-picker"),
      ]);
      const chosen = format ?? (await picker!.pickExportFormat());
      if (!chosen) return false;
      const info = pandoc.formatInfo(chosen);
      const docPath = active.path;
      let outPath: string | null;
      try {
        outPath =
          explicitPath ??
          (await pickSaveExportPath(
            pandoc.defaultExportPath(docPath, chosen),
            info.label,
            info.ext,
          ));
      } catch (err) {
        setStatus(pandoc.pandocErrorMessage("export", err), true);
        return false;
      }
      if (!outPath) return false;
      outPath = pandoc.ensureExportExtension(outPath, chosen);
      setStatus(pandoc.exportingMessage(), false);
      try {
        const prepared = pandoc.prepareMarkdownForPandoc(
          editor.getContent(),
          docPath,
          editor.getImageRootDir(),
        );
        const meta = await exportPandoc({
          docPath,
          markdown: prepared.markdown,
          format: chosen,
          outPath,
          imageRoot: prepared.imageRoot,
          toc: prepared.toc,
        });
        setStatus(
          pandoc.exportedMessage(chosen, meta.path),
          false,
          revealStatusOptions(meta.path, pandoc),
        );
        return true;
      } catch (err) {
        setStatus(pandoc.pandocErrorMessage("export", err), true);
        return false;
      }
    } finally {
      exportingPandoc = false;
    }
  }

  let importing = false;

  async function importDocument(explicitPath?: string): Promise<boolean> {
    if (importing) return false;
    importing = true;
    try {
      if (!(await isPandocAvailable())) return false;
      const pandoc = await import("./export/pandoc");
      let source: string | null;
      try {
        source =
          explicitPath ??
          (await pickImportPath(pandoc.PANDOC_IMPORT_EXTENSIONS));
      } catch (err) {
        setStatus(pandoc.pandocErrorMessage("import", err), true);
        return false;
      }
      if (!source) return false;
      setStatus(pandoc.importingMessage(), false);
      let markdown: string;
      try {
        const result = await importPandoc(source);
        markdown = result.markdown;
        if (result.mediaDir) {
          await allowAssetDir(result.mediaDir).catch(() => null);
        }
      } catch (err) {
        setStatus(pandoc.pandocErrorMessage("import", err), true);
        return false;
      }
      // #81 B: a new untitled tab (or the blank one).
      placeNewTab(
        makeTab(editor.createSession(markdown, { dirty: true }), null),
      );
      setStatus(
        pandoc.importedMessage(source),
        false,
        revealStatusOptions(source, pandoc),
      );
      return true;
    } finally {
      importing = false;
    }
  }

  // EX-02 / EX-03: Cmd+Opt+E export via Pandoc, Cmd+Opt+I import.
  // event.code is used because Option changes event.key on macOS.
  const onPandocKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (!(event.metaKey || event.ctrlKey) || !event.altKey || event.shiftKey)
      return;
    if (event.code === "KeyE") {
      event.preventDefault();
      void exportDocumentAs();
    } else if (event.code === "KeyI") {
      event.preventDefault();
      void importDocument();
    } else if (event.code === "KeyU") {
      // IM-05: Cmd+Opt+U uploads images to the configured image host.
      event.preventDefault();
      void uploadDocumentImages();
    }
  };
  window.addEventListener("keydown", onPandocKeydown);

  // #81: every untitled tab with changes has its own recovery file (its docId), not just the active one.
  const recoveryInterval = setInterval(() => {
    for (const tab of tabs) {
      if (
        tab.path !== null ||
        tab.doc === null ||
        !editor.isSessionDirty(tab.doc)
      )
        continue;
      const content = editor.getSessionContent(tab.doc);
      if (content.length > 0) {
        void writeRecovery(tab.docId, content, null).catch((err) => {
          setStatus(
            formatErrorMessage(t("app.writeRecoveryFailed"), err),
            true,
          );
        });
      }
    }
  }, UNTITLED_RECOVERY_INTERVAL_MS);

  async function insertImportedImages(
    pos: number,
    importers: Array<(docPath: string) => Promise<string>>,
    replaceRange?: ReplaceRange,
  ): Promise<boolean> {
    const targetTab = active;
    const docPath = targetTab.path;
    if (docPath === null) {
      setStatus(t("app.saveBeforeImage"), true);
      return false;
    }
    const relativePaths: string[] = [];
    let lastError: unknown = null;
    for (const run of importers) {
      try {
        relativePaths.push(await run(docPath));
      } catch (err) {
        lastError = err;
      }
    }
    if (relativePaths.length === 0) {
      if (lastError !== null) {
        setStatus(
          formatErrorMessage(t("app.insertImageFailed"), lastError),
          true,
        );
      }
      return false;
    }
    if (active !== targetTab || active.path !== docPath) return false;
    const { view } = editor;
    const anchor = Math.min(pos, view.state.doc.length);
    const lengthBefore = view.state.doc.length;
    if (replaceRange) {
      const reg = await loadSlashMenuRegistry();
      if (active !== targetTab || active.path !== docPath) return false;
      reg.replaceRangeWithImages(view, replaceRange, (v, pos) =>
        insertImageMarkdown(v, pos, relativePaths),
      );
    } else {
      insertImageMarkdown(view, anchor, relativePaths);
    }
    if (lastError !== null) {
      setStatus(
        formatErrorMessage(t("app.insertSomeImagesFailed"), lastError),
        true,
      );
    } else {
      setStatus("", false);
    }
    const settings = await refreshUploadSettings();
    if (
      settings.uploadOnInsert &&
      !(settings.imageSaveDir ?? "").trim() &&
      lastError === null &&
      active === targetTab &&
      active.path === docPath
    ) {
      const insertedFrom = replaceRange
        ? Math.min(
            view.state.doc.lineAt(
              Math.min(replaceRange.from, view.state.doc.length),
            ).from,
            view.state.selection.main.head,
          )
        : anchor;
      const insertedTo = replaceRange
        ? view.state.selection.main.head
        : anchor + (view.state.doc.length - lengthBefore);
      const { collectUploadTargetsInRange } = await import(
        "./editor/image-upload"
      );
      await runImageUpload(
        collectUploadTargetsInRange(view.state, insertedFrom, insertedTo),
      );
    }
    return true;
  }

  async function pickAndInsertImage(
    replaceRange?: ReplaceRange,
  ): Promise<boolean> {
    const targetTab = active;
    if (targetTab.path === null) {
      setStatus(t("app.saveBeforeImage"), true);
      return false;
    }
    const startDoc = editor.view.state.doc;
    let picked: string | null;
    try {
      picked = await pickOpenImagePath();
    } catch (err) {
      setStatus(formatErrorMessage(t("app.insertImageFailed"), err), true);
      return false;
    }
    if (!picked || destroyed || active !== targetTab) return false;
    const activeReplaceRange =
      replaceRange && editor.view.state.doc === startDoc
        ? replaceRange
        : undefined;
    const pos = activeReplaceRange
      ? activeReplaceRange.from
      : editor.view.state.selection.main.head;
    return insertImportedImages(
      pos,
      [
        async (docPath: string) =>
          (await importImage(docPath, picked)).relativePath,
      ],
      activeReplaceRange,
    );
  }

  /** Upload settings are read from disk each time (settings.json may have been edited). */
  async function refreshUploadSettings(): Promise<Settings> {
    const fresh = await getSettings().catch(() => null);
    if (fresh) {
      currentSettings = {
        ...currentSettings,
        imageSaveDir: fresh.imageSaveDir ?? "",
        uploadCommand: fresh.uploadCommand ?? null,
        uploadArgs: fresh.uploadArgs ?? [],
        uploadOnInsert: Boolean(fresh.uploadOnInsert),
      };
    }
    return currentSettings;
  }

  let uploadingImages = false;

  async function runImageUpload(targets?: UploadTarget[]): Promise<boolean> {
    if (uploadingImages) return false;
    uploadingImages = true;
    try {
      const [settings, { uploadImagesInEditor }] = await Promise.all([
        refreshUploadSettings(),
        import("./editor/image-upload"),
      ]);
      const result = await uploadImagesInEditor({
        view: editor.view,
        uploader: settings.uploadCommand,
        upload: uploadImages,
        setStatus,
        targets,
        notConfiguredMessage: t("errors.upload.notConfigured"),
      });
      return result.error === null && result.replaced > 0;
    } finally {
      uploadingImages = false;
    }
  }

  async function uploadDocumentImages(): Promise<boolean> {
    return runImageUpload();
  }

  async function dropImageFiles(
    paths: string[],
    position?: { x: number; y: number },
  ): Promise<boolean> {
    const imagePaths = paths.filter((p) => isImageFilePath(p));
    if (imagePaths.length === 0) return false;
    const { view } = editor;
    let pos: number | null = null;
    if (position) {
      try {
        pos = view.posAtCoords(position);
      } catch {
        pos = null;
      }
    }
    if (pos === null) pos = view.state.selection.main.head;
    return insertImportedImages(
      pos,
      imagePaths.map(
        (sourcePath) => async (docPath: string) =>
          (await importImage(docPath, sourcePath)).relativePath,
      ),
    );
  }

  async function insertPastedImages(
    files: File[],
    pos: number,
  ): Promise<boolean> {
    return insertImportedImages(
      pos,
      files.map((file) => async (docPath: string) => {
        const ext = imageExtFromMime(file.type) ?? "png";
        const bytes = await readFileAsBase64(file);
        return (await importImageBytes(docPath, bytes, ext)).relativePath;
      }),
    );
  }

  let unlistenFileDrop: (() => void) | null = null;
  let unlistenOpenFiles: (() => void) | null = null;
  let unlistenMenu: (() => void) | null = null;
  let startupUpdateTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  function openTabStates() {
    return tabs.map((t) => ({
      id: t.id,
      path: t.path,
      dirty: isTabDirty(t),
      pristine: isPristine(t),
    }));
  }

  /**
   * #81 B: opens `path` per the tab rules (see resolveOpenTarget): an open file
   * is switched to, a blank untitled tab is reused, otherwise `mode` decides.
   * Nothing is ever replaced while it has unsaved changes, so there is no prompt.
   */
  async function openPath(path: string, mode: OpenMode): Promise<boolean> {
    const already = resolveOpenTarget(openTabStates(), active.id, path, mode);
    if (already.kind === "existing") {
      const existing = findTab(already.id);
      if (existing) {
        const ok = await activateTabAndLoad(existing);
        if (!ok) return false;
      }
      recordRecentFile(path);
      setStatus("", false);
      return true;
    }
    let snapshot: FileSnapshot;
    try {
      snapshot = await openFileSnapshot(path);
    } catch (err) {
      const kind = (err as { kind?: string } | null)?.kind;
      if (kind === "NotFound") {
        const wasRecent = recentFiles.includes(path);
        if (wasRecent) {
          void applyRecentFiles(removeRecentFile(recentFiles, path), true);
        }
        if (cachedFolderRoot && cachedFolderPaths.includes(path)) {
          cachedFolderPaths = cachedFolderPaths.filter((p) => p !== path);
          quickOpen.setFolderPaths(
            cachedFolderRoot,
            cachedFolderPaths,
            cachedFolderTruncated,
          );
        }
        if (wasRecent) {
          setStatus(
            t("app.recentFileMissing", { path: toNativePath(path) }),
            true,
          );
          return false;
        }
      }
      setStatus(formatErrorMessage(t("app.openFailed"), err), true);
      return false;
    }
    // The tabs may have changed while the file was read.
    const target = resolveOpenTarget(openTabStates(), active.id, path, mode);
    if (target.kind === "existing") {
      const existing = findTab(target.id);
      if (existing) {
        const ok = await activateTabAndLoad(existing);
        if (!ok) return false;
      }
    } else {
      const tab = makeTab(
        editor.createSession(snapshot.content),
        path,
        undefined,
        {
          hash: snapshot.hash,
          mtimeMs: snapshot.mtimeMs,
          size: snapshot.size,
        },
      );
      if (target.kind === "replace") {
        replaceActiveTab(tab);
      } else {
        tabs.push(tab);
        showTab(tab);
        syncWatchedOpenFiles();
      }
    }
    recordRecentFile(path);
    setStatus("", false);
    return true;
  }

  /** Cmd+O (asks for the file when `explicitPath` is omitted): a new tab, or the open / blank one. */
  async function openDocument(explicitPath?: string): Promise<boolean> {
    let selectedPath: string | null = null;
    try {
      selectedPath = explicitPath ?? (await pickOpenFilePath());
    } catch (err) {
      setStatus(formatErrorMessage(t("app.openFailed"), err), true);
      return false;
    }
    if (!selectedPath) return false;
    return openPath(selectedPath, "tab");
  }

  // Requests are handled one at a time, in order, so the tabs come out in the order given.
  let openRequestChain: Promise<unknown> = Promise.resolve();

  function openRequestedFiles(req: OpenFilesRequest): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const paths = req.paths ?? [];
      const rejected = req.rejected ?? [];
      // #81 B: every file gets its own tab (Finder can hand over several at once).
      let opened = false;
      for (const path of paths) {
        if (await openPath(path, "tab")) opened = true;
      }
      if (rejected.length > 0) {
        setStatus(openWithStatusMessage(rejected), true);
      }
      return opened;
    };
    const result = openRequestChain.then(run, run);
    openRequestChain = result.catch(() => null);
    return result;
  }

  async function saveDocument(): Promise<boolean> {
    const tab = active;
    if (tab.doc === null) return false;
    clearAutosaveTimer(tab);
    if (tab.path === null || tab.external.status === "missing") {
      return saveDocumentAs();
    }
    return persistFileToPath(tab.path, tab, editor.getSessionContent(tab.doc));
  }

  async function saveDocumentAs(explicitPath?: string): Promise<boolean> {
    const tab = active;
    if (tab.doc === null) return false;
    clearAutosaveTimer(tab);
    let selectedPath: string | null = null;
    try {
      selectedPath = explicitPath ?? (await pickSaveFilePath(tab.path));
    } catch (err) {
      setStatus(formatErrorMessage(t("app.saveFailed"), err), true);
      return false;
    }
    if (!selectedPath) return false;
    return persistFileToPath(
      selectedPath,
      tab,
      editor.getSessionContent(tab.doc),
      { force: true },
    );
  }

  /** #81: Cmd+N opens a new tab instead of replacing the current document. */
  async function newDocument(): Promise<boolean> {
    return newTab();
  }

  async function pastePlainText(): Promise<boolean> {
    let text = "";
    try {
      text = await readClipboardText();
    } catch {
      return false;
    }
    if (!text) return false;
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLInputElement ||
      activeEl instanceof HTMLTextAreaElement
    ) {
      if (activeEl.readOnly || activeEl.disabled) return false;
      const start = activeEl.selectionStart ?? activeEl.value.length;
      const end = activeEl.selectionEnd ?? activeEl.value.length;
      const normalized = text.replace(/\r\n?/g, "\n");
      if (typeof activeEl.setRangeText === "function") {
        activeEl.setRangeText(normalized, start, end, "end");
      } else {
        activeEl.value =
          activeEl.value.slice(0, start) +
          normalized +
          activeEl.value.slice(end);
      }
      activeEl.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }
    if (activeEl instanceof HTMLElement) {
      const cell = activeEl.closest<HTMLElement>(".k-table-cell-content");
      if (cell && editor.view.dom.contains(cell)) {
        return pastePlainTextIntoTableCell(editor.view, cell, text);
      }
    }
    const inserted = insertPastedText(editor.view, text);
    if (inserted && !editor.view.dom.contains(document.activeElement)) {
      editor.view.focus();
    }
    return inserted;
  }

  let copyingRichText = false;

  async function copyRichText(): Promise<boolean> {
    if (copyingRichText) return false;
    copyingRichText = true;
    try {
      const richText = await import("./export/rich-text");
      try {
        const source = richText.extractRichTextSource(editor.view.state);
        if (source.markdown.trim().length === 0) {
          setStatus(t("export.copyRichText.empty"), false);
          return false;
        }
        setStatus(t("export.copyRichText.copying"), false);
        const settings = await refreshUploadSettings();
        const result = await richText.buildRichTextHtml(source.markdown, {
          docPath: active.path,
          mathAutoNumber: editor.isMathAutoNumber(),
          imageRootDir: editor.getImageRootDir(),
          frontMatterImageRoot: source.frontMatterImageRoot,
          uploadCommand: settings.uploadCommand,
          uploadImages,
        });
        await writeClipboardHtml(result.html, result.plainText);
        setStatus(
          richText.formatCopyRichTextStatus(source.scope, result.images),
          false,
        );
        return true;
      } catch (err) {
        setStatus(richText.copyRichTextErrorMessage(err), true);
        return false;
      }
    } catch (err) {
      setStatus(formatErrorMessage(t("export.copyRichText.failed"), err), true);
      return false;
    } finally {
      copyingRichText = false;
    }
  }

  let exportingPdf = false;

  async function exportDocumentPdf(explicitPath?: string): Promise<boolean> {
    if (exportingPdf) return false;
    exportingPdf = true;
    try {
      const [pdf, { buildExportHtml }] = await Promise.all([
        import("./export/pdf"),
        import("./export/html"),
      ]);
      const docPath = active.path;
      let outPath: string | null = null;
      try {
        outPath =
          explicitPath ?? (await pickSavePdfPath(pdf.defaultPdfPath(docPath)));
      } catch (err) {
        setStatus(pdf.pdfErrorMessage(err), true);
        return false;
      }
      if (!outPath) return false;
      outPath = pdf.ensurePdfExtension(outPath);
      setStatus(pdf.exportingPdfMessage(), false);
      try {
        const { html, headings } = await buildExportHtml(editor.getContent(), {
          title: pdf.documentTitle(docPath),
          docPath,
          mathAutoNumber: editor.isMathAutoNumber(),
          imageRootDir: editor.getImageRootDir(),
        });
        const meta = await exportPdf(html, outPath, headings);
        setStatus(
          pdf.exportedPdfMessage(meta.path),
          false,
          revealStatusOptions(meta.path, pdf),
        );
        return true;
      } catch (err) {
        setStatus(pdf.pdfErrorMessage(err), true);
        return false;
      }
    } finally {
      exportingPdf = false;
    }
  }

  async function restoreRecovery(): Promise<boolean> {
    if (!pendingRecovery) return false;
    const entry = pendingRecovery;
    pendingRecovery = null;
    setRecoveryBannerVisible(false);
    // #200: a named copy is based on the disk file as of the crash. Entries without a hash
    // get an unmatchable one, so any differing disk content shows the #145 conflict banner.
    const baseline: DiskSnapshot | null =
      entry.path === null
        ? null
        : {
            hash: entry.baselineHash ?? UNKNOWN_RECOVERY_BASELINE_HASH,
            mtimeMs: 0,
            size: 0,
          };
    const restored = makeTab(
      editor.createSession(entry.content, { dirty: true }),
      entry.path,
      entry.docId,
      baseline,
    );
    // A blank untitled tab is reused; otherwise the restored text gets its own tab.
    placeNewTab(restored);
    syncWatchedOpenFiles();
    await clearRecovery(entry.docId).catch(() => null);
    if (restored.path !== null && tabs.includes(restored)) {
      await checkTabExternalChange(restored);
      if (tabs.includes(restored) && canAutosave(restored.external)) {
        scheduleNamedAutosave(restored);
      }
    }
    return true;
  }

  async function discardRecovery(): Promise<boolean> {
    if (!pendingRecovery) return false;
    const entry = pendingRecovery;
    pendingRecovery = null;
    setRecoveryBannerVisible(false);
    await clearRecovery(entry.docId).catch(() => null);
    return true;
  }

  /** Window closing: every tab's changes are written (named files) or kept for recovery (untitled). */
  async function flushBeforeClose(): Promise<void> {
    for (const tab of [...tabs]) {
      clearAutosaveTimer(tab);
      if (tab.doc === null || !editor.isSessionDirty(tab.doc)) continue;
      const content = editor.getSessionContent(tab.doc);
      if (tab.path !== null && canAutosave(tab.external)) {
        await persistFileToPath(tab.path, tab, content);
      } else if (tab.path !== null || content.length > 0) {
        await writeRecovery(
          tab.docId,
          content,
          tab.path,
          tab.external.baseline?.hash ?? null,
        ).catch(() => null);
      }
    }
    await persistOpenTabs(true);
  }

  /**
   * #81 B: the window is closing (red button) or the app quits (⌘Q). Named
   * files are written when autosave is on (as when closing a tab); every other
   * tab with changes — background ones included — is listed in one prompt:
   * 全部儲存 / 不儲存 / 取消. Resolves to whether closing may go ahead.
   */
  let closingWindow = false;
  async function requestCloseWindow(): Promise<boolean> {
    if (closingWindow) return false;
    closingWindow = true;
    try {
      if (currentSettings.autoSave !== false) {
        for (const tab of [...tabs]) {
          if (
            tab.path === null ||
            tab.doc === null ||
            !editor.isSessionDirty(tab.doc) ||
            !canAutosave(tab.external)
          ) {
            continue;
          }
          clearAutosaveTimer(tab);
          await persistFileToPath(
            tab.path,
            tab,
            editor.getSessionContent(tab.doc),
          );
        }
      }
      const unsaved = tabs.filter((tab) =>
        needsAttentionBeforeClose(tab.external, isTabDirty(tab)),
      );
      if (unsaved.length === 0) return true;
      const labels = currentLabels();
      const choice = await askSaveChanges(
        unsavedChangesMessage(unsaved.map((tab) => labels.get(tab.id) ?? "")),
        saveChangesLabels(true),
      );
      if (choice === "cancel") return false;
      if (choice === "discard") {
        for (const tab of unsaved) {
          clearAutosaveTimer(tab);
          await clearRecovery(tab.docId).catch(() => null);
        }
        return true;
      }
      for (const tab of unsaved) {
        if (
          !tabs.includes(tab) ||
          tab.doc === null ||
          !needsAttentionBeforeClose(tab.external, isTabDirty(tab))
        ) {
          continue;
        }
        clearAutosaveTimer(tab);
        let saved: boolean;
        if (tab.path !== null && tab.external.status !== "missing") {
          saved = await persistFileToPath(
            tab.path,
            tab,
            editor.getSessionContent(tab.doc),
          );
          if (!saved && tabs.includes(tab)) showTab(tab);
        } else {
          // Show the untitled / missing tab its save dialog is for.
          showTab(tab);
          saved = await saveDocumentAs();
        }
        // A cancelled save dialog or a failed write keeps the window open.
        if (!saved) return false;
      }
      return true;
    } finally {
      closingWindow = false;
    }
  }

  /** ⌘Q / 結束 Kalamos. */
  async function quit(): Promise<boolean> {
    if (!(await requestCloseWindow())) return false;
    for (const tab of tabs) clearAutosaveTimer(tab);
    await persistOpenTabs(true);
    await quitApp().catch(() => null);
    return true;
  }

  async function restoreDirtyRecoveries(): Promise<void> {
    // Restart/install failed while the app is still running: restore recovery copies
    // for any still-dirty tabs whose recovery files were cleared on "Don't Save".
    for (const tab of tabs) {
      if (tab.doc === null || !editor.isSessionDirty(tab.doc)) continue;
      const content = editor.getSessionContent(tab.doc);
      if (tab.path !== null || content.length > 0) {
        await writeRecovery(
          tab.docId,
          content,
          tab.path,
          tab.external.baseline?.hash ?? null,
        ).catch(() => null);
      }
    }
  }

  async function restartAfterLanguageChange(): Promise<void> {
    if (!(await requestCloseWindow())) return;
    for (const tab of tabs) clearAutosaveTimer(tab);
    await persistOpenTabs(true);
    try {
      await restartApp();
    } catch (err) {
      await restoreDirtyRecoveries();
      throw err;
    }
  }

  const onRestoreClick = () => {
    void restoreRecovery();
  };
  const onDiscardClick = () => {
    void discardRecovery();
  };

  restoreBtn?.addEventListener("click", onRestoreClick);
  discardBtn?.addEventListener("click", onDiscardClick);

  /**
   * #169: restores named tabs from the previous session in their saved order.
   * Only the active tab is loaded into a full CodeMirror EditorState during
   * startup; inactive tabs stay deferred until activated.
   */
  async function restoreSavedTabsOnStartup(
    savedSettings: Settings | null,
  ): Promise<void> {
    const shouldRestore = savedSettings?.startupBehavior !== "blank";
    const candidates = shouldRestore
      ? sanitizeSavedTabs(savedSettings?.openTabs)
      : [];
    if (candidates.length === 0) {
      sessionRestoreComplete = true;
      lastPersistedTabsJson = JSON.stringify(buildOpenTabsSnapshot());
      return;
    }

    const readability = await checkFilesReadable(
      candidates.map((entry) => entry.path),
    ).catch(() => candidates.map(() => false));
    if (destroyed) return;

    const readable: SavedTab[] = [];
    let failedCount = 0;
    for (let i = 0; i < candidates.length; i++) {
      if (readability[i]) readable.push(candidates[i]);
      else failedCount++;
    }

    let activeIdx = resolveRestoredActiveIndex(
      readable,
      savedSettings?.activeTab,
    );
    let activeSnapshot: FileSnapshot | null = null;
    while (readable.length > 0 && activeIdx >= 0) {
      try {
        activeSnapshot = await openFileSnapshot(readable[activeIdx].path);
        break;
      } catch {
        failedCount++;
        readable.splice(activeIdx, 1);
        if (readable.length === 0) {
          activeIdx = -1;
          break;
        }
        activeIdx = Math.min(activeIdx, readable.length - 1);
      }
    }
    if (destroyed) return;

    if (readable.length > 0 && activeSnapshot !== null && activeIdx >= 0) {
      const restoredTabs: DocumentTab[] = readable.map((entry, idx) => {
        if (idx === activeIdx) {
          const doc = editor.createSession(activeSnapshot!.content);
          applySessionCursor(doc, entry.cursor);
          const tab = makeTab(doc, entry.path, undefined, {
            hash: activeSnapshot!.hash,
            mtimeMs: activeSnapshot!.mtimeMs,
            size: activeSnapshot!.size,
          });
          tab.scrollTop = entry.scrollTop;
          return tab;
        }
        return makeDeferredTab(entry);
      });
      for (const existing of tabs) clearAutosaveTimer(existing);
      tabs.splice(0, tabs.length, ...restoredTabs);
      showTab(restoredTabs[activeIdx]);
      syncWatchedOpenFiles();
    }

    sessionRestoreComplete = true;
    const restoredSnapshot = buildOpenTabsSnapshot();
    const savedSnapshot = {
      openTabs: candidates,
      activeTab: savedSettings?.activeTab ?? null,
    };
    if (JSON.stringify(restoredSnapshot) !== JSON.stringify(savedSnapshot)) {
      await persistOpenTabs(true);
    } else {
      lastPersistedTabsJson = JSON.stringify(restoredSnapshot);
    }

    if (failedCount > 0) {
      setStatus(
        t(
          failedCount === 1
            ? "app.restoreTabsFailedOne"
            : "app.restoreTabsFailed",
          { count: failedCount },
        ),
        true,
      );
    }
  }

  async function init(): Promise<void> {
    unlistenClose = await onWindowCloseRequested(async () => {
      const close = await requestCloseWindow();
      if (close) {
        for (const tab of tabs) clearAutosaveTimer(tab);
        await persistOpenTabs(true);
      }
      return close;
    });
    const unlistenDrop = await onFileDrop(async ({ paths, position }) => {
      if (closeSlides) return;
      // Images go into the current document first; dropped Markdown files then open in tabs;
      // otherwise an importable file (DOCX/ODT/EPUB/…) imports via Pandoc into a new tab.
      const imagePaths = paths.filter((p) => isImageFilePath(p));
      if (imagePaths.length > 0) {
        await dropImageFiles(imagePaths, position);
      }
      const mdPaths = paths.filter((p) => isMarkdownPath(p));
      for (const path of mdPaths) {
        await openPath(path, "tab");
      }
      if (imagePaths.length === 0 && mdPaths.length === 0 && paths.length > 0) {
        const { isImportablePath } = await import("./export/pandoc");
        const importable = paths.find((p) => isImportablePath(p));
        if (importable) {
          await importDocument(importable);
        } else {
          // #225: any other file (not an image, Markdown or importable document) can be quoted as a snippet.
          void openSnippetDialog({ initialPath: paths[0] });
        }
      }
    }).catch(() => null);
    if (destroyed) {
      unlistenDrop?.();
    } else {
      unlistenFileDrop = unlistenDrop;
    }
    const settings = await getSettings().catch(() => null);
    const noticeMigration = planFeatureNoticeMigration(settings);
    if (settings) {
      const effectiveAutoPairMarkdown = noticeMigration.enableAutoPairMarkdown
        ? true
        : (settings.autoPairMarkdown ?? true);
      currentSettings = {
        ...settings,
        autoPairMarkdown: effectiveAutoPairMarkdown,
        seenNotices: noticeMigration.nextSeenNotices,
      };
      applySystemDarkTheme(settings.systemDarkTheme);
      applyTheme(settings.theme);
      editor.setSourceMode(Boolean(settings.sourceMode), false);
      editor.setCodeLineNumbers(Boolean(settings.codeLineNumbers), false);
      editor.setMathAutoNumber(Boolean(settings.mathAutoNumber), false);
      editor.setImageRootDir(settings.imageRootDir ?? null);
      editor.setFocusMode(Boolean(settings.focusMode), false);
      editor.setTypewriterMode(Boolean(settings.typewriterMode), false);
      editor.setAutoPairBrackets(settings.autoPairBrackets ?? true, false);
      editor.setAutoPairMarkdown(effectiveAutoPairMarkdown, false);
      editor.setSmartPaste(settings.smartPaste ?? true, false);
      editor.setSlashMenu(settings.slashMenu ?? true, false);
      recentFiles = sanitizeRecentFiles(settings.recentFiles);
      quickOpen.setRecentFiles(recentFiles);
    } else {
      applySystemDarkTheme(currentSettings.systemDarkTheme);
    }
    applyLayoutSettings();
    renderTabs();
    await themeMenu.init();
    const unlistenFs = await onFsChanged(async (payload) => {
      linkAutocomplete.invalidate();
      brokenLinks.invalidate(
        payload.paths.length > 0 ? payload.paths : undefined,
      );
      const folder = sidebar.getCurrentFolder();
      if (folder) {
        await refreshQuickOpenFolderCache(folder);
      }
      await checkExternalChangesForPaths(payload.paths);
    }).catch(() => null);
    if (destroyed) {
      unlistenFs?.();
    } else {
      unlistenQuickOpenFs = unlistenFs;
    }
    const unlistenOpenChanged = await onOpenFilesChanged(async (payload) => {
      brokenLinks.invalidate(
        payload.paths.length > 0 ? payload.paths : undefined,
      );
      await checkExternalChangesForPaths(payload.paths);
    }).catch(() => null);
    if (destroyed) {
      unlistenOpenChanged?.();
    } else {
      unlistenOpenFilesChanged = unlistenOpenChanged;
      window.addEventListener("focus", onWindowFocusCheck);
      document.addEventListener("visibilitychange", onVisibilityCheck);
      syncWatchedOpenFiles();
    }
    await sidebar.init({
      restoreFolder: settings?.startupBehavior !== "blank",
    });
    if (destroyed) return;
    await restoreSavedTabsOnStartup(settings);
    if (destroyed) return;
    const unlistenMenuAction = await onMenuAction(({ action, arg }) => {
      menu.dispatch(action, arg ?? null);
    }).catch(() => null);
    if (destroyed) {
      unlistenMenuAction?.();
    } else {
      unlistenMenu = unlistenMenuAction;
      scheduleMenuSync(true);
    }
    const entries = await listRecovery().catch(() => []);
    if (entries.length > 0) {
      pendingRecovery = entries[0];
      setRecoveryBannerVisible(true);
    } else {
      pendingRecovery = null;
      setRecoveryBannerVisible(false);
    }
    if (!destroyed && noticeMigration.shouldPersist) {
      const firstNotice = noticeMigration.noticesToShow[0] ?? null;
      if (firstNotice) {
        const { mountFeatureNoticeBanner } = await import(
          "./notices/feature-notice-banner"
        );
        if (!destroyed) {
          featureNoticeBanner = mountFeatureNoticeBanner(
            firstNotice,
            editorContainer,
            {
              onDisableFeature: async (id) => {
                if (id !== "auto-pair-markdown") return;
                editor.setAutoPairMarkdown(false, false);
                setStatus(AUTO_PAIR_MARKDOWN_MESSAGE(false), false);
                await persistEditorSettingPatch({ autoPairMarkdown: false });
              },
              onOpenPreferences: (tab) => preferences.open(tab),
              onDismiss: (_id, restoreFocus) => {
                if (restoreFocus && !destroyed) editor.view.focus();
              },
            },
          );
        }
      }
      if (!destroyed) {
        await persistEditorSettingPatch(
          noticeMigration.enableAutoPairMarkdown
            ? {
                autoPairMarkdown: editor.isAutoPairMarkdown(),
                seenNotices: noticeMigration.nextSeenNotices,
              }
            : {
                seenNotices: noticeMigration.nextSeenNotices,
              },
        );
      }
    }
    // #67: listen first, then take what the OS queued before we were ready —
    // the Rust side switches from queueing to emitting inside that call.
    const unlistenOpen = await onOpenFilesRequested(async (req) => {
      closeSlides?.();
      await openRequestedFiles(req);
    }).catch(() => null);
    if (destroyed) {
      unlistenOpen?.();
      return;
    }
    unlistenOpenFiles = unlistenOpen;
    const pendingOpen = await takePendingOpenFiles().catch(() => null);
    let openedFilesFromOs = false;
    if (pendingOpen && !destroyed) {
      openedFilesFromOs = await openRequestedFiles(pendingOpen);
    }
    if (
      !destroyed &&
      shouldShowWelcomeOnStartup({
        settings,
        hasRecoveryEntries: entries.length > 0,
        openedFilesFromOs,
      })
    ) {
      openWelcomeDocument();
      await persistEditorSettingPatch({ welcomeShown: true });
    }
    if (!destroyed && currentSettings.autoCheckUpdates !== false) {
      const delayMs =
        options?.startupUpdateCheckDelayMs ?? STARTUP_UPDATE_CHECK_DELAY_MS;
      startupUpdateTimer = setTimeout(() => {
        startupUpdateTimer = null;
        if (!destroyed && currentSettings.autoCheckUpdates !== false) {
          void updater.checkForUpdates({ manual: false });
        }
      }, delayMs);
    }
  }

  function destroy(): void {
    destroyed = true;
    closeSlides?.();
    clearStatusTimer();
    statusActionHandler = null;
    statusActionBtn?.removeEventListener("click", onStatusActionClick);
    statusActionBtn?.removeEventListener("blur", onStatusActionBlur);
    statusActionBtn?.remove();
    if (startupUpdateTimer !== null) {
      clearTimeout(startupUpdateTimer);
      startupUpdateTimer = null;
    }
    updater.destroy();
    for (const tab of tabs) clearAutosaveTimer(tab);
    window.removeEventListener("keydown", onTabKeydown);
    tabBar.destroy();
    unlistenFileDrop?.();
    unlistenFileDrop = null;
    unlistenOpenFiles?.();
    unlistenOpenFiles = null;
    unlistenMenu?.();
    unlistenMenu = null;
    unlistenQuickOpenFs?.();
    unlistenQuickOpenFs = null;
    unlistenOpenFilesChanged?.();
    unlistenOpenFilesChanged = null;
    window.removeEventListener("focus", onWindowFocusCheck);
    document.removeEventListener("visibilitychange", onVisibilityCheck);
    externalBanner.destroy();
    featureNoticeBanner?.destroy();
    featureNoticeBanner = null;
    void watchOpenFiles([]).catch(() => null);
    if (menuSyncTimer !== null) clearTimeout(menuSyncTimer);
    menu.destroy();
    quickOpen.destroy();
    historyModal.destroy();
    renameLinksDialogRef?.destroy();
    shortcuts.destroy();
    templatePicker?.destroy();
    preferences.destroy();
    window.removeEventListener("keydown", onQuickOpenKeydown);
    window.removeEventListener("keydown", onShortcutsKeydown);
    window.removeEventListener("keydown", onPreferencesKeydown);
    window.removeEventListener("keydown", onMenuShortcutKeydown);
    root.removeEventListener("wheel", onZoomWheel);
    clearInterval(recoveryInterval);
    unbindShortcuts();
    window.removeEventListener("keydown", onSidebarKeydown);
    window.removeEventListener("keydown", onImageRootKeydown);
    window.removeEventListener("keydown", onPandocKeydown);
    if (unlistenClose) {
      unlistenClose();
      unlistenClose = null;
    }
    restoreBtn?.removeEventListener("click", onRestoreClick);
    discardBtn?.removeEventListener("click", onDiscardClick);
    navWidgetEl?.remove();
    themeMenu.destroy();
    wordCounter.destroy();
    sidebar.destroy();
    editor.destroy();
  }

  return {
    editor,
    tabBar,
    getTabs: () => {
      const labels = currentLabels();
      const highlightedId = pendingActiveTabId ?? active.id;
      return tabs.map((tab) => ({
        id: tab.id,
        label: labels.get(tab.id) ?? "",
        path: tab.path,
        docId: tab.docId,
        dirty: isTabDirty(tab),
        active: tab.id === highlightedId,
        externalStatus: tab.external.status,
        loaded: tab.doc !== null,
      }));
    },
    getActiveTabId: () => pendingActiveTabId ?? active.id,
    newTab,
    closeTab,
    reopenClosedTab,
    getClosedTabs: () => closedTabs.map((entry) => ({ ...entry })),
    activateTab,
    cycleTab,
    moveTab,
    preferences,
    historyModal,
    openVersionHistory: () => historyModal.open(),
    updater,
    checkForUpdates: (opts) => updater.checkForUpdates(opts),
    quickOpen,
    shortcuts,
    openWelcomeDocument,
    openNewFromTemplate,
    setTemplatesDir,
    pickTemplatesDir,
    getTemplatesDir: () => currentSettings.templatesDir ?? null,
    getRecentFiles: () => [...recentFiles],
    clearRecentFiles,
    menu,
    getZoom: () => zoom,
    sidebar,
    themeMenu,
    wordCounter,
    getDocId: () => active.docId,
    getCurrentPath: () => active.path,
    getPendingRecovery: () => pendingRecovery,
    getStatusText: () => statusText,
    openDocument,
    openPath,
    requestCloseWindow,
    quit,
    openRequestedFiles,
    openFolder: (explicitPath?: string) => sidebar.openFolder(explicitPath),
    toggleSidebar: () => sidebar.toggleVisible(),
    saveDocument,
    saveDocumentAs,
    newDocument,
    pickImageRootDir,
    uploadDocumentImages,
    setImageRootDir,
    getImageRootDir: () => editor.getImageRootDir(),
    exportDocumentAs,
    isExportingPandoc: () => exportingPandoc,
    importDocument,
    exportDocumentPdf,
    isExportingPdf: () => exportingPdf,
    copyRichText,
    isCopyingRichText: () => copyingRichText,
    pastePlainText,
    dropImageFiles,
    insertPastedImages,
    restoreRecovery,
    discardRecovery,
    checkExternalChanges: checkAllOpenTabsExternalChanges,
    flushBeforeClose,
    init,
    destroy,
  };
}

let activeApp: KalamosApp | null = null;

if (
  typeof document !== "undefined" &&
  document.querySelector("#editor-container")
) {
  void startApp(document);
}

async function startApp(doc: Document): Promise<void> {
  const locale = await getActiveUiLocale().catch(() => DEFAULT_UI_LOCALE);
  await initUiLocale(locale);
  doc.documentElement.lang = locale;
  activeApp = createKalamosApp(doc);
  await activeApp.init();
}

export function getActiveApp(): KalamosApp | null {
  return activeApp;
}
