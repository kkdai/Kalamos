import "./rename-links-dialog.css";

import { t } from "../i18n";
import type { LinkUpdateOutcome, LinkUpdatePlan } from "./rename-links";

/** Rows shown per file; the rest is counted so a huge note cannot freeze the dialog. */
const MAX_LINKS_SHOWN = 40;

export interface RenameLinksDialog {
  /** Resolves to the paths to update, or null for "rename only". */
  confirm: (plan: LinkUpdatePlan) => Promise<string[] | null>;
  showResults: (plan: LinkUpdatePlan, outcomes: LinkUpdateOutcome[]) => void;
  isOpen: () => boolean;
  destroy: () => void;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function displayPath(plan: LinkUpdatePlan, path: string): string {
  const dir = path.slice(0, path.lastIndexOf("/"));
  const rootGuess = plan.move.to.slice(0, plan.move.to.lastIndexOf("/"));
  return dir && dir !== rootGuess
    ? `${baseName(path)}  (${dir.slice(dir.lastIndexOf("/") + 1)})`
    : baseName(path);
}

export function createRenameLinksDialog(
  doc: Document = document,
): RenameLinksDialog {
  let backdrop: HTMLElement | null = null;
  let previousFocus: HTMLElement | null = null;
  let finish: ((value: string[] | null) => void) | null = null;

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

  function close(): void {
    backdrop?.remove();
    backdrop = null;
    doc.removeEventListener("keydown", onKeyDown, true);
    previousFocus?.focus?.();
    previousFocus = null;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !backdrop) return;
    event.preventDefault();
    event.stopPropagation();
    const done = finish;
    finish = null;
    close();
    done?.(null);
  }

  function open(titleKey: Parameters<typeof t>[0]) {
    close();
    previousFocus =
      doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
    backdrop = el("div", "k-rl-backdrop");
    const dialog = el("div", "k-rl-dialog");
    dialog.dataset.testid = "rename-links-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "k-rl-title");
    const header = el("div", "k-rl-header");
    const title = el("h2", "k-rl-title", t(titleKey));
    title.id = "k-rl-title";
    const summary = el("p", "k-rl-summary");
    summary.dataset.testid = "rename-links-summary";
    header.append(title, summary);
    const list = el("ul", "k-rl-list");
    list.dataset.testid = "rename-links-list";
    const footer = el("div", "k-rl-footer");
    dialog.append(header, list, footer);
    backdrop.append(dialog);
    doc.body.append(backdrop);
    doc.addEventListener("keydown", onKeyDown, true);
    return { summary, list, footer };
  }

