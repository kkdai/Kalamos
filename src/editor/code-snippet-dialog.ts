import "./code-snippet-dialog.css";

import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import type { EditorView } from "@codemirror/view";
import { t } from "../i18n";
import { isImeKey } from "../ime";
import {
  listSourcePaths,
  MAX_QUICK_OPEN_PATHS,
  pickSourceFilePath,
  type SourceFileResult,
} from "../ipc";
import { toNativePath } from "../platform";
import {
  type PreparedCandidate,
  prepareCandidates,
  searchQuickOpen,
} from "../quick-open/fuzzy";
import { renderHighlightedText } from "../quick-open/quick-open";
import { findCodeBlock } from "./code-block-ops";
import type { LineRange } from "./code-info";
import {
  parseRangeInput,
  resolveSnippetPath,
  sliceSource,
  snippetFileValue,
  splitSourceLines,
} from "./code-snippet";
import { insertSnippetSpec, replaceSnippetSpec } from "./code-snippet-edit";
import type { SnippetSourceProvider } from "./code-snippet-status";
import { imageDocPathField } from "./images";
import type { ReplaceRange } from "./paragraph-commands";
import { getLoadedSlashMenuRegistry } from "./slash-menu";

/**
 * #225: 「插入程式碼片段…」. Step 1 picks a file (fuzzy search over the open
 * folder like Quick Open, 瀏覽…, or a file dropped on the window); step 2
 * shows its lines so a range can be dragged out or typed ("40-62"). The same
 * dialog re-picks the range of an existing snippet (重新選取範圍).
 * DOM APIs only; one dispatch at the end, so one undo step.
 */

export interface SnippetDialogOptions {
  view: EditorView;
  /** The open folder (for the file list), null when none. */
  folder: string | null;
  provider: SnippetSourceProvider;
  /** Start at the line step with this file (a dropped file, or the file of the block being reselected). */
  initialPath?: string;
  /** Replace the snippet block that starts here instead of inserting a new one. */
  reselectFrom?: number;
  /** #241: `/query` range from the slash menu to replace in the same transaction. */
  replaceRange?: ReplaceRange;
  doc?: Document;
}

const LINE_HEIGHT = 20;
const OVERSCAN = 12;
const MAX_LISTED = 50;

/** The language to put in the fence for `path` (`""` when none is known). */
export function languageForFile(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const desc = LanguageDescription.matchFilename(languages, name);
  return desc ? desc.name.toLowerCase() : "";
}

