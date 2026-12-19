import "./feature-notice-banner.css";
import { type MessageKey, t } from "../i18n";
import { shortcutLabel } from "../platform";
import type { PreferencesTab } from "../preferences/preferences";
import type { FeatureNoticeId } from "./feature-notices";

interface FeatureNoticeDefinition {
  id: FeatureNoticeId;
  messageKey: MessageKey;
  prefsHintKey: MessageKey;
  prefsLinkKey: MessageKey;
  prefsTab: PreferencesTab;
  dismissKey: MessageKey;
  disableKey?: MessageKey;
}

const FEATURE_NOTICES: Record<FeatureNoticeId, FeatureNoticeDefinition> = {
  "auto-pair-markdown": {
    id: "auto-pair-markdown",
    messageKey: "featureNotice.autoPairMarkdown.message",
    prefsHintKey: "featureNotice.autoPairMarkdown.prefsHint",
    prefsLinkKey: "featureNotice.autoPairMarkdown.prefsLink",
    prefsTab: "editor",
    dismissKey: "featureNotice.autoPairMarkdown.dismiss",
    disableKey: "featureNotice.autoPairMarkdown.disable",
  },
  "image-save-dir-overrides-upload": {
    id: "image-save-dir-overrides-upload",
    messageKey: "featureNotice.imageSaveDirOverridesUpload.message",
    prefsHintKey: "featureNotice.imageSaveDirOverridesUpload.prefsHint",
    prefsLinkKey: "featureNotice.imageSaveDirOverridesUpload.prefsLink",
    prefsTab: "images",
    dismissKey: "featureNotice.imageSaveDirOverridesUpload.dismiss",
  },
};

export interface CreateFeatureNoticeBannerOptions {
  parent: HTMLElement;
  before?: HTMLElement | null;
  onDisableFeature: (id: FeatureNoticeId) => void | Promise<void>;
  onOpenPreferences: (tab: PreferencesTab) => void | Promise<void>;
  onDismiss?: (id: FeatureNoticeId, restoreFocus: boolean) => void;
}

export interface FeatureNoticeBanner {
  element: HTMLElement;
  show: (id: FeatureNoticeId) => void;
  hide: (restoreFocus?: boolean) => void;
  getNoticeId: () => FeatureNoticeId | null;
  destroy: () => void;
}

const SPARKLE_ICON_SVG = `<svg class="k-icon k-feature-notice-icon" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>`;
const INLINE_SYMBOL_RE = /(`|\*\*)/g;

function renderFormattedMessage(container: HTMLElement, text: string): void {
  container.textContent = "";
  const parts = text.split(INLINE_SYMBOL_RE);
  for (const part of parts) {
    if (!part) continue;
    if (part === "`" || part === "**") {
      const code = document.createElement("code");
      code.className = "k-feature-notice-code";
      code.textContent = part;
      container.appendChild(code);
    } else {
      container.appendChild(document.createTextNode(part));
    }
  }
}

