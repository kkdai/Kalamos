/**
 * #187: New from Template dialog — reuses Quick Open's visual language,
 * fuzzy scoring, and highlight rendering, with a title input, live filename
 * preview, and non-overwriting conflict prompt (`-2` suffix suggestion).
 */
import "./template-picker.css";

import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { ReplaceRange } from "../editor/paragraph-commands";
import { t } from "../i18n";
import {
  appErrorDetail,
  type TemplateInfo,
  type TemplatesListing,
} from "../ipc";
import { PLATFORM, toNativePath } from "../platform";
import { computeAsciiMask, fuzzyScoreText } from "../quick-open/fuzzy";
import { renderHighlightedText } from "../quick-open/quick-open";
import {
  type RenderedTemplate,
  renderTemplate,
  sanitizeTemplateFilename,
} from "./engine";

export type TemplateCreateOutcome =
  | { status: "created" }
  | { status: "cancelled" }
  | {
      status: "conflict";
      existingFilename: string;
      suggestedFilename: string;
      targetDir: string;
    }
  | { status: "error"; message: string };

export interface TemplateCreateRequest {
  template: TemplateInfo;
  rendered: RenderedTemplate;
  /** Set when retrying after a conflict with a user-approved filename in `targetDir`. */
  overrideFilename?: string;
  targetDir?: string;
}

export interface TemplatePickerOptions {
  parent: HTMLElement;
  listTemplates: () => Promise<TemplatesListing>;
  readTemplate: (id: string) => Promise<string>;
  getCurrentFolder: () => string | null;
  onCreate: (request: TemplateCreateRequest) => Promise<TemplateCreateOutcome>;
  onAfterCreate?: () => void;
  onOpenTemplatesDir: () => Promise<unknown>;
  onRestoreFocus?: (previousFocus: HTMLElement | null) => void;
  emacsNav?: boolean;
  /** Optional clock override for deterministic tests. */
  now?: () => Date;
  doc?: Document;
}

export interface TemplatePickerOpenOptions {
  /** `"create"` creates a new file/tab (#187); `"insert"` inserts into the active document (#226). */
  mode?: "create" | "insert";
  onInsert?: (
    request: Pick<TemplateCreateRequest, "template" | "rendered">,
  ) => Promise<TemplateCreateOutcome> | TemplateCreateOutcome;
}

export interface TemplatePickerController {
  open: (options?: TemplatePickerOpenOptions) => Promise<void>;
  close: (restoreFocus?: boolean) => void;
  isOpen: () => boolean;
  destroy: () => void;
}

