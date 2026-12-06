import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  emitMockMenuAction,
  getMockLastOpenedTemplatesDir,
  getMockTemplatesDirOpenCount,
  MOCK_DEFAULT_TEMPLATES_DIR,
  readMockFile,
  resetMockState,
  seedMockDir,
  seedMockFile,
  setMockDialogHandlers,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import { createTemplatePicker, filterTemplates } from "./template-picker";

function createTestDom(): void {
  document.body.innerHTML = `
    <div id="app">
      <div id="recovery-banner" hidden>
        <span id="recovery-message"></span>
        <button id="recovery-restore" type="button"></button>
        <button id="recovery-discard" type="button"></button>
      </div>
      <div id="workspace">
        <aside id="sidebar" data-visible="false"></aside>
        <div id="editor-pane">
          <div id="tab-bar"></div>
          <div id="external-banner" hidden></div>
          <div id="editor-container"></div>
        </div>
      </div>
      <div id="status-bar">
        <span id="status-message"></span>
        <span id="word-count"></span>
      </div>
    </div>
  `;
}

async function waitFor<T>(
  check: () => T | null | undefined,
  timeoutMs = 2000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = check();
    if (result !== null && result !== undefined && result !== false) {
      return result;
    }
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("filterTemplates", () => {
  const list = [
    {
      id: "blog-post.md",
      name: "blog-post",
      relDir: "",
      path: "/tmp/kalamos-test/templates/blog-post.md",
    },
    {
      id: "notes/meeting.md",
      name: "meeting",
      relDir: "notes",
      path: "/tmp/kalamos-test/templates/notes/meeting.md",
    },
    {
      id: "部落格文章.md",
      name: "部落格文章",
      relDir: "",
      path: "/tmp/kalamos-test/templates/部落格文章.md",
    },
  ];

  it("returns all templates when query is empty and fuzzy-filters otherwise", () => {
    expect(filterTemplates(list, "").map((m) => m.template.id)).toEqual([
      "blog-post.md",
      "notes/meeting.md",
      "部落格文章.md",
    ]);
    const bp = filterTemplates(list, "bp");
    expect(bp.map((m) => m.template.id)).toEqual(["blog-post.md"]);
    expect(bp[0].nameMatches.length).toBe(2);

    const zh = filterTemplates(list, "部落格");
    expect(zh.map((m) => m.template.id)).toEqual(["部落格文章.md"]);
  });
});

describe("createTemplatePicker UI", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    initUiLocale(DEFAULT_UI_LOCALE);
  });

  it("renders templates, supports search, keyboard navigation, IME guard, and conflict retry", async () => {
    const onCreate = vi.fn().mockResolvedValueOnce({
      status: "conflict" as const,
      existingFilename: "2026-12-06-hello-world.md",
      suggestedFilename: "2026-12-06-hello-world-2.md",
      targetDir: "/tmp/kalamos-test/blog",
    });
    const onAfterCreate = vi.fn();

    const picker = createTemplatePicker({
      parent: document.body,
      now: () => new Date(2026, 11, 6, 12, 0, 0),
      getCurrentFolder: () => "/tmp/kalamos-test/blog",
      listTemplates: async () => ({
        dir: "/tmp/kalamos-test/templates",
        isCustom: false,
        templates: [
          {
            id: "blog-post.md",
            name: "blog-post",
            relDir: "",
            path: "/tmp/kalamos-test/templates/blog-post.md",
          },
          {
            id: "meeting.md",
            name: "meeting",
            relDir: "",
            path: "/tmp/kalamos-test/templates/meeting.md",
          },
        ],
      }),
      readTemplate: async (id) =>
        id === "blog-post.md"
          ? '---\ntitle: "{{title}}"\nkalamos-filename: "{{date}}-{{slug}}.md"\n---\n\n# {{title}}\n'
          : "---\ntitle: {{title}}\n---\n\nNotes\n",
      onCreate,
      onAfterCreate,
      onOpenTemplatesDir: async () => "/tmp/kalamos-test/templates",
    });

    try {
      await picker.open();
      await waitFor(() =>
        document.querySelector('[data-testid="template-item-name"]'),
      );

      const titleInput = document.querySelector<HTMLInputElement>(
        '[data-testid="template-title-input"]',
      )!;
      const previewVal = document.querySelector<HTMLElement>(
        '[data-testid="template-preview-value"]',
      )!;

      // Typing title updates live filename preview
      titleInput.value = "Hello World";
      titleInput.dispatchEvent(new Event("input"));
      await waitFor(
        () => previewVal.textContent === "2026-12-06-hello-world.md",
      );
      expect(previewVal.textContent).toBe("2026-12-06-hello-world.md");

      // IME composing Enter does not submit
      titleInput.dispatchEvent(new Event("compositionstart"));
      titleInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      expect(onCreate).not.toHaveBeenCalled();
      titleInput.dispatchEvent(new Event("compositionend"));

      // ArrowDown selects second template (no kalamos-filename -> untitled preview)
      titleInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      const items = document.querySelectorAll('[data-testid="template-item"]');
      await waitFor(() => items[1].getAttribute("aria-selected") === "true");
      expect(items[1].getAttribute("aria-selected")).toBe("true");

      // ArrowUp returns to first template, Enter triggers conflict
      titleInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
      );
      await waitFor(() => items[0].getAttribute("aria-selected") === "true");
      titleInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      const conflictBox = document.querySelector<HTMLElement>(
        '[data-testid="template-conflict"]',
      )!;
      await waitFor(() => !conflictBox.hidden);

      expect(picker.isOpen()).toBe(true);
      expect(conflictBox.hidden).toBe(false);
      const conflictInput = document.querySelector<HTMLInputElement>(
        '[data-testid="template-conflict-input"]',
      )!;
      expect(conflictInput.value).toBe("2026-12-06-hello-world-2.md");

      // Confirming conflict suggestion closes picker and invokes onAfterCreate
      onCreate.mockResolvedValueOnce({ status: "created" as const });
      document
        .querySelector<HTMLButtonElement>(
          '[data-testid="template-conflict-confirm"]',
        )!
        .click();
      await waitFor(() => !picker.isOpen());

      expect(onCreate).toHaveBeenCalledTimes(2);
      expect(onCreate.mock.calls[1][0].overrideFilename).toBe(
        "2026-12-06-hello-world-2.md",
      );
      expect(onCreate.mock.calls[1][0].targetDir).toBe(
        "/tmp/kalamos-test/blog",
      );
      expect(picker.isOpen()).toBe(false);
      expect(onAfterCreate).toHaveBeenCalledTimes(1);
    } finally {
      picker.destroy();
    }
  });
});