export function createFeatureNoticeBanner(
  options: CreateFeatureNoticeBannerOptions,
): FeatureNoticeBanner {
  let currentId: FeatureNoticeId | null = null;
  let busy = false;

  const root = document.createElement("div");
  root.className = "k-feature-notice-banner";
  root.dataset.testid = "feature-notice-banner";
  root.dataset.visible = "false";
  root.dataset.noticeId = "";
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", t("featureNotice.regionLabel"));

  const lead = document.createElement("div");
  lead.className = "k-feature-notice-lead";
  lead.innerHTML = SPARKLE_ICON_SVG;

  const body = document.createElement("div");
  body.className = "k-feature-notice-body";

  const messageEl = document.createElement("span");
  messageEl.className = "k-feature-notice-message";
  messageEl.dataset.testid = "feature-notice-message";
  messageEl.setAttribute("aria-live", "polite");

  const hintEl = document.createElement("span");
  hintEl.className = "k-feature-notice-hint";
  hintEl.dataset.testid = "feature-notice-hint";

  const prefsBtn = document.createElement("button");
  prefsBtn.type = "button";
  prefsBtn.className = "k-feature-notice-link";
  prefsBtn.dataset.testid = "feature-notice-prefs";

  body.append(messageEl, hintEl);
  lead.appendChild(body);

  const actionsEl = document.createElement("div");
  actionsEl.className = "k-feature-notice-actions";

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "k-feature-notice-btn k-feature-notice-btn-primary";
  dismissBtn.dataset.testid = "feature-notice-dismiss";

  const disableBtn = document.createElement("button");
  disableBtn.type = "button";
  disableBtn.className = "k-feature-notice-btn";
  disableBtn.dataset.testid = "feature-notice-disable";

  const interactiveButtons = [prefsBtn, dismissBtn, disableBtn];
  function setButtonsDisabled(disabled: boolean): void {
    for (const btn of interactiveButtons) {
      btn.disabled = disabled;
    }
  }

  function hide(restoreFocus = false): void {
    const prevId = currentId;
    const hadFocus = root.contains(document.activeElement);
    currentId = null;
    root.dataset.visible = "false";
    root.dataset.noticeId = "";
    messageEl.textContent = "";
    hintEl.textContent = "";
    if (prevId) {
      options.onDismiss?.(prevId, restoreFocus || hadFocus);
    }
  }

  async function runAction(fn: () => void | Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    setButtonsDisabled(true);
    try {
      await fn();
    } finally {
      busy = false;
      setButtonsDisabled(false);
    }
  }

  dismissBtn.addEventListener("click", () => {
    hide(true);
  });

  disableBtn.addEventListener("click", () => {
    const id = currentId;
    if (!id) return;
    void runAction(async () => {
      await options.onDisableFeature(id);
      if (currentId === id) {
        hide(true);
      }
    });
  });

  prefsBtn.addEventListener("click", () => {
    const id = currentId;
    if (!id) return;
    const def = FEATURE_NOTICES[id];
    void runAction(() => options.onOpenPreferences(def.prefsTab));
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && currentId !== null) {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    }
  };
  root.addEventListener("keydown", onKeyDown);

  actionsEl.append(dismissBtn, disableBtn);
  root.append(lead, actionsEl);

  if (options.before && options.before.parentElement === options.parent) {
    options.parent.insertBefore(root, options.before);
  } else {
    options.parent.appendChild(root);
  }

  function show(id: FeatureNoticeId): void {
    const def = FEATURE_NOTICES[id];
    currentId = id;
    root.setAttribute("aria-label", t("featureNotice.regionLabel"));
    root.dataset.noticeId = id;
    root.dataset.visible = "true";

    renderFormattedMessage(messageEl, shortcutLabel(t(def.messageKey)));

    hintEl.textContent = "";
    const prefsTemplate = t(def.prefsHintKey);
    const marker = "{{prefs}}";
    const markerIdx = prefsTemplate.indexOf(marker);
    prefsBtn.textContent = t(def.prefsLinkKey);
    if (markerIdx >= 0) {
      const before = prefsTemplate.slice(0, markerIdx);
      const after = prefsTemplate.slice(markerIdx + marker.length);
      if (before) hintEl.appendChild(document.createTextNode(before));
      hintEl.appendChild(prefsBtn);
      if (after) hintEl.appendChild(document.createTextNode(after));
    } else {
      hintEl.appendChild(document.createTextNode(`${prefsTemplate} `));
      hintEl.appendChild(prefsBtn);
    }

    dismissBtn.textContent = t(def.dismissKey);
    if (def.disableKey) {
      disableBtn.hidden = false;
      disableBtn.textContent = t(def.disableKey);
    } else {
      disableBtn.hidden = true;
      disableBtn.textContent = "";
    }
  }

  function destroy(): void {
    root.removeEventListener("keydown", onKeyDown);
    root.remove();
  }

  return {
    element: root,
    show,
    hide,
    getNoticeId: () => currentId,
    destroy,
  };
}

export function mountFeatureNoticeBanner(
  id: FeatureNoticeId,
  editorContainer: HTMLElement,
  callbacks: Pick<
    CreateFeatureNoticeBannerOptions,
    "onDisableFeature" | "onOpenPreferences" | "onDismiss"
  >,
): FeatureNoticeBanner {
  const banner = createFeatureNoticeBanner({
    parent: editorContainer.parentElement ?? document.body,
    before: editorContainer.parentElement ? editorContainer : null,
    ...callbacks,
  });
  banner.show(id);
  return banner;
}