  function confirm(plan: LinkUpdatePlan): Promise<string[] | null> {
    return new Promise((resolve) => {
      finish = resolve;
      const { summary, list, footer } = open("renameLinks.title");
      const totalLinks = plan.files.reduce((n, f) => n + f.edits.length, 0);
      summary.textContent = t("renameLinks.summary", {
        name: baseName(plan.move.from),
        newName: baseName(plan.move.to),
        links: totalLinks,
        files: plan.files.length,
      });
      const checks = new Map<string, HTMLInputElement>();
      const updateBtn = el("button", "k-rl-button k-rl-button-primary");
      updateBtn.type = "button";
      updateBtn.dataset.testid = "rename-links-confirm";
      const skipBtn = el("button", "k-rl-button", t("renameLinks.skip"));
      skipBtn.type = "button";
      skipBtn.dataset.testid = "rename-links-skip";

      const selectedPaths = () =>
        plan.files
          .filter((f) => checks.get(f.path)?.checked)
          .map((f) => f.path);
      const refreshButton = () => {
        const n = selectedPaths().length;
        updateBtn.textContent = t("renameLinks.update", { count: n });
        updateBtn.disabled = n === 0;
      };

      const frag = doc.createDocumentFragment();
      for (const file of plan.files) {
        const item = el("li", "k-rl-file");
        item.dataset.testid = "rename-links-file";
        item.dataset.path = file.path;
        const head = el("label", "k-rl-file-head");
        const box = el("input");
        box.type = "checkbox";
        box.checked = true;
        box.dataset.testid = "rename-links-check";
        box.addEventListener("change", refreshButton);
        checks.set(file.path, box);
        head.append(
          box,
          el("span", "k-rl-file-path", displayPath(plan, file.path)),
        );
        item.append(head);
        const links = el("ul", "k-rl-links");
        for (const edit of file.edits.slice(0, MAX_LINKS_SHOWN)) {
          const row = el("li", "k-rl-link");
          row.dataset.testid = "rename-links-link";
          row.append(
            el("span", "k-rl-line", `L${edit.line}`),
            el("span", "k-rl-old", edit.oldDest),
            el("span", "k-rl-arrow", "→"),
            el("span", "k-rl-new", edit.newDest),
          );
          links.append(row);
        }
        item.append(links);
        if (file.edits.length > MAX_LINKS_SHOWN) {
          item.append(
            el(
              "div",
              "k-rl-more",
              t("renameLinks.more", {
                count: file.edits.length - MAX_LINKS_SHOWN,
              }),
            ),
          );
        }
        frag.append(item);
      }
      list.append(frag);
      if (plan.truncated) {
        dialogNote(list, t("renameLinks.truncated"));
      }
      if (plan.unreadable.length > 0) {
        dialogNote(
          list,
          t("renameLinks.unreadable", { count: plan.unreadable.length }),
        );
      }

      const answer = (value: string[] | null) => {
        finish = null;
        close();
        resolve(value);
      };
      updateBtn.addEventListener("click", () => answer(selectedPaths()));
      skipBtn.addEventListener("click", () => answer(null));
      footer.append(skipBtn, updateBtn);
      refreshButton();
      updateBtn.focus();
    });
  }

  function dialogNote(list: HTMLElement, text: string): void {
    const note = el("li", "k-rl-note", text);
    note.dataset.testid = "rename-links-note";
    list.append(note);
  }

  function showResults(
    plan: LinkUpdatePlan,
    outcomes: LinkUpdateOutcome[],
  ): void {
    const updated = outcomes.filter((o) => o.status === "updated");
    const skipped = outcomes.filter((o) => o.status === "skipped");
    // Everything went well: no extra dialog, the links are simply fixed.
    if (skipped.length === 0) return;
    const { summary, list, footer } = open("renameLinks.resultTitle");
    summary.textContent = t("renameLinks.result", {
      updated: updated.length,
      skipped: skipped.length,
    });
    for (const o of outcomes) {
      const item = el("li", "k-rl-file");
      item.dataset.testid = "rename-links-result";
      item.dataset.status = o.status;
      item.dataset.path = o.path;
      const line = el("div", "k-rl-file-head");
      line.append(
        el(
          "span",
          o.status === "skipped" ? "k-rl-status-skipped" : "k-rl-file-path",
          o.status === "updated"
            ? t("renameLinks.statusUpdated")
            : t("renameLinks.statusSkipped"),
        ),
        el("span", "k-rl-file-path", displayPath(plan, o.path)),
      );
      item.append(line);
      if (o.status === "skipped") {
        const reasonKey =
          o.reason === "changed-on-disk"
            ? "renameLinks.reason.changed"
            : o.reason === "missing"
              ? "renameLinks.reason.missing"
              : o.reason === "tab-closed"
                ? "renameLinks.reason.tabClosed"
                : "renameLinks.reason.error";
        item.append(
          el(
            "div",
            "k-rl-more",
            o.message ? `${t(reasonKey)} (${o.message})` : t(reasonKey),
          ),
        );
      }
      list.append(item);
    }
    dialogNote(list, t("renameLinks.keepRename"));
    const closeBtn = el(
      "button",
      "k-rl-button k-rl-button-primary",
      t("renameLinks.close"),
    );
    closeBtn.type = "button";
    closeBtn.dataset.testid = "rename-links-close";
    closeBtn.addEventListener("click", close);
    footer.append(closeBtn);
    closeBtn.focus();
  }

  return {
    confirm,
    showResults,
    isOpen: () => backdrop !== null,
    destroy: () => {
      const done = finish;
      finish = null;
      close();
      done?.(null);
    },
  };
}
