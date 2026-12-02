import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  deleteMockFile,
  emitMockMenuAction,
  getMockMenuState,
  getSettings,
  resetMockState,
  seedMockFile,
  seedMockSettings,
  setMockFileUnreadable,
  setSettings,
  triggerMockOpenFiles,
  writeRecovery,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";

function setupDom(): void {
  document.body.innerHTML = `
    <div id="app">
      <div id="recovery-banner" role="alert" data-visible="false">
        <span id="recovery-message"></span>
        <button type="button" id="recovery-restore-btn"></button>
        <button type="button" id="recovery-discard-btn"></button>
      </div>
      <aside id="sidebar" data-visible="false"></aside>
      <main id="editor-container"></main>
      <div id="status" data-testid="status" role="status"></div>
    </div>
  `;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe("#169 startup tab restoration & #170 reopen closed tab", () => {
  let app: KalamosApp | null = null;

  beforeEach(() => {
    resetMockState();
    initUiLocale(DEFAULT_UI_LOCALE);
    setupDom();
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    initUiLocale(DEFAULT_UI_LOCALE);
  });

  it("#169 restores 3 named tabs in order with active tab, cursor, scrollTop, and lazy loading", async () => {
    const a = "/tmp/kalamos-test/restore/a.md";
    const b = "/tmp/kalamos-test/restore/b.md";
    const c = "/tmp/kalamos-test/restore/c.md";
    seedMockFile(a, "# File A\n\nAlpha content here.");
    seedMockFile(b, "# File B\n\nBravo second line content.");
    seedMockFile(c, "# File C\n\nCharlie third file.");

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(a);
    await app.openDocument(b);
    await app.openDocument(c);
    // Activate 2nd tab (b.md), move cursor & scrollTop, then quit.
    const secondId = app.getTabs()[1].id;
    app.activateTab(secondId);
    app.editor.setCursor(14);
    app.editor.view.scrollDOM.scrollTop = 180;
    await app.quit();
    app.destroy();
    app = null;

    const saved = await getSettings();
    expect(saved.openTabs?.map((t) => t.path)).toEqual([a, b, c]);
    expect(saved.activeTab).toBe(b);
    expect(saved.openTabs?.[1].cursor).toBe(14);
    expect(saved.openTabs?.[1].scrollTop).toBe(180);

    // Relaunch fresh app: 3 tabs return in order, 2nd is active & loaded, 1st & 3rd stay lazy.
    setupDom();
    app = createKalamosApp(document);
    await app.init();

    const restoredTabs = app.getTabs();
    expect(restoredTabs.map((t) => t.path)).toEqual([a, b, c]);
    expect(restoredTabs[1].active).toBe(true);
    expect(restoredTabs[1].loaded).toBe(true);
    expect(restoredTabs[0].loaded).toBe(false);
    expect(restoredTabs[2].loaded).toBe(false);
    expect(app.editor.getContent()).toBe(
      "# File B\n\nBravo second line content.",
    );
    expect(app.editor.view.state.selection.main.head).toBe(14);
    expect(app.editor.view.scrollDOM.scrollTop).toBe(180);

    // Switching to deferred tab 0 hydrates it on demand.
    app.activateTab(restoredTabs[0].id);
    await settle();
    expect(app.getTabs()[0].active).toBe(true);
    expect(app.getTabs()[0].loaded).toBe(true);
    expect(app.editor.getContent()).toBe("# File A\n\nAlpha content here.");
  });

  it("#169 skips deleted or unreadable files with a localized status message and no dialog", async () => {
    const a = "/tmp/kalamos-test/missing/a.md";
    const b = "/tmp/kalamos-test/missing/b.md";
    const c = "/tmp/kalamos-test/missing/c.md";
    seedMockFile(a, "# A");
    seedMockFile(b, "# B");
    seedMockFile(c, "# C");
    seedMockSettings({
      ...(await getSettings()),
      startupBehavior: "restoreFolder",
      openTabs: [
        { path: a, cursor: 0, scrollTop: 0 },
        { path: b, cursor: 2, scrollTop: 0 },
        { path: c, cursor: 0, scrollTop: 0 },
      ],
      activeTab: b,
    });
    deleteMockFile(b);

    app = createKalamosApp(document);
    await app.init();

    expect(app.getTabs().map((t) => t.path)).toEqual([a, c]);
    expect(app.getTabs()[0].active).toBe(true);
    expect(app.getStatusText()).toBe("有 1 個分頁無法還原");

    // Also verify unreadable (permission denied) files & English i18n.
    app.destroy();
    app = null;
    initUiLocale("en");
    setupDom();
    setMockFileUnreadable(c, true);
    seedMockSettings({
      ...(await getSettings()),
      startupBehavior: "restoreFolder",
      openTabs: [
        { path: a, cursor: 0, scrollTop: 0 },
        { path: b, cursor: 0, scrollTop: 0 },
        { path: c, cursor: 0, scrollTop: 0 },
      ],
      activeTab: a,
    });

    app = createKalamosApp(document);
    await app.init();
    expect(app.getTabs().map((t) => t.path)).toEqual([a]);
    expect(app.getStatusText()).toBe("Could not restore 2 tabs");
  });

  it("#169 does not restore tabs when startupBehavior is blank", async () => {
    const a = "/tmp/kalamos-test/blank/a.md";
    seedMockFile(a, "# A");
    seedMockSettings({
      ...(await getSettings()),
      startupBehavior: "blank",
      openTabs: [{ path: a, cursor: 0, scrollTop: 0 }],
      activeTab: a,
    });

    app = createKalamosApp(document);
    await app.init();

    expect(app.getTabs()).toHaveLength(1);
    expect(app.getTabs()[0].path).toBeNull();
  });

  it("#169 excludes untitled tabs and does not conflict with crash recovery or OS open-with files", async () => {
    const a = "/tmp/kalamos-test/os/a.md";
    const b = "/tmp/kalamos-test/os/b.md";
    const c = "/tmp/kalamos-test/os/c.md";
    seedMockFile(a, "# A");
    seedMockFile(b, "# B");
    seedMockFile(c, "# C");

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(a);
    app.newTab(); // untitled tab
    await app.openDocument(b);
    await app.quit();
    app.destroy();
    app = null;

    // Only named tabs are persisted.
    const saved = await getSettings();
    expect(saved.openTabs?.map((t) => t.path)).toEqual([a, b]);

    // Simulate a fresh process launch with saved settings, a crash recovery entry,
    // and OS open-with files (one already restored, one new).
    resetMockState();
    seedMockFile(a, "# A");
    seedMockFile(b, "# B");
    seedMockFile(c, "# C");
    seedMockSettings(saved);
    await writeRecovery("crash-untitled", "# Unsaved draft", null);
    await triggerMockOpenFiles({ paths: [a, c] });

    setupDom();
    app = createKalamosApp(document);
    await app.init();

    // Restored [a, b] first, switched to a (no duplicate), then opened c.
    expect(app.getTabs().map((t) => t.path)).toEqual([a, b, c]);
    expect(app.getCurrentPath()).toBe(c);
    // Recovery banner is still offered independently and restores into its own tab.
    expect(app.getPendingRecovery()?.docId).toBe("crash-untitled");
    await app.restoreRecovery();
    expect(app.getTabs().map((t) => t.path)).toEqual([a, b, c, null]);
    expect(app.editor.getContent()).toBe("# Unsaved draft");
  });

  it("#170 reopens closed named tabs in LIFO order with original position, cursor, and menu enabled state", async () => {
    const a = "/tmp/kalamos-test/reopen/a.md";
    const b = "/tmp/kalamos-test/reopen/b.md";
    const c = "/tmp/kalamos-test/reopen/c.md";
    seedMockFile(a, "# Alpha\n\nFirst document text");
    seedMockFile(b, "# Bravo\n\nSecond document text");
    seedMockFile(c, "# Charlie\n\nThird document text");

    app = createKalamosApp(document);
    await app.init();
    await settle();

    // Initially disabled, shortcut has no effect.
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(false);
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "T",
        code: "KeyT",
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    expect(app.getTabs()).toHaveLength(1);
    expect(app.getTabs()[0].path).toBeNull();
    expect(app.getStatusText()).toBe("");

    // Closing an untitled tab does not record it.
    app.newTab();
    await app.closeTab();
    await settle();
    expect(app.getClosedTabs()).toEqual([]);
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(false);

    // Open A, B, C; set cursors on A and B; close A then B.
    await app.openDocument(a);
    app.editor.setCursor(11);
    await app.openDocument(b);
    app.editor.setCursor(15);
    await app.openDocument(c);

    await app.closeTab(app.getTabs()[0].id); // close A (index 0)
    await app.closeTab(app.getTabs()[0].id); // close B (index 0)
    await settle();
    expect(app.getTabs().map((t) => t.path)).toEqual([c]);
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(true);

    // 1st ⇧⌘T reopens B at index 0 with cursor 15.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "T",
        code: "KeyT",
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    expect(app.getTabs().map((t) => t.path)).toEqual([b, c]);
    expect(app.getCurrentPath()).toBe(b);
    expect(app.editor.view.state.selection.main.head).toBe(15);

    // 2nd ⇧⌘T reopens A at index 0 with cursor 11.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "T",
        code: "KeyT",
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    expect(app.getTabs().map((t) => t.path)).toEqual([a, b, c]);
    expect(app.getCurrentPath()).toBe(a);
    expect(app.editor.view.state.selection.main.head).toBe(11);
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(false);
  });

  it("#170 menu action file.reopenClosedTab reopens a closed tab and updates enabled state", async () => {
    const a = "/tmp/kalamos-test/reopen-menu/a.md";
    const b = "/tmp/kalamos-test/reopen-menu/b.md";
    seedMockFile(a, "# A");
    seedMockFile(b, "# B");

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(a);
    await app.openDocument(b);
    await app.closeTab(app.getTabs()[1].id);
    await settle();
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(true);

    await emitMockMenuAction("file.reopenClosedTab");
    await settle();
    expect(app.getTabs().map((t) => t.path)).toEqual([a, b]);
    expect(app.getCurrentPath()).toBe(b);
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(false);
  });

  it("#170 switches to an already-open tab without duplicating and skips missing files with status notice", async () => {
    const a = "/tmp/kalamos-test/edge/a.md";
    const b = "/tmp/kalamos-test/edge/b.md";
    const c = "/tmp/kalamos-test/edge/c.md";
    seedMockFile(a, "# A");
    seedMockFile(b, "# B");
    seedMockFile(c, "# C");

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(a);
    await app.openDocument(b);
    await app.openDocument(c);

    // Close A, then B; reopen B manually via openDocument, then activate C.
    await app.closeTab(app.getTabs()[0].id); // A
    await app.closeTab(app.getTabs()[0].id); // B
    await app.openDocument(b); // manually reopened
    app.activateTab(app.getTabs()[0].id); // C
    expect(app.getCurrentPath()).toBe(c);

    // Reopen closed tab pops B -> already open -> switches to B, no duplicate.
    await app.reopenClosedTab();
    expect(app.getTabs().map((t) => t.path)).toEqual([c, b]);
    expect(app.getCurrentPath()).toBe(b);

    // Now close C, then delete C; close B -> stack has [A, C(deleted), B].
    // Actually push A (still on stack) then C(deleted): delete C first.
    await app.closeTab(app.getTabs()[0].id); // C
    deleteMockFile(c);

    // Reopen pops C (missing) -> shows status, skips C, reopens A!
    const reopened = await app.reopenClosedTab();
    expect(reopened).toBe(true);
    expect(app.getCurrentPath()).toBe(a);
    expect(app.getStatusText()).toContain("c.md");
    await settle();
    expect(getMockMenuState()?.enabled?.["file.reopenClosedTab"]).toBe(false);
  });

  it("#169 measures startup time with 10 restored tabs (only 1 hydrated) vs empty startup", async () => {
    const savedTabs = [];
    for (let i = 0; i < 10; i++) {
      const p = `/tmp/kalamos-test/perf/doc-${i}.md`;
      seedMockFile(
        p,
        `# Document ${i}\n\n${"Paragraph content for startup benchmark. ".repeat(30)}\n`,
      );
      savedTabs.push({ path: p, cursor: 5, scrollTop: 0 });
    }

    // Baseline: 0 tabs
    await setSettings({
      ...(await getSettings()),
      openTabs: [],
      activeTab: null,
    });
    const t0 = performance.now();
    app = createKalamosApp(document);
    await app.init();
    const emptyMs = performance.now() - t0;
    app.destroy();
    app = null;

    // 10 saved tabs (active = doc-4)
    setupDom();
    await setSettings({
      ...(await getSettings()),
      openTabs: savedTabs,
      activeTab: savedTabs[4].path,
    });
    const t1 = performance.now();
    app = createKalamosApp(document);
    await app.init();
    const tenTabsMs = performance.now() - t1;

    const tabs = app.getTabs();
    expect(tabs).toHaveLength(10);
    expect(tabs.filter((t) => t.loaded)).toHaveLength(1);
    expect(tabs[4].active).toBe(true);
    expect(tabs[4].loaded).toBe(true);
    expect(Number.isFinite(emptyMs) && Number.isFinite(tenTabsMs)).toBe(true);
  });
});
