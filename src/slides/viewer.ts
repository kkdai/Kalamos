import "./viewer.css";
import type { EditorState } from "@codemirror/state";
import { type DiagramTheme, readDiagramTheme } from "../editor/diagrams";
import { ensureAssetFileAllowed } from "../editor/images";
import { captureTableCellSelection } from "../editor/tables";
import { t } from "../i18n";
import { isImeKey } from "../ime";
import { localFileUrl } from "../ipc";

async function loadSlideImage(img: HTMLImageElement) {
  const path = img.dataset.slideFile;
  if (!path) return;
  const allowed = await ensureAssetFileAllowed(path);
  if (!img.isConnected) return;
  delete img.dataset.slideFile;
  if (allowed) img.src = localFileUrl(path);
  else img.replaceWith(`[${img.alt || t("editor.image.loadFailed")}]`);
}

/** Read-only snapshot. Do not replace the editor's document, selection or undo history. */
export function openSlideViewer(
  state: EditorState,
  mathAutoNumber: boolean,
  onClose: () => void,
): (() => void) | null {
  // Custom modals (e.g. Insert Table) aren't native <dialog> elements.
  if (document.querySelector('[aria-modal="true"]')) return null;
  const restoreCellSelection = captureTableCellSelection(
    document.activeElement,
  );
  const dialog = document.createElement("dialog");
  dialog.className = "k-slides";
  dialog.dataset.testid = "slides";
  dialog.setAttribute("aria-label", t("menu.view.slides"));
  const stage = document.createElement("div");
  stage.className = "k-slide-stage";
  stage.tabIndex = 0;
  stage.textContent = t("slides.loading");
  const controls = document.createElement("div");
  controls.className = "k-slide-controls";
  const count = document.createElement("output");
  count.setAttribute("aria-live", "polite");

  const appearance = window.matchMedia?.("(prefers-color-scheme: dark)");
  let latestTheme: DiagramTheme | undefined;
  let pages: HTMLElement[] = [];
  let index = 0;
  function show(next: number) {
    if (next < 0 || next >= pages.length) return;
    index = next;
    stage.replaceChildren(pages[index]);
    for (const img of stage.querySelectorAll<HTMLImageElement>(
      "img[data-slide-file]",
    )) {
      void loadSlideImage(img);
    }
    stage.scrollTop = 0;
    stage.scrollLeft = 0;
    count.textContent = `${index + 1} / ${pages.length}`;
    prev.disabled = index === 0;
    nextBtn.disabled = index === pages.length - 1;
    if (document.activeElement === document.body) stage.focus();
  }

  function close() {
    if (!dialog.isConnected) return;
    window.removeEventListener("keydown", keydown, true);
    appearance?.removeEventListener("change", render);
    dialog.close?.();
    dialog.remove();
    onClose();
    restoreCellSelection?.();
  }

  function keydown(event: KeyboardEvent) {
    // The app's window shortcuts must not edit or replace the hidden document.
    event.stopPropagation();
    if (isImeKey(event)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyW") {
        event.preventDefault();
        close();
      }
      return;
    }
    switch (event.key) {
      case "Escape":
      case "F5":
        if (!event.repeat) close();
        break;
      case " ":
        if (event.target instanceof HTMLButtonElement) return;
        show(index + (event.shiftKey ? -1 : 1));
        break;
      case "ArrowRight":
      case "PageDown":
        show(index + 1);
        break;
      case "ArrowLeft":
      case "PageUp":
        show(index - 1);
        break;
      case "Home":
        show(0);
        break;
      case "End":
        show(pages.length - 1);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  function button(text: string, label: string, run: () => void) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = text;
    el.title = label;
    el.setAttribute("aria-label", label);
    el.addEventListener("click", run);
    return el;
  }
  const prev = button("←", t("slides.previous"), () => show(index - 1));
  const nextBtn = button("→", t("slides.next"), () => show(index + 1));
  prev.disabled = nextBtn.disabled = true;
  controls.append(
    prev,
    count,
    nextBtn,
    button("Esc", t("slides.close"), close),
  );
  dialog.append(stage, controls);
  dialog.addEventListener("cancel", close);
  document.body.append(dialog);
  if (dialog.showModal) dialog.showModal();
  else dialog.open = true;
  stage.focus({ preventScroll: true });
  window.addEventListener("keydown", keydown, true);

  // CSS updates immediately, but Mermaid embeds the palette in static SVGs.
  async function render() {
    if (
      pages.length &&
      !pages.some((page) => page.querySelector(".k-diagram, .k-diagram-error"))
    ) {
      return;
    }
    const theme = readDiagramTheme();
    if (theme.key === latestTheme?.key) return;
    latestTheme = theme;
    const current = () => dialog.isConnected && latestTheme === theme;
    try {
      const { slidePages } = await import("./pages");
      if (!current()) return;
      const result = await slidePages(state, mathAutoNumber, theme);
      if (!current()) return;
      const { scrollTop, scrollLeft } = stage;
      pages = result;
      if (pages.length) {
        show(index);
        stage.scrollTop = scrollTop;
        stage.scrollLeft = scrollLeft;
      } else stage.textContent = t("slides.empty");
    } catch {
      if (current() && !pages.length) stage.textContent = t("slides.failed");
    }
  }
  appearance?.addEventListener("change", render);
  void render();
  return close;
}
