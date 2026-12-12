/**
 * #200: real-code check for the formal/save-safety case `recovered-tab-checked-save`
 * (see .claude/skills/save-safety-formal/SKILL.md). A restored recovery copy must carry the
 * disk baseline it was written against, so autosave never overwrites an external edit silently.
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
import { sha256Hex } from "./content-hash";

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

const banner = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-testid="external-change-banner"]');

describe("restored recovery copy is checked against the disk file (#200)", () => {
  let app: KalamosApp;
  const file = "/tmp/kalamos-test/recovered.md";
  const crashTime = "# Disk content at crash time\n";
  const draft = "# My unsaved draft\n";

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

  async function restore(): Promise<void> {
    app = createKalamosApp(document);
    await app.init();
    await app.restoreRecovery();
    await vi.advanceTimersByTimeAsync(NAMED_AUTOSAVE_DELAY_MS);
  }

  it("shows the conflict banner and leaves a file another program changed after the crash untouched", async () => {
    seedMockFile(file, "# Edited by another program after the crash\n");
    await writeRecovery("doc-recovered", draft, file, sha256Hex(crashTime));

    await restore();

    expect(readMockFile(file)).toBe(
      "# Edited by another program after the crash\n",
    );
    expect(banner()?.dataset.visible).toBe("true");
  });

  it("autosaves normally, with no banner, when the file is unchanged since the crash", async () => {
    seedMockFile(file, crashTime);
    await writeRecovery("doc-recovered", draft, file, sha256Hex(crashTime));

    await restore();

    expect(readMockFile(file)).toBe(draft);
    expect(banner()?.dataset.visible).toBe("false");
  });

  it("treats a recovery entry without a baseline hash as unverified: differing disk content is never overwritten", async () => {
    seedMockFile(file, "# Edited by another program after the crash\n");
    await writeRecovery("doc-recovered", draft, file);

    await restore();

    expect(readMockFile(file)).toBe(
      "# Edited by another program after the crash\n",
    );
    expect(banner()?.dataset.visible).toBe("true");
  });

  it("does not report a conflict when the disk already holds the recovered text", async () => {
    seedMockFile(file, draft);
    await writeRecovery("doc-recovered", draft, file);

    await restore();

    expect(readMockFile(file)).toBe(draft);
    expect(banner()?.dataset.visible).toBe("false");
  });
});