interface TemplateMatch {
  template: TemplateInfo;
  nameMatches: number[];
  dirMatches: number[];
  score: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const SEARCH_ICON = [
  "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z",
  "M21 21l-4.35-4.35",
];
const FILE_ICON = [
  "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z",
  "M14 3v6h6",
];
const CLOSE_ICON = ["M18 6L6 18", "M6 6l12 12"];
const FOLDER_ICON = [
  "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
];

function strokeIcon(
  doc: Document,
  paths: string[],
  className: string,
  size = 15,
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("k-icon", className);
  for (const d of paths) {
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

export function filterTemplates(
  templates: readonly TemplateInfo[],
  rawQuery: string,
): TemplateMatch[] {
  const query = rawQuery.trim();
  if (!query) {
    return templates.map((template, i) => ({
      template,
      nameMatches: [],
      dirMatches: [],
      score: templates.length - i,
    }));
  }

  const queryLower = query.toLowerCase();
  const queryMask = computeAsciiMask(queryLower);
  const matches: TemplateMatch[] = [];

  for (const template of templates) {
    const nameLower = template.name.toLowerCase();
    const relPath = template.relDir
      ? `${template.relDir}/${template.name}`
      : template.name;
    const relPathLower = relPath.toLowerCase();
    if ((computeAsciiMask(relPathLower) & queryMask) !== queryMask) continue;

    const nameHit = fuzzyScoreText(template.name, nameLower, query, queryLower);
    if (nameHit) {
      matches.push({
        template,
        nameMatches: nameHit.positions,
        dirMatches: [],
        score: nameHit.score + 100,
      });
      continue;
    }

    if (template.relDir) {
      const pathHit = fuzzyScoreText(relPath, relPathLower, query, queryLower);
      if (pathHit) {
        const nameOffset = relPath.length - template.name.length;
        const dirEnd = template.relDir.length;
        const nameMatches: number[] = [];
        const dirMatches: number[] = [];
        for (const pos of pathHit.positions) {
          if (pos >= nameOffset) nameMatches.push(pos - nameOffset);
          else if (pos < dirEnd) dirMatches.push(pos);
        }
        matches.push({
          template,
          nameMatches,
          dirMatches,
          score: pathHit.score,
        });
      }
    }
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.template.name.localeCompare(b.template.name);
  });
  return matches;
}

export function createTemplatePicker(
  options: TemplatePickerOptions,
): TemplatePickerController {
  const doc = options.doc ?? options.parent.ownerDocument ?? document;

  let backdrop: HTMLDivElement | null = null;
  let titleInputEl: HTMLInputElement | null = null;
  let searchInputEl: HTMLInputElement | null = null;
  let clearSearchBtnEl: HTMLButtonElement | null = null;
  let sectionEl: HTMLDivElement | null = null;
  let listEl: HTMLDivElement | null = null;
  let previewEl: HTMLDivElement | null = null;
  let previewLabelEl: HTMLSpanElement | null = null;
  let previewValueEl: HTMLSpanElement | null = null;
  let conflictEl: HTMLDivElement | null = null;
  let conflictMsgEl: HTMLDivElement | null = null;
  let conflictInputEl: HTMLInputElement | null = null;
  let conflictSubmitBtnEl: HTMLButtonElement | null = null;
  let errorEl: HTMLDivElement | null = null;
  let createBtnEl: HTMLButtonElement | null = null;

  let templates: TemplateInfo[] = [];
  let matches: TemplateMatch[] = [];
  let selectedIndex = -1;
  let loading = false;
  let submitting = false;
  let composing = false;
  let loadError: string | null = null;
  let conflictTargetDir: string | null = null;
  let previousFocus: HTMLElement | null = null;
  let activeMode: "create" | "insert" = "create";
  let activeOnInsert: TemplatePickerOpenOptions["onInsert"] | null = null;
  const contentCache = new Map<string, string>();
  let previewSeq = 0;

  function selectedTemplate(): TemplateInfo | null {
    if (selectedIndex < 0 || selectedIndex >= matches.length) return null;
    return matches[selectedIndex].template;
  }

  function clearConflictAndError(): void {
    conflictTargetDir = null;
    if (conflictEl) conflictEl.hidden = true;
    if (errorEl) {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }
  }

  function showError(message: string): void {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function showConflict(
    existingFilename: string,
    suggestedFilename: string,
    targetDir: string,
  ): void {
    if (!conflictEl || !conflictMsgEl || !conflictInputEl) return;
    conflictTargetDir = targetDir;
    conflictMsgEl.textContent = t("templates.conflict.message", {
      name: existingFilename,
    });
    conflictInputEl.value = suggestedFilename;
    conflictEl.hidden = false;
    conflictInputEl.focus();
    const dot = suggestedFilename.lastIndexOf(".");
    conflictInputEl.setSelectionRange(
      0,
      dot > 0 ? dot : suggestedFilename.length,
    );
  }

  async function readTemplateCached(id: string): Promise<string> {
    const cached = contentCache.get(id);
    if (cached !== undefined) return cached;
    const raw = await options.readTemplate(id);
    contentCache.set(id, raw);
    return raw;
  }

  function updateCreateButtonState(): void {
    if (!createBtnEl) return;
    createBtnEl.disabled = loading || submitting || selectedTemplate() === null;
  }

  function updatePreview(): void {
    if (!previewEl || !previewLabelEl || !previewValueEl) return;
    if (activeMode === "insert") {
      previewEl.hidden = true;
      return;
    }
    const tpl = selectedTemplate();
    if (!tpl) {
      previewEl.hidden = true;
      return;
    }
    const seq = ++previewSeq;
    const title = titleInputEl?.value ?? "";
    const now = options.now?.() ?? new Date();

    const applyPreview = (raw: string) => {
      if (
        !backdrop ||
        seq !== previewSeq ||
        !previewEl ||
        !previewLabelEl ||
        !previewValueEl
      )
        return;
      const rendered = renderTemplate(raw, title, now);
      const hasFolder = options.getCurrentFolder() !== null;
      if (rendered.filename) {
        previewLabelEl.textContent = hasFolder
          ? t("templates.preview.createFile")
          : t("templates.preview.saveAs");
        previewValueEl.textContent = rendered.filename;
      } else {
        previewLabelEl.textContent = t("templates.preview.untitledLabel");
        previewValueEl.textContent = t("templates.preview.untitledValue");
      }
      previewEl.hidden = false;
    };

    const cached = contentCache.get(tpl.id);
    if (cached !== undefined) {
      applyPreview(cached);
      return;
    }

    void readTemplateCached(tpl.id)
      .then((raw) => applyPreview(raw))
      .catch(() => {
        if (backdrop && seq === previewSeq && previewEl) {
          previewEl.hidden = true;
        }
      });
  }

  function renderList(): void {
    if (!listEl || !sectionEl || !searchInputEl) return;
    const query = searchInputEl.value.trim();
    if (clearSearchBtnEl) {
      clearSearchBtnEl.hidden = searchInputEl.value.length === 0;
    }

    const prevId = selectedTemplate()?.id ?? null;
    matches = filterTemplates(templates, query);

    if (matches.length === 0) {
      selectedIndex = -1;
    } else if (prevId) {
      const keptIdx = matches.findIndex((m) => m.template.id === prevId);
      selectedIndex = Math.max(keptIdx, 0);
    } else if (selectedIndex < 0 || selectedIndex >= matches.length) {
      selectedIndex = 0;
    }

    if (loading) {
      sectionEl.hidden = true;
    } else if (templates.length > 0) {
      sectionEl.textContent = t(
        matches.length === 1
          ? "templates.list.headingOne"
          : "templates.list.heading",
        { count: matches.length },
      );
      sectionEl.hidden = false;
    } else {
      sectionEl.hidden = true;
    }

    listEl.innerHTML = "";

    if (loading) {
      const empty = doc.createElement("div");
      empty.className = "k-tpl-empty";
      empty.textContent = t("templates.loading");
      listEl.appendChild(empty);
      updateCreateButtonState();
      updatePreview();
      return;
    }

    if (loadError) {
      const empty = doc.createElement("div");
      empty.className = "k-tpl-empty";
      empty.dataset.testid = "template-empty";
      empty.textContent = loadError;
      listEl.appendChild(empty);
      updateCreateButtonState();
      updatePreview();
      return;
    }

    if (matches.length === 0) {
      const empty = doc.createElement("div");
      empty.className = "k-tpl-empty";
      empty.dataset.testid = "template-empty";
      const msg = doc.createElement("div");
      msg.textContent = query
        ? t("templates.noMatches")
        : t("templates.emptyFolder");
      empty.appendChild(msg);
      if (!query) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "k-tpl-btn";
        btn.dataset.testid = "template-empty-open-folder";
        btn.textContent = t("templates.openFolder");
        btn.addEventListener("click", () => {
          void options.onOpenTemplatesDir();
        });
        empty.appendChild(btn);
      }
      listEl.appendChild(empty);
      updateCreateButtonState();
      updatePreview();
      return;
    }

    const frag = doc.createDocumentFragment();
    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];
      const item = doc.createElement("button");
      item.type = "button";
      item.id = `k-tpl-opt-${i}`;
      item.className = "k-qo-item";
      item.dataset.testid = "template-item";
      item.dataset.templateId = match.template.id;
      item.dataset.index = String(i);
      item.setAttribute("role", "option");
      item.setAttribute(
        "aria-selected",
        i === selectedIndex ? "true" : "false",
      );
      item.title = toNativePath(match.template.path);

      item.appendChild(strokeIcon(doc, FILE_ICON, "k-qo-item-icon", 15));

      const nameEl = doc.createElement("span");
      nameEl.className = "k-qo-name";
      nameEl.dataset.testid = "template-item-name";
      renderHighlightedText(
        nameEl,
        match.template.name,
        match.nameMatches,
        doc,
      );
      item.appendChild(nameEl);

      if (match.template.relDir) {
        const dirEl = doc.createElement("span");
        dirEl.className = "k-qo-dir";
        dirEl.dataset.testid = "template-item-dir";
        renderHighlightedText(
          dirEl,
          toNativePath(match.template.relDir),
          match.dirMatches,
          doc,
        );
        item.appendChild(dirEl);
      }

      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
      });
      item.addEventListener("click", () => {
        setSelectedIndex(i);
        clearConflictAndError();
      });
      item.addEventListener("dblclick", () => {
        setSelectedIndex(i);
        void submitSelected();
      });