export function openCodeSnippetDialog(
  options: SnippetDialogOptions,
): Promise<boolean> {
  const { view, provider } = options;
  const doc = options.doc ?? view.dom.ownerDocument;
  if (view.state.readOnly) return Promise.resolve(false);
  doc.querySelector(".k-snippet-dialog-backdrop")?.remove();

  const docPath = view.state.field(imageDocPathField, false) ?? null;
  const startDoc = view.state.doc;
  const reselectBlock =
    options.reselectFrom !== undefined
      ? findCodeBlock(view.state, options.reselectFrom)
      : null;

  return new Promise<boolean>((resolve) => {
    let candidates: PreparedCandidate[] | null = null;
    let truncated = false;
    let matches: ReturnType<typeof searchQuickOpen> = [];
    let selectedIndex = 0;
    let composing = false;

    let sourcePath: string | null = null;
    let source: SourceFileResult | null = null;
    let totalLines = 0;
    let range: LineRange | null = null;
    let anchor = 1;
    let dragging = false;
    let readSeq = 0;
    let finished = false;
    let confirming = false;

    const backdrop = doc.createElement("div");
    backdrop.className = "k-snippet-dialog-backdrop";
    const panel = doc.createElement("div");
    panel.className = "k-snippet-dialog";
    panel.dataset.testid = "snippet-dialog";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    const titleText = reselectBlock
      ? t("editor.codeSnippet.reselectTitle")
      : t("editor.codeSnippet.dialogTitle");
    panel.setAttribute("aria-label", titleText);
    backdrop.append(panel);

    const heading = doc.createElement("div");
    heading.className = "k-snippet-title";
    heading.textContent = titleText;
    panel.append(heading);

    // ---- step 1: pick a file ----
    const pickStep = doc.createElement("div");
    pickStep.className = "k-snippet-step";
    pickStep.dataset.testid = "snippet-step-file";
    const search = doc.createElement("input");
    search.type = "text";
    search.className = "k-snippet-input";
    search.dataset.testid = "snippet-search";
    search.placeholder = t("editor.codeSnippet.pickPlaceholder");
    search.setAttribute("aria-label", t("editor.codeSnippet.pickLabel"));
    search.setAttribute("role", "combobox");
    search.setAttribute("aria-expanded", "true");
    search.setAttribute("aria-controls", "k-snippet-files");
    search.setAttribute("aria-autocomplete", "list");
    search.autocomplete = "off";
    search.spellcheck = false;
    const list = doc.createElement("div");
    list.className = "k-snippet-files";
    list.id = "k-snippet-files";
    list.setAttribute("role", "listbox");
    list.dataset.testid = "snippet-files";
    const pickNote = doc.createElement("div");
    pickNote.className = "k-snippet-note";
    const browse = doc.createElement("button");
    browse.type = "button";
    browse.className = "k-snippet-btn";
    browse.dataset.testid = "snippet-browse";
    browse.textContent = t("editor.codeSnippet.browse");
    const pickActions = doc.createElement("div");
    pickActions.className = "k-snippet-actions";
    const pickCancel = doc.createElement("button");
    pickCancel.type = "button";
    pickCancel.className = "k-snippet-btn";
    pickCancel.textContent = t("editor.codeSnippet.cancel");
    pickActions.append(browse, pickCancel);
    pickStep.append(search, list, pickNote, pickActions);

    // ---- step 2: pick lines ----
    const rangeStep = doc.createElement("div");
    rangeStep.className = "k-snippet-step";
    rangeStep.dataset.testid = "snippet-step-range";
    rangeStep.hidden = true;
    const fileRow = doc.createElement("div");
    fileRow.className = "k-snippet-filerow";
    const fileName = doc.createElement("span");
    fileName.className = "k-snippet-filename";
    fileName.dataset.testid = "snippet-file";
    const changeFile = doc.createElement("button");
    changeFile.type = "button";
    changeFile.className = "k-snippet-link";
    changeFile.textContent = t("editor.codeSnippet.changeFile");
    fileRow.append(fileName, changeFile);
    const preview = doc.createElement("div");
    preview.className = "k-snippet-preview";
    preview.dataset.testid = "snippet-preview";
    preview.tabIndex = 0;
    preview.setAttribute("role", "listbox");
    preview.setAttribute("aria-multiselectable", "true");
    preview.setAttribute("aria-label", t("editor.codeSnippet.preview"));
    const previewInner = doc.createElement("div");
    previewInner.className = "k-snippet-preview-inner";
    preview.append(previewInner);
    const rangeRow = doc.createElement("div");
    rangeRow.className = "k-snippet-rangerow";
    const rangeLabel = doc.createElement("label");
    rangeLabel.textContent = t("editor.codeSnippet.rangeLabel");
    const rangeInput = doc.createElement("input");
    rangeInput.type = "text";
    rangeInput.className = "k-snippet-input k-snippet-range";
    rangeInput.dataset.testid = "snippet-range";
    rangeInput.placeholder = t("editor.codeSnippet.rangePlaceholder");
    rangeInput.autocomplete = "off";
    rangeInput.spellcheck = false;
    rangeInput.inputMode = "numeric";
    rangeLabel.append(rangeInput);
    const summary = doc.createElement("span");
    summary.className = "k-snippet-summary";
    summary.dataset.testid = "snippet-summary";
    rangeRow.append(rangeLabel, summary);
    const message = doc.createElement("div");
    message.className = "k-snippet-note";
    message.dataset.testid = "snippet-message";
    message.setAttribute("role", "status");
    const rangeActions = doc.createElement("div");
    rangeActions.className = "k-snippet-actions";
    const insertBtn = doc.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "k-snippet-btn is-primary";
    insertBtn.dataset.testid = "snippet-insert";
    insertBtn.textContent = t("editor.codeSnippet.insert");
    const rangeCancel = doc.createElement("button");
    rangeCancel.type = "button";
    rangeCancel.className = "k-snippet-btn";
    rangeCancel.textContent = t("editor.codeSnippet.cancel");
    rangeActions.append(rangeCancel, insertBtn);
    rangeStep.append(fileRow, preview, rangeRow, message, rangeActions);
    panel.append(pickStep, rangeStep);

    // ---- finishing ----
    function close(result: boolean): void {
      if (finished) return;
      finished = true;
      readSeq++;
      doc.removeEventListener("mousemove", onDocMouseMove, true);
      doc.removeEventListener("mouseup", onDocMouseUp, true);
      backdrop.remove();
      view.focus();
      resolve(result);
    }

    // ---- step 1 ----
    function renderFiles(): void {
      const query = search.value.trim();
      const prepared = candidates ?? [];
      matches = query
        ? searchQuickOpen(prepared, [], query, options.folder, MAX_LISTED)
        : prepared.slice(0, MAX_LISTED).map((c) => ({
            path: c.path,
            name: c.name,
            dir: c.dir,
            nameMatches: [],
            dirMatches: [],
            score: 0,
            isRecent: false,
          }));
      selectedIndex = matches.length === 0 ? -1 : 0;
      list.replaceChildren();
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const item = doc.createElement("button");
        item.type = "button";
        item.id = `k-snippet-file-${i}`;
        item.className = "k-snippet-file";
        item.dataset.testid = "snippet-file-item";
        item.dataset.path = m.path;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(i === selectedIndex));
        item.title = toNativePath(m.path);
        const nameEl = doc.createElement("span");
        nameEl.className = "k-qo-name";
        renderHighlightedText(nameEl, m.name, m.nameMatches, doc);
        item.append(nameEl);
        if (m.dir) {
          const dirEl = doc.createElement("span");
          dirEl.className = "k-qo-dir";
          renderHighlightedText(dirEl, toNativePath(m.dir), m.dirMatches, doc);
          item.append(dirEl);
        }
        item.addEventListener("mousedown", (e) => e.preventDefault());
        item.addEventListener("click", () => void chooseFile(m.path));
        list.append(item);
      }
      if (selectedIndex >= 0) {
        search.setAttribute(
          "aria-activedescendant",
          `k-snippet-file-${selectedIndex}`,
        );
      } else {
        search.removeAttribute("aria-activedescendant");
      }
      if (matches.length === 0) {
        const empty = doc.createElement("div");
        empty.className = "k-snippet-empty";
        empty.dataset.testid = "snippet-files-empty";
        empty.textContent =
          options.folder === null
            ? t("editor.codeSnippet.pickNoFolder")
            : candidates === null
              ? t("editor.codeSnippet.loading")
              : t("editor.codeSnippet.pickEmpty");
        list.append(empty);
      }
      pickNote.textContent = truncated
        ? t("editor.codeSnippet.pickTruncated", {
            limit: MAX_QUICK_OPEN_PATHS.toLocaleString(),
          })
        : "";
    }

    function moveSelection(delta: 1 | -1): void {
      if (matches.length === 0) return;
      selectedIndex = (selectedIndex + delta + matches.length) % matches.length;
      list.querySelectorAll<HTMLElement>(".k-snippet-file").forEach((el, i) => {
        el.setAttribute("aria-selected", String(i === selectedIndex));
        if (i === selectedIndex) el.scrollIntoView?.({ block: "nearest" });
      });
      search.setAttribute(
        "aria-activedescendant",
        `k-snippet-file-${selectedIndex}`,
      );
    }

    async function loadCandidates(): Promise<void> {
      if (options.folder === null) {
        candidates = [];
        renderFiles();
        return;
      }
      try {
        const res = await listSourcePaths(options.folder);
        if (finished) return;
        candidates = prepareCandidates(res.paths, options.folder);
        truncated = res.truncated;
      } catch {
        candidates = [];
      }
      if (!finished) renderFiles();
    }

    // ---- step 2 ----
    function setMessage(text: string, isError: boolean): void {
      message.textContent = text;
      message.classList.toggle("is-error", isError && text !== "");
    }

    function syncRangeUi(fromInput = false): void {
      const rows =
        previewInner.querySelectorAll<HTMLElement>(".k-snippet-line");
      for (const row of rows) {
        const n = Number(row.dataset.line);
        const on = range !== null && n >= range[0] && n <= range[1];
        row.classList.toggle("is-selected", on);
        row.setAttribute("aria-selected", String(on));
      }
      if (!fromInput) {
        rangeInput.value = range
          ? range[0] === range[1]
            ? String(range[0])
            : `${range[0]}-${range[1]}`
          : "";
      }
      summary.textContent = range
        ? t("editor.codeSnippet.selected", { count: range[1] - range[0] + 1 })
        : "";
      insertBtn.disabled = range === null || source?.status !== "ok";
    }

    function renderWindow(): void {
      if (source?.status !== "ok") return;
      const lines = splitSourceLines(source.content ?? "");
      const first = Math.max(
        0,
        Math.floor(preview.scrollTop / LINE_HEIGHT) - OVERSCAN,
      );
      const last = Math.min(
        lines.length,
        Math.ceil((preview.scrollTop + preview.clientHeight) / LINE_HEIGHT) +
          OVERSCAN,
      );
      previewInner.replaceChildren();
      for (let i = first; i < last; i++) {
        const row = doc.createElement("div");
        row.className = "k-snippet-line";
        row.dataset.testid = "snippet-line";
        row.dataset.line = String(i + 1);
        row.setAttribute("role", "option");
        row.style.top = `${i * LINE_HEIGHT}px`;
        const num = doc.createElement("span");
        num.className = "k-snippet-ln";
        num.textContent = String(i + 1);
        const text = doc.createElement("span");
        text.className = "k-snippet-text";
        text.textContent = lines[i] === "" ? " " : lines[i];
        row.append(num, text);
        previewInner.append(row);
      }
      syncRangeUi(true);
    }

    function lineAt(clientY: number): number {
      const top = preview.getBoundingClientRect().top;
      const n =
        Math.floor((clientY - top + preview.scrollTop) / LINE_HEIGHT) + 1;
      return Math.max(1, Math.min(totalLines, n));
    }

    function selectLines(a: number, b: number): void {
      range = [Math.min(a, b), Math.max(a, b)];
      setMessage("", false);
      syncRangeUi();
    }

    function scrollToLine(n: number): void {
      const top = (n - 1) * LINE_HEIGHT;
      if (top < preview.scrollTop) preview.scrollTop = top;
      else if (top + LINE_HEIGHT > preview.scrollTop + preview.clientHeight) {
        preview.scrollTop = top + LINE_HEIGHT - preview.clientHeight;
      }
    }

    function onDocMouseMove(e: MouseEvent): void {
      if (!dragging) return;
      const rect = preview.getBoundingClientRect();
      if (e.clientY < rect.top + 16) preview.scrollTop -= LINE_HEIGHT;
      else if (e.clientY > rect.bottom - 16) preview.scrollTop += LINE_HEIGHT;
      selectLines(anchor, lineAt(e.clientY));
    }

    function onDocMouseUp(): void {
      dragging = false;
    }

    preview.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || totalLines === 0) return;
      e.preventDefault();
      preview.focus();
      const n = lineAt(e.clientY);
      if (e.shiftKey && range) {
        selectLines(anchor, n);
      } else {
        anchor = n;
        selectLines(n, n);
      }
      dragging = true;
    });
    preview.addEventListener("scroll", () => renderWindow());
    preview.addEventListener("keydown", (e) => {
      if (totalLines === 0) return;
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (step === 0) return;
      e.preventDefault();
      const head = range ? (range[0] === anchor ? range[1] : range[0]) : anchor;
      const next = Math.max(1, Math.min(totalLines, head + step));
      if (!e.shiftKey || !range) anchor = next;
      selectLines(anchor, next);
      scrollToLine(next);
    });

    rangeInput.addEventListener("input", () => {
      if (composing) return;
      applyTypedRange();
    });
    rangeInput.addEventListener("compositionstart", () => {
      composing = true;
    });
    rangeInput.addEventListener("compositionend", () => {
      composing = false;
      applyTypedRange();
    });

    function applyTypedRange(): void {
      const res = parseRangeInput(rangeInput.value, totalLines);
      if (res.ok) {
        range = res.range;
        anchor = res.range[0];
        setMessage("", false);
        scrollToLine(res.range[0]);
        renderWindow();
      } else {
        range = null;
        setMessage(
          res.reason === "empty"
            ? t("editor.codeSnippet.rangeHint")
            : res.reason === "invalid"
              ? t("editor.codeSnippet.rangeInvalid")
              : t("editor.codeSnippet.rangeOutOfRange", { total: totalLines }),
          res.reason !== "empty",
        );
        syncRangeUi(true);
      }
    }

    async function chooseFile(path: string): Promise<void> {
      const seq = ++readSeq;
      sourcePath = path;
      source = null;
      range = null;
      totalLines = 0;
      pickStep.hidden = true;
      rangeStep.hidden = false;
      fileName.textContent = toNativePath(path);
      previewInner.replaceChildren();
      previewInner.style.height = "0px";
      rangeInput.value = "";
      setMessage(t("editor.codeSnippet.loading"), false);
      syncRangeUi(true);
      let result: SourceFileResult;
      try {
        result = await provider.readFresh(path);
      } catch {
        result = { status: "unreadable", size: 0, mtimeMs: 0 };
      }
      if (finished || seq !== readSeq) return;
      source = result;
      if (result.status !== "ok") {
        setMessage(
          result.status === "tooLarge"
            ? t("editor.codeSnippet.tooLarge")
            : result.status === "binary"
              ? t("editor.codeSnippet.binary")
              : result.status === "missing"
                ? t("editor.codeSnippet.missing")
                : t("editor.codeSnippet.unreadable"),
          true,
        );
        syncRangeUi(true);
        changeFile.focus();
        return;
      }
      totalLines = splitSourceLines(result.content ?? "").length;
      if (totalLines === 0) {
        setMessage(t("editor.codeSnippet.emptyFile"), true);
        syncRangeUi(true);
        return;
      }
      previewInner.style.height = `${totalLines * LINE_HEIGHT}px`;
      const initial =
        reselectBlock?.info.lines &&
        sourcePath ===
          resolveSnippetPath(docPath, reselectBlock.info.file ?? "")
          ? reselectBlock.info.lines
          : null;
      if (initial && initial[1] <= totalLines) {
        range = initial;
        anchor = initial[0];
      }
      setMessage(t("editor.codeSnippet.rangeHint"), false);
      preview.scrollTop = range ? Math.max(0, (range[0] - 3) * LINE_HEIGHT) : 0;
      renderWindow();
      syncRangeUi();
      rangeInput.focus();
      rangeInput.select();
    }

    async function confirm(): Promise<void> {
      if (
        finished ||
        confirming ||
        !sourcePath ||
        !source ||
        source.status !== "ok" ||
        !range
      ) {
        return;
      }
      const code = sliceSource(source.content ?? "", range);
      if (code === null) return;
      const sameFile =
        reselectBlock?.info.file != null &&
        resolveSnippetPath(docPath, reselectBlock.info.file) === sourcePath;
      const file = sameFile
        ? (reselectBlock?.info.file as string)
        : snippetFileValue(docPath, sourcePath);
      const block =
        options.reselectFrom !== undefined
          ? findCodeBlock(view.state, options.reselectFrom)
          : null;
      if (block) {
        const spec = replaceSnippetSpec(
          view.state,
          block,
          { file, range },
          source,
        );
        if (spec) view.dispatch(spec);
        close(true);
        return;
      }
      const snippetSpec = {
        lang: languageForFile(sourcePath),
        file,
        range,
        code,
      };
      if (options.replaceRange && view.state.doc === startDoc) {
        const replaceRange = options.replaceRange;
        confirming = true;
        try {
          const reg =
            getLoadedSlashMenuRegistry() ??
            (await import("./slash-menu-registry"));
          if (finished || view.state.readOnly) return;
          if (view.state.doc === startDoc) {
            reg.runEditorCommandReplacingRange(view, replaceRange, (v) => {
              v.dispatch(insertSnippetSpec(v.state, snippetSpec));
            });
          } else {
            view.dispatch(insertSnippetSpec(view.state, snippetSpec));
          }
          close(true);
        } finally {
          confirming = false;
        }
        return;
      }
      view.dispatch(insertSnippetSpec(view.state, snippetSpec));
      close(true);
    }

    insertBtn.addEventListener("click", () => {
      void confirm();
    });
    rangeCancel.addEventListener("click", () => close(false));
    pickCancel.addEventListener("click", () => close(false));
    changeFile.addEventListener("click", () => {
      readSeq++;
      rangeStep.hidden = true;
      pickStep.hidden = false;
      search.focus();
    });
    browse.addEventListener("click", () => {
      void pickSourceFilePath().then((path) => {
        if (path && !finished) void chooseFile(path);
      });
    });
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) close(false);
    });

    search.addEventListener("input", () => {
      if (composing) return;
      renderFiles();
    });
    search.addEventListener("compositionstart", () => {
      composing = true;
    });
    search.addEventListener("compositionend", () => {
      composing = false;
      renderFiles();
    });

    panel.addEventListener("keydown", (e) => {
      if (isImeKey(e, composing)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(false);
        return;
      }
      if (e.key === "Tab") {
        const focusable = [
          ...panel.querySelectorAll<HTMLElement>(
            "input, button, [tabindex='0']",
          ),
        ].filter(
          (el) =>
            !el.closest("[hidden]") &&
            !(el as HTMLButtonElement).disabled &&
            !el.classList.contains("k-snippet-file"),
        );
        if (focusable.length === 0) return;
        const idx = focusable.indexOf(doc.activeElement as HTMLElement);
        const next = e.shiftKey
          ? focusable[(idx <= 0 ? focusable.length : idx) - 1]
          : focusable[(idx + 1) % focusable.length];
        e.preventDefault();
        next.focus();
        return;
      }
      if (e.target === search) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveSelection(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          moveSelection(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          const m = matches[selectedIndex];
          if (m) void chooseFile(m.path);
        }
      } else if (e.target === rangeInput && e.key === "Enter") {
        e.preventDefault();
        void confirm();
      }
    });

    doc.addEventListener("mousemove", onDocMouseMove, true);
    doc.addEventListener("mouseup", onDocMouseUp, true);
    doc.body.append(backdrop);

    // Reselecting starts on the snippet's own file.
    const startPath =
      options.initialPath ??
      (reselectBlock?.info.file
        ? resolveSnippetPath(docPath, reselectBlock.info.file)
        : null);
    if (startPath) {
      void chooseFile(startPath);
    } else {
      renderFiles();
      search.focus();
      void loadCandidates();
    }
  });
}
