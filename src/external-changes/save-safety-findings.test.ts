/**
 * Real-code reproduction for the finding `finding-recovered-tab-unchecked-save` of
 * formal/save-safety (see .claude/skills/save-safety-formal/SKILL.md).
 * It pins the CURRENT behavior of a known gap: when the gap is fixed this test must be
 * rewritten to assert the fix (a conflict banner and an untouched file).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  readMockFile,
  resetMockState,
  seedMockFile,
  writeRecovery,
} from "../ipc";
import {
  createKalamosApp,
  type KalamosApp,
  NAMED_AUTOSAVE_DELAY_MS,
} from "../main";

function setupDom(): void {
  document.body.innerHTML = `
    <div id="app">
      <div id="recovery-banner" role="alert" data-visible="false">
        <span id="recovery-message"></span>
        <div id="recovery-actions">
          <button type="button" id="recovery-restore-btn"></button>
          <button type="button" id="recovery-discard-btn"></button>
        </div>
      </div>
      <aside id="sidebar" data-visible="false"></aside>
      <main id="editor-container"></main>
      <footer id="statusbar">
        <div id="status" data-testid="status" role="status" aria-live="polite"></div>
      </footer>
    </div>
  `;
}

describe("save-safety known gap: restored recovery copy has no disk baseline", () => {
  let app: KalamosApp;

  beforeEach(async () => {
    vi.useFakeTimers();
    resetMockState();
    initUiLocale(DEFAULT_UI_LOCALE);
    setupDom();
  });

  afterEach(() => {
    app.destroy();
    vi.useRealTimers();
  });

  it("autosave of a restored named recovery overwrites a file another program changed, with no conflict", async () => {
    const file = "/tmp/kalamos-test/recovered.md";
    seedMockFile(file, "# Edited by another program after the crash\n");
    await writeRecovery("doc-recovered", "# My unsaved draft\n", file);
    app = createKalamosApp(document);
    await app.init();

    await app.restoreRecovery();
    await vi.advanceTimersByTimeAsync(NAMED_AUTOSAVE_DELAY_MS);

    expect(readMockFile(file)).toBe("# My unsaved draft\n");
    expect(
      document.querySelector<HTMLElement>(
        '[data-testid="external-change-banner"]',
      )?.dataset.visible,
    ).toBe("false");
  });
});