      frag.appendChild(item);
    }
    listEl.appendChild(frag);
    updateActiveDescendant();
    updateCreateButtonState();
    updatePreview();
  }

  function updateActiveDescendant(): void {
    const id =
      selectedIndex >= 0 && selectedIndex < matches.length
        ? `k-tpl-opt-${selectedIndex}`
        : null;
    for (const input of [titleInputEl, searchInputEl]) {
      if (!input) continue;
      if (id) input.setAttribute("aria-activedescendant", id);
      else input.removeAttribute("aria-activedescendant");
    }
  }

  function setSelectedIndex(next: number): void {
    if (!listEl || matches.length === 0) return;
    const prev = selectedIndex;
    selectedIndex = Math.max(0, Math.min(next, matches.length - 1));
    if (prev !== selectedIndex) {
      const prevEl =
        prev >= 0
          ? listEl.querySelector<HTMLElement>(
              `.k-qo-item[data-index="${prev}"]`,
            )
          : null;
      if (prevEl) prevEl.setAttribute("aria-selected", "false");
      const nextEl = listEl.querySelector<HTMLElement>(
        `.k-qo-item[data-index="${selectedIndex}"]`,
      );
      if (nextEl) {
        nextEl.setAttribute("aria-selected", "true");
        if (typeof nextEl.scrollIntoView === "function") {
          nextEl.scrollIntoView({ block: "nearest" });
        }
      }
      updateActiveDescendant();
      updatePreview();
    }
    updateCreateButtonState();
  }

  function moveSelection(delta: 1 | -1): void {
    if (matches.length === 0) return;
    const count = matches.length;
    const next =
      selectedIndex < 0
        ? 0
        : (((selectedIndex + delta) % count) + count) % count;
    setSelectedIndex(next);
    clearConflictAndError();
  }

  async function submitSelected(overrideFilename?: string): Promise<void> {
    if (submitting || loading) return;
    const tpl = selectedTemplate();
    if (!tpl) return;

    submitting = true;
    updateCreateButtonState();
    if (conflictSubmitBtnEl) conflictSubmitBtnEl.disabled = true;

    try {
      const raw = await readTemplateCached(tpl.id);
      const rendered = renderTemplate(
        raw,
        titleInputEl?.value ?? "",
        options.now?.() ?? new Date(),
      );
      const cleanOverride =
        overrideFilename !== undefined
          ? sanitizeTemplateFilename(overrideFilename)
          : undefined;
      const outcome =
        activeMode === "insert" && activeOnInsert
          ? await activeOnInsert({ template: tpl, rendered })
          : await options.onCreate({
              template: tpl,
              rendered,
              overrideFilename: cleanOverride,
              targetDir: conflictTargetDir ?? undefined,
            });
      if (!backdrop) return;
      if (outcome.status === "created") {
        close(false);
        options.onAfterCreate?.();
      } else if (outcome.status === "conflict") {
        if (errorEl) {
          errorEl.textContent = "";
          errorEl.hidden = true;
        }
        showConflict(
          outcome.existingFilename,
          outcome.suggestedFilename,
          outcome.targetDir,
        );
      } else if (outcome.status === "error") {
        showError(outcome.message);
      }
    } catch (err) {
      if (backdrop) {
        showError(appErrorDetail(err));
      }
    } finally {
      submitting = false;
      updateCreateButtonState();
      if (conflictSubmitBtnEl) conflictSubmitBtnEl.disabled = false;
    }
  }

  function handleNavKeydown(e: KeyboardEvent): void {
    if (e.isComposing || e.keyCode === 229 || composing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveSelection(1);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection(-1);
      return;
    }
    if (
      (options.emacsNav ?? PLATFORM === "mac") &&
      e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey
    ) {
      const lower = e.key.toLowerCase();
      if (lower === "n" || e.code === "KeyN") {
        e.preventDefault();
        moveSelection(1);
        return;
      }
      if (lower === "p" || e.code === "KeyP") {
        e.preventDefault();
        moveSelection(-1);
        return;
      }
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      void submitSelected();
    }
  }

  function build(): HTMLDivElement {
    const root = doc.createElement("div");
    root.className = "k-tpl-backdrop";
    root.dataset.testid = "template-picker-backdrop";

    const dialog = doc.createElement("div");
    dialog.className = "k-tpl-dialog";
    dialog.dataset.testid = "template-picker";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "k-tpl-heading");

    // Header
    const header = doc.createElement("div");
    header.className = "k-tpl-header";
    const heading = doc.createElement("div");
    heading.id = "k-tpl-heading";
    heading.className = "k-tpl-heading";
    heading.textContent =
      activeMode === "insert"
        ? t("templates.dialog.insertTitle")
        : t("templates.dialog.title");

    const openFolderBtn = doc.createElement("button");
    openFolderBtn.type = "button";
    openFolderBtn.className = "k-tpl-open-folder";
    openFolderBtn.dataset.testid = "template-open-folder";
    openFolderBtn.append(
      strokeIcon(doc, FOLDER_ICON, "k-tpl-folder-icon", 13),
      doc.createTextNode(t("templates.openFolder")),
    );
    openFolderBtn.addEventListener("click", () => {
      void options.onOpenTemplatesDir();
    });
    header.append(heading, openFolderBtn);

    // Title row
    const titleRow = doc.createElement("div");
    titleRow.className = "k-tpl-title-row";
    const titleLabel = doc.createElement("label");
    titleLabel.className = "k-tpl-field-label";
    titleLabel.htmlFor = "k-tpl-title-input";
    titleLabel.textContent = t("templates.title.label");

    const titleInput = doc.createElement("input");
    titleInput.id = "k-tpl-title-input";
    titleInput.type = "text";
    titleInput.className = "k-tpl-title-input";
    titleInput.dataset.testid = "template-title-input";
    titleInput.placeholder = t("templates.title.placeholder");
    titleInput.autocomplete = "off";
    titleInput.setAttribute("aria-controls", "k-tpl-listbox");
    titleInput.addEventListener("compositionstart", () => {
      composing = true;
    });
    titleInput.addEventListener("compositionend", () => {
      composing = false;
      clearConflictAndError();
      updatePreview();
    });
    titleInput.addEventListener("input", (e) => {
      if (composing || (e as InputEvent).isComposing) return;
      clearConflictAndError();
      updatePreview();
    });
    titleInput.addEventListener("keydown", handleNavKeydown);
    titleRow.append(titleLabel, titleInput);

    // Search row
    const searchWrap = doc.createElement("div");
    searchWrap.className = "k-tpl-search-wrap";
    const searchIcon = strokeIcon(doc, SEARCH_ICON, "k-qo-search-icon", 15);
    const searchInput = doc.createElement("input");
    searchInput.type = "text";
    searchInput.className = "k-tpl-search-input";
    searchInput.dataset.testid = "template-search-input";
    searchInput.placeholder = t("templates.search.placeholder");
    searchInput.setAttribute("aria-label", t("templates.search.label"));
    searchInput.setAttribute("role", "combobox");
    searchInput.setAttribute("aria-autocomplete", "list");
    searchInput.setAttribute("aria-expanded", "true");
    searchInput.setAttribute("aria-controls", "k-tpl-listbox");
    searchInput.spellcheck = false;
    searchInput.autocomplete = "off";
    searchInput.addEventListener("compositionstart", () => {
      composing = true;
    });
    searchInput.addEventListener("compositionend", () => {
      composing = false;
      selectedIndex = 0;
      clearConflictAndError();
      renderList();
    });
    searchInput.addEventListener("input", (e) => {
      if (composing || (e as InputEvent).isComposing) return;
      selectedIndex = 0;
      clearConflictAndError();
      renderList();
    });
    searchInput.addEventListener("keydown", handleNavKeydown);

    const clearBtn = doc.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "k-qo-clear";
    clearBtn.dataset.testid = "template-search-clear";
    clearBtn.setAttribute("aria-label", t("quickOpen.clear.label"));
    clearBtn.title = t("quickOpen.clear.tooltip");
    clearBtn.hidden = true;
    clearBtn.appendChild(strokeIcon(doc, CLOSE_ICON, "k-qo-clear-icon", 14));
    clearBtn.addEventListener("mousedown", (e) => e.preventDefault());
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      selectedIndex = 0;
      clearConflictAndError();
      renderList();
      searchInput.focus();
    });
    searchWrap.append(searchIcon, searchInput, clearBtn);

    // Section + List
    const section = doc.createElement("div");
    section.className = "k-tpl-section";
    section.dataset.testid = "template-section";
    section.hidden = true;

    const list = doc.createElement("div");
    list.id = "k-tpl-listbox";
    list.className = "k-tpl-list";
    list.dataset.testid = "template-list";
    list.setAttribute("role", "listbox");

    // Live preview bar
    const preview = doc.createElement("div");
    preview.className = "k-tpl-preview";
    preview.dataset.testid = "template-preview";
    preview.hidden = true;
    const previewLabel = doc.createElement("span");
    previewLabel.className = "k-tpl-preview-label";
    const previewValue = doc.createElement("span");
    previewValue.className = "k-tpl-preview-value";
    previewValue.dataset.testid = "template-preview-value";
    preview.append(previewLabel, previewValue);

    // Inline conflict resolution bar (never overwrites)
    const conflict = doc.createElement("div");
    conflict.className = "k-tpl-conflict";
    conflict.dataset.testid = "template-conflict";
    conflict.setAttribute("role", "alert");
    conflict.hidden = true;

    const conflictMsg = doc.createElement("div");
    conflictMsg.className = "k-tpl-conflict-msg";
    conflictMsg.dataset.testid = "template-conflict-message";

    const conflictRow = doc.createElement("div");
    conflictRow.className = "k-tpl-conflict-row";

    const conflictInput = doc.createElement("input");
    conflictInput.type = "text";
    conflictInput.className = "k-tpl-conflict-input";
    conflictInput.dataset.testid = "template-conflict-input";
    conflictInput.setAttribute(
      "aria-label",
      t("templates.conflict.inputLabel"),
    );
    conflictInput.spellcheck = false;
    conflictInput.autocomplete = "off";
    conflictInput.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229 || composing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        void submitSelected(conflictInput.value);
      }
    });

    const conflictSubmit = doc.createElement("button");
    conflictSubmit.type = "button";
    conflictSubmit.className = "k-tpl-btn k-tpl-btn-primary";
    conflictSubmit.dataset.testid = "template-conflict-confirm";
    conflictSubmit.textContent = t("templates.conflict.confirm");
    conflictSubmit.addEventListener("click", () => {
      void submitSelected(conflictInput.value);
    });

    conflictRow.append(conflictInput, conflictSubmit);
    conflict.append(conflictMsg, conflictRow);

    // Error bar
    const error = doc.createElement("div");
    error.className = "k-tpl-error";
    error.dataset.testid = "template-error";
    error.setAttribute("role", "alert");
    error.hidden = true;

    // Footer
    const footer = doc.createElement("div");
    footer.className = "k-tpl-footer";
    footer.dataset.testid = "template-footer";

    const hints = doc.createElement("div");
    hints.className = "k-tpl-hints";
    for (const text of [
      t("quickOpen.hint.move", { shortcut: "↑↓" }),
      t(
        activeMode === "insert"
          ? "templates.hint.insert"
          : "templates.hint.create",
        { shortcut: "Enter" },
      ),
      t("quickOpen.hint.close", { shortcut: "Esc" }),
    ]) {
      const span = doc.createElement("span");
      span.className = "k-qo-hint";
      span.textContent = text;
      hints.appendChild(span);
    }

    const actions = doc.createElement("div");
    actions.className = "k-tpl-actions";

    const cancelBtn = doc.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "k-tpl-btn";
    cancelBtn.dataset.testid = "template-cancel";
    cancelBtn.textContent = t("dialog.cancel");
    cancelBtn.addEventListener("click", () => close(true));

    const createBtn = doc.createElement("button");
    createBtn.type = "button";
    createBtn.className = "k-tpl-btn k-tpl-btn-primary";
    createBtn.dataset.testid = "template-create";
    createBtn.textContent =
      activeMode === "insert" ? t("templates.insert") : t("templates.create");
    createBtn.addEventListener("click", () => {
      void submitSelected();
    });

    actions.append(cancelBtn, createBtn);
    footer.append(hints, actions);

    dialog.append(
      header,
      titleRow,
      searchWrap,
      section,
      list,
      preview,
      conflict,
      error,
      footer,
    );
    root.appendChild(dialog);

    root.addEventListener("mousedown", (e) => {
      if (e.target === root) {
        e.preventDefault();
        close(true);
      }
    });

    titleInputEl = titleInput;
    searchInputEl = searchInput;
    clearSearchBtnEl = clearBtn;
    sectionEl = section;
    listEl = list;
    previewEl = preview;
    previewLabelEl = previewLabel;
    previewValueEl = previewValue;
    conflictEl = conflict;
    conflictMsgEl = conflictMsg;
    conflictInputEl = conflictInput;
    conflictSubmitBtnEl = conflictSubmit;
    errorEl = error;
    createBtnEl = createBtn;
    return root;
  }

  const onDocumentKeydown = (e: KeyboardEvent) => {
    if (!backdrop) return;
    if (e.isComposing || e.keyCode === 229 || composing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  async function open(openOptions?: TemplatePickerOpenOptions): Promise<void> {
    const nextMode = openOptions?.mode ?? "create";
    if (backdrop) {
      if (activeMode === nextMode && nextMode === "create") {
        titleInputEl?.focus();
        titleInputEl?.select();
        return;
      }
      close(false);
    }
    activeMode = nextMode;
    activeOnInsert = openOptions?.onInsert ?? null;
    previousFocus = doc.activeElement as HTMLElement | null;
    composing = false;
    loading = true;
    submitting = false;
    loadError = null;
    conflictTargetDir = null;
    templates = [];
    matches = [];
    selectedIndex = -1;
    contentCache.clear();

    backdrop = build();
    options.parent.appendChild(backdrop);
    doc.addEventListener("keydown", onDocumentKeydown, true);
    renderList();
    titleInputEl?.focus();

    try {
      const listing = await options.listTemplates();
      if (!backdrop) return;
      templates = listing.templates;
      selectedIndex = templates.length > 0 ? 0 : -1;
    } catch (err) {
      if (!backdrop) return;
      loadError = appErrorDetail(err);
    } finally {
      if (backdrop) {
        loading = false;
        renderList();
      }
    }
  }

  function close(restoreFocus = true): void {
    if (!backdrop) return;
    doc.removeEventListener("keydown", onDocumentKeydown, true);
    backdrop.remove();
    backdrop = null;
    titleInputEl = null;
    searchInputEl = null;
    clearSearchBtnEl = null;
    sectionEl = null;
    listEl = null;
    previewEl = null;
    previewLabelEl = null;
    previewValueEl = null;
    conflictEl = null;
    conflictMsgEl = null;
    conflictInputEl = null;
    conflictSubmitBtnEl = null;
    errorEl = null;
    createBtnEl = null;
    templates = [];
    matches = [];
    selectedIndex = -1;
    loading = false;
    submitting = false;
    composing = false;
    loadError = null;
    conflictTargetDir = null;
    activeMode = "create";
    activeOnInsert = null;
    contentCache.clear();

    const prev = previousFocus;
    previousFocus = null;
    if (restoreFocus) {
      if (options.onRestoreFocus) {
        options.onRestoreFocus(prev);
      } else if (prev?.isConnected) {
        prev.focus();
      }
    }
  }

  function destroy(): void {
    close(false);
  }

  return {
    open,
    close,
    isOpen: () => backdrop !== null,
    destroy,
  };
}

/** #226: inserts a rendered template into `view` (optionally replacing `replaceRange`) in one undoable transaction. */
export function insertRenderedTemplateIntoEditor(
  view: EditorView,
  rendered: RenderedTemplate,
  replaceRange?: ReplaceRange | null,
): boolean {
  if (view.state.readOnly) return false;
  let from: number;
  let to: number;
  if (replaceRange) {
    const docLen = view.state.doc.length;
    const rawFrom = Math.max(0, Math.min(replaceRange.from, docLen));
    const rawTo = Math.max(rawFrom, Math.min(replaceRange.to, docLen));
    const line = view.state.doc.lineAt(rawFrom);
    from =
      view.state.sliceDoc(line.from, rawFrom).trim() === ""
        ? line.from
        : rawFrom;
    to = rawTo;
  } else {
    from = view.state.selection.main.from;
    to = view.state.selection.main.to;
  }
  const cursor =
    rendered.cursorOffset > 0
      ? from + rendered.cursorOffset
      : from + rendered.content.length;
  view.dispatch({
    changes: { from, to, insert: rendered.content },
    selection: { anchor: cursor, head: cursor },
    annotations: [isolateHistory.of("full")],
    scrollIntoView: true,
    userEvent: "input.complete",
  });
  return true;
}