describe("templates app integration", () => {
  let app: KalamosApp;

  beforeEach(async () => {
    resetMockState();
    initUiLocale("zh-TW");
    createTestDom();
    app = createKalamosApp(document);
    await app.init();
  });

  afterEach(() => {
    app.destroy();
    document.body.innerHTML = "";
    initUiLocale(DEFAULT_UI_LOCALE);
  });

  it("auto-creates default sample template, writes new file in open folder, and never overwrites conflicts", async () => {
    seedMockDir("/tmp/kalamos-test/blog");
    await app.openFolder("/tmp/kalamos-test/blog");

    await emitMockMenuAction("file.newFromTemplate");
    const itemName = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-testid="template-item-name"]'),
    );

    // First use created the default zh-TW sample template
    expect(itemName.textContent).toBe("部落格文章");

    const titleInput = document.querySelector<HTMLInputElement>(
      '[data-testid="template-title-input"]',
    )!;
    titleInput.value = "Hello World";
    titleInput.dispatchEvent(new Event("input"));

    const previewName = await waitFor(() => {
      const text = document.querySelector<HTMLElement>(
        '[data-testid="template-preview-value"]',
      )?.textContent;
      return text && /^\d{4}-\d{2}-\d{2}-hello-world\.md$/.test(text)
        ? text
        : null;
    });
    expect(previewName).toMatch(/^\d{4}-\d{2}-\d{2}-hello-world\.md$/);

    // Pre-seed an existing file at that exact path to test conflict protection
    const targetPath = `/tmp/kalamos-test/blog/${previewName}`;
    seedMockFile(targetPath, "EXISTING ORIGINAL CONTENT");

    document
      .querySelector<HTMLButtonElement>('[data-testid="template-create"]')!
      .click();
    const conflictBox = document.querySelector<HTMLElement>(
      '[data-testid="template-conflict"]',
    )!;
    await waitFor(() => !conflictBox.hidden);

    // Original file MUST NOT be overwritten
    expect(readMockFile(targetPath)).toBe("EXISTING ORIGINAL CONTENT");
    expect(conflictBox.hidden).toBe(false);

    const suggestedName = document.querySelector<HTMLInputElement>(
      '[data-testid="template-conflict-input"]',
    )!.value;
    expect(suggestedName).toBe(previewName.replace(/\.md$/, "-2.md"));

    // Confirming creates the -2 file and opens it with cursor after front matter
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="template-conflict-confirm"]',
      )!
      .click();
    const createdPath = `/tmp/kalamos-test/blog/${suggestedName}`;
    await waitFor(() => app.getCurrentPath() === createdPath);

    expect(readMockFile(targetPath)).toBe("EXISTING ORIGINAL CONTENT");
    const createdContent = readMockFile(createdPath)!;
    expect(createdContent).toContain('title: "Hello World"');
    expect(createdContent).not.toContain("kalamos-filename");
    expect(app.getCurrentPath()).toBe(createdPath);

    const head = app.editor.view.state.selection.main.head;
    expect(app.editor.getContent().slice(head)).toBe("# Hello World\n\n");
  });

  it("opens untitled tab when template has no kalamos-filename, and uses Save As when no folder is open", async () => {
    seedMockDir("/tmp/kalamos-test/my-templates");
    seedMockFile(
      "/tmp/kalamos-test/my-templates/scratch.md",
      "---\ntitle: {{title}}\n---\n\nBody for {{title}}\n",
    );
    seedMockFile(
      "/tmp/kalamos-test/my-templates/dated.md",
      '---\ntitle: "{{title}}"\nkalamos-filename: "{{date}}-{{slug}}.md"\n---\n\n# {{title}}\n',
    );
    await app.setTemplatesDir("/tmp/kalamos-test/my-templates");

    // 1. Template without kalamos-filename -> untitled tab, nothing written to disk
    await app.openNewFromTemplate();
    await waitFor(
      () =>
        document.querySelectorAll('[data-testid="template-item"]').length === 2,
    );

    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="template-item"]',
      ),
    );
    const scratchItem = items.find(
      (el) => el.dataset.templateId === "scratch.md",
    )!;
    scratchItem.click();
    const titleInput = document.querySelector<HTMLInputElement>(
      '[data-testid="template-title-input"]',
    )!;
    titleInput.value = "Quick Idea";
    titleInput.dispatchEvent(new Event("input"));
    document
      .querySelector<HTMLButtonElement>('[data-testid="template-create"]')!
      .click();
    await waitFor(() => app.editor.getContent().includes("title: Quick Idea"));

    expect(app.getCurrentPath()).toBeNull();
    expect(app.editor.getContent()).toContain("title: Quick Idea");
    const cursorPos = app.editor.view.state.selection.main.head;
    expect(app.editor.getContent().slice(cursorPos)).toBe(
      "Body for Quick Idea\n",
    );

    // 2. Template with kalamos-filename and NO folder open -> Save As pre-filled
    let receivedDefaultPath: string | null | undefined;
    setMockDialogHandlers({
      save: (defaultPath) => {
        receivedDefaultPath = defaultPath;
        return `/tmp/kalamos-test/saved/${defaultPath}`;
      },
    });

    await app.openNewFromTemplate();
    await waitFor(
      () =>
        document.querySelectorAll('[data-testid="template-item"]').length === 2,
    );
    const datedItem = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="template-item"]',
      ),
    ).find((el) => el.dataset.templateId === "dated.md")!;
    datedItem.click();
    const titleInput2 = document.querySelector<HTMLInputElement>(
      '[data-testid="template-title-input"]',
    )!;
    titleInput2.value = "Saved Post";
    titleInput2.dispatchEvent(new Event("input"));
    document
      .querySelector<HTMLButtonElement>('[data-testid="template-create"]')!
      .click();
    await waitFor(() => receivedDefaultPath != null);

    expect(receivedDefaultPath).toMatch(/^\d{4}-\d{2}-\d{2}-saved-post\.md$/);
    const savedPath = `/tmp/kalamos-test/saved/${receivedDefaultPath}`;
    await waitFor(() => app.getCurrentPath() === savedPath);
    expect(app.getCurrentPath()).toBe(savedPath);
    expect(readMockFile(savedPath)).toContain('title: "Saved Post"');
    expect(readMockFile(savedPath)).not.toContain("kalamos-filename");
  });

  it("supports changing and opening templates folder from Preferences", async () => {
    seedMockDir("/tmp/kalamos-test/blog/_templates");
    setMockDialogHandlers({
      openFolder: () => "/tmp/kalamos-test/blog/_templates",
    });

    await app.preferences.open("general");
    const pathEl = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-testid="pref-templates-dir"]'),
    );
    expect(pathEl.dataset.empty).toBe("true");

    // Open default templates folder
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="pref-open-templates-dir"]',
      )!
      .click();
    await waitFor(() => getMockTemplatesDirOpenCount() === 1);
    expect(getMockLastOpenedTemplatesDir()).toBe(MOCK_DEFAULT_TEMPLATES_DIR);

    // Pick custom templates folder
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="pref-templates-dir-pick"]',
      )!
      .click();
    await waitFor(
      () => pathEl.textContent === "/tmp/kalamos-test/blog/_templates",
    );
    expect(app.getTemplatesDir()).toBe("/tmp/kalamos-test/blog/_templates");

    // Open custom templates folder
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="pref-open-templates-dir"]',
      )!
      .click();
    await waitFor(() => getMockTemplatesDirOpenCount() === 2);
    expect(getMockLastOpenedTemplatesDir()).toBe(
      "/tmp/kalamos-test/blog/_templates",
    );

    // Reset back to default
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="pref-templates-dir-reset"]',
      )!
      .click();
    await waitFor(() => pathEl.dataset.empty === "true");
    expect(app.getTemplatesDir()).toBeNull();
  });
});
