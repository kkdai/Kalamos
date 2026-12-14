import { undo } from "@codemirror/commands";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readMockFile,
  resetMockState,
  seedMockDir,
  seedMockFile,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";

function setupDom(): void {
  document.body.innerHTML = `
    <div id="app">
      <aside id="sidebar" data-testid="sidebar" data-visible="false"></aside>
      <main id="editor-container" aria-label="Markdown Editor"></main>
      <div id="status" data-testid="status" role="status" aria-live="polite"></div>
    </div>
  `;
}

describe("#216 renaming a note updates links in other notes after a preview", () => {
  let app: KalamosApp | null = null;
  beforeEach(() => {
    resetMockState();
    setupDom();
  });
  afterEach(() => {
    app?.destroy();
    app = null;
  });

  it("rewrites [x](a.md), [x](./a.md#h) and ../dir/a.md after the user confirms", async () => {
    seedMockDir("/notes/sub");
    seedMockFile("/notes/a.md", "# A\n\n## h\n");
    seedMockFile("/notes/other.md", "[x](a.md) [y](./a.md#h) ![i](pic.png)\n");
    seedMockFile("/notes/sub/deep.md", "[z](../a.md)\n");
    app = createKalamosApp(document);
    await app.init();
    await app.openFolder("/notes");

    const done = app.sidebar.renameItem("/notes/a.md", "b.md");
    await expect
      .poll(() => document.querySelector('[data-testid="rename-links-dialog"]'))
      .not.toBeNull();
    document
      .querySelector<HTMLButtonElement>('[data-testid="rename-links-confirm"]')
      ?.click();
    await done;
    await expect
      .poll(() => readMockFile("/notes/other.md"))
      .toBe("[x](b.md) [y](./b.md#h) ![i](pic.png)\n");
    expect(readMockFile("/notes/sub/deep.md")).toBe("[z](../b.md)\n");
  });

  async function openApp(): Promise<KalamosApp> {
    app = createKalamosApp(document);
    await app.init();
    await app.openFolder("/notes");
    return app;
  }

  function dialogButton(id: string): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  }

  async function waitForDialog(): Promise<void> {
    await expect
      .poll(() => document.querySelector('[data-testid="rename-links-dialog"]'))
      .not.toBeNull();
  }

  it("shows old -> new for every link and offers rename only", async () => {
    seedMockFile("/notes/a.md", "# A\n");
    seedMockFile("/notes/other.md", "[x](a.md#h)\n");
    const a = await openApp();
    const done = a.sidebar.renameItem("/notes/a.md", "b.md");
    await waitForDialog();
    const rows = [
      ...document.querySelectorAll('[data-testid="rename-links-link"]'),
    ].map((r) => r.textContent);
    expect(rows).toEqual(["L1a.md#h→b.md#h"]);
    dialogButton("rename-links-skip")?.click();
    expect(await done).toBe(true);
    await expect
      .poll(() => document.querySelector('[data-testid="rename-links-dialog"]'))
      .toBeNull();
    expect(readMockFile("/notes/other.md")).toBe("[x](a.md#h)\n");
    expect(readMockFile("/notes/b.md")).toBe("# A\n");
  });

  it("shows no dialog when no link is affected", async () => {
    seedMockFile("/notes/a.md", "# A\n");
    seedMockFile("/notes/other.md", "[x](c.md) `[y](a.md)`\n");
    const a = await openApp();
    expect(await a.sidebar.renameItem("/notes/a.md", "b.md")).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(
      document.querySelector('[data-testid="rename-links-dialog"]'),
    ).toBeNull();
  });

  it("updates images under a renamed folder", async () => {
    seedMockFile("/notes/img/p.png", "png");
    seedMockFile("/notes/other.md", "![p](img/p.png)\n");
    const a = await openApp();
    const done = a.sidebar.renameItem("/notes/img", "pics");
    await waitForDialog();
    dialogButton("rename-links-confirm")?.click();
    await done;
    await expect
      .poll(() => readMockFile("/notes/other.md"))
      .toBe("![p](pics/p.png)\n");
  });

  it("skips and reports a file that changed on disk after it was read", async () => {
    seedMockFile("/notes/a.md", "# A\n");
    seedMockFile("/notes/other.md", "[x](a.md)\n");
    seedMockFile("/notes/fine.md", "[x](a.md)\n");
    const a = await openApp();
    const done = a.sidebar.renameItem("/notes/a.md", "b.md");
    await waitForDialog();
    seedMockFile("/notes/other.md", "[x](a.md)\nexternal edit\n");
    dialogButton("rename-links-confirm")?.click();
    await done;
    await expect.poll(() => readMockFile("/notes/fine.md")).toBe("[x](b.md)\n");
    expect(readMockFile("/notes/other.md")).toBe("[x](a.md)\nexternal edit\n");
    await expect
      .poll(() =>
        document.querySelector(
          '[data-testid="rename-links-result"][data-status="skipped"]',
        ),
      )
      .not.toBeNull();
    expect(readMockFile("/notes/b.md")).toBe("# A\n");
  });

  it("edits an open tab as one undoable edit instead of writing the file", async () => {
    seedMockFile("/notes/a.md", "# A\n");
    seedMockFile("/notes/other.md", "[x](a.md)\n");
    const a = await openApp();
    await a.openPath("/notes/other.md", "current");
    const done = a.sidebar.renameItem("/notes/a.md", "b.md");
    await waitForDialog();
    dialogButton("rename-links-confirm")?.click();
    await done;
    await expect.poll(() => a.editor.getContent()).toBe("[x](b.md)\n");
    expect(readMockFile("/notes/other.md")).toBe("[x](a.md)\n");
    expect(a.editor.isDirty()).toBe(true);
    undo(a.editor.view);
    expect(a.editor.getContent()).toBe("[x](a.md)\n");
  });
});
