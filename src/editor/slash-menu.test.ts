import {
  CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_UI_LOCALE, hasMessageKey, initUiLocale } from "../i18n";
import en from "../i18n/locales/en.json";
import zhTW from "../i18n/locales/zh-TW.json";
import {
  getSettings,
  resetMockState,
  seedMockAssetFile,
  seedMockFile,
  setMockDialogHandlers,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import {
  actionShortcut,
  MENU_SPEC,
  type MenuNode,
  menuActions,
} from "../menu/menu-dispatch";
import { frontMatterExtension } from "./front-matter";
import { createMarkdownSupport } from "./markdown-lang";
import { mathMarkdownExtension } from "./math";
import {
  loadSlashMenuRegistry,
  matchSlashTrigger,
  slashCompletionSource,
  slashMenuEnabledFacet,
} from "./slash-menu";
import {
  isExcludedSlashContext,
  SLASH_MENU_EXCLUDED_MENU_ACTIONS,
  SLASH_MENU_ITEMS,
  searchSlashItems,
} from "./slash-menu-registry";
import { ensureFullSyntaxTree } from "./test-utils";

function stateOf(
  doc: string,
  cursor = doc.length,
  options?: { enabled?: boolean; readOnly?: boolean },
): EditorState {
  return ensureFullSyntaxTree(
    EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: [
        createMarkdownSupport({
          extensions: [mathMarkdownExtension, frontMatterExtension],
        }),
        slashMenuEnabledFacet.of(options?.enabled ?? true),
        ...(options?.readOnly ? [EditorState.readOnly.of(true)] : []),
      ],
    }),
  );
}

async function completeAt(
  doc: string,
  cursor = doc.length,
  options?: {
    enabled?: boolean;
    readOnly?: boolean;
    composing?: boolean;
    compositionStarted?: boolean;
  },
): Promise<CompletionResult | null> {
  const ctx = new CompletionContext(
    stateOf(doc, cursor, options),
    cursor,
    false,
    options?.composing || options?.compositionStarted
      ? ({
          composing: Boolean(options?.composing),
          compositionStarted: Boolean(options?.compositionStarted),
        } as unknown as EditorView)
      : undefined,
  );
  return await slashCompletionSource(ctx);
}

function setupAppDom(): void {
  document.body.innerHTML = `
    <div id="app">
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

beforeAll(async () => {
  await loadSlashMenuRegistry();
});

afterEach(() => {
  initUiLocale(DEFAULT_UI_LOCALE);
});

describe("#226 `/` trigger detection & context exclusions", () => {
  it("triggers at the start of an empty line or after leading whitespace", async () => {
    for (const [doc, expectedFrom, expectedQuery] of [
      ["/", 0, ""],
      [" /", 1, ""],
      ["  /", 2, ""],
      ["   /", 3, ""],
      ["hello\n/", 6, ""],
      ["hello\n  /tbl", 8, "tbl"],
      ["/表格", 0, "表格"],
      ["/code", 0, "code"],
    ] as const) {
      const m = matchSlashTrigger(stateOf(doc), doc.length);
      expect(m, doc).toEqual({
        from: expectedFrom,
        to: doc.length,
        query: expectedQuery,
      });
      const res = await completeAt(doc);
      expect(res, doc).not.toBeNull();
      expect(res!.from).toBe(expectedFrom);
      expect(res!.to).toBe(doc.length);
    }
  });

  it("does not trigger mid-line, in URLs/paths, with trailing text, or after whitespace", async () => {
    const cases: Array<[string, number?]> = [
      ["a/b"],
      ["text /"],
      ["https://example.com"],
      ["https://example.com/"],
      ["/usr/local"],
      ["//"],
      ["/ "],
      ["/table "],
      ["/code\t"],
      ["- /"],
      ["> /"],
      ["/hello", 1], // non-whitespace text after cursor
      ["/tab extra", 4], // non-whitespace text after cursor
    ];
    for (const [doc, cursor] of cases) {
      const pos = cursor ?? doc.length;
      expect(matchSlashTrigger(stateOf(doc, pos), pos), doc).toBeNull();
      expect(await completeAt(doc, pos), doc).toBeNull();
    }
  });

  it("does not trigger inside code blocks, inline code, math blocks, HTML, or front matter", async () => {
    const excluded: Array<[string, number?]> = [
      ["```\n/\n```", 5],
      ["```\n/", 5],
      ["~~~\n/\n~~~", 5],
      ["    /", 5], // 4-space indented code block
      ["\t/", 2], // tab-indented code block (4-space equivalent in CommonMark)
      ["`code\n/`", 7],
      ["$$\n/\n$$", 4],
      ["$$\n/", 4],
      ["---\ntitle: demo\n/\n---", 17],
      ["---\ntitle: demo\n/", 17],
      ["<div>\n/\n</div>", 7],
      ["<!--\n/\n-->", 6],
    ];
    for (const [doc, cursor] of excluded) {
      const pos = cursor ?? doc.length;
      const state = stateOf(doc, pos);
      const match = matchSlashTrigger(state, pos);
      if (match) {
        expect(isExcludedSlashContext(state, match.from), doc).toBe(true);
      }
      expect(await completeAt(doc, pos), doc).toBeNull();
    }
  });

  it("triggers normally after closed front matter, code blocks, and math blocks", async () => {
    const allowed: Array<[string, number?]> = [
      ["---\ntitle: ok\n---\n\n/", undefined],
      ["```\nlet x = 1;\n```\n\n/", undefined],
      ["$$\nx^2\n$$\n\n/", undefined],
    ];
    for (const [doc, cursor] of allowed) {
      const pos = cursor ?? doc.length;
      expect(await completeAt(doc, pos), doc).not.toBeNull();
    }
  });

  it("does not trigger during IME composition, when read-only, or when disabled", async () => {
    expect(await completeAt("/", 1, { composing: true })).toBeNull();
    expect(await completeAt("/", 1, { compositionStarted: true })).toBeNull();
    expect(await completeAt("/", 1, { readOnly: true })).toBeNull();
    expect(await completeAt("/", 1, { enabled: false })).toBeNull();
  });
});

describe("#226 bilingual fuzzy matching", () => {
  it("returns all registered items in canonical order for an empty query", () => {
    const all = searchSlashItems("");
    expect(all.map((m) => m.item.id)).toEqual(
      SLASH_MENU_ITEMS.map((item) => item.id),
    );
  });

  it("matches Traditional Chinese, English, and abbreviated queries regardless of UI locale", () => {
    for (const locale of ["zh-TW", "en"] as const) {
      initUiLocale(locale);
      const expectations: Array<[string, string]> = [
        ["表格", "table"],
        ["table", "table"],
        ["tbl", "table"],
        ["程式碼", "codeBlock"],
        ["code", "codeBlock"],
        ["cb", "codeBlock"],
        ["數學", "mathBlock"],
        ["math", "mathBlock"],
        ["latex", "mathBlock"],
        ["h1", "heading1"],
        ["h2", "heading2"],
        ["h3", "heading3"],
        ["條列", "bulletList"],
        ["ul", "bulletList"],
        ["編號", "orderedList"],
        ["ol", "orderedList"],
        ["任務", "taskList"],
        ["todo", "taskList"],
        ["引言", "quote"],
        ["quote", "quote"],
        ["mermaid", "mermaid"],
        ["圖表", "mermaid"],
        ["分隔線", "horizontalRule"],
        ["hr", "horizontalRule"],
        ["註腳", "footnote"],
        ["fn", "footnote"],
        ["圖片", "image"],
        ["img", "image"],
        ["範本", "template"],
        ["template", "template"],
        ["tpl", "template"],
      ];
      for (const [query, expectedId] of expectations) {
        const hits = searchSlashItems(query);
        expect(hits.length, `${locale}:${query}`).toBeGreaterThan(0);
        expect(hits[0].item.id, `${locale}:${query}`).toBe(expectedId);
      }
      expect(searchSlashItems("zzzzzz-no-match")).toEqual([]);
    }
  });

  it("#241 /程式碼 and /代碼 list both codeBlock and codeSnippet in both locales", () => {
    for (const locale of ["zh-TW", "en"] as const) {
      initUiLocale(locale);
      expect(
        searchSlashItems("程式碼").map((m) => m.item.id),
        `${locale}:程式碼`,
      ).toEqual(["codeBlock", "codeSnippet"]);
      expect(
        searchSlashItems("代碼").map((m) => m.item.id),
        `${locale}:代碼`,
      ).toEqual(["codeBlock", "codeSnippet"]);
      expect(
        searchSlashItems("代碼片段").map((m) => m.item.id)[0],
        `${locale}:代碼片段`,
      ).toBe("codeSnippet");
    }
  });

  it("formats platform shortcuts from menu-spec.json when an action has an accelerator", () => {
    const macAll = searchSlashItems("", SLASH_MENU_ITEMS, "macos");
    const winAll = searchSlashItems("", SLASH_MENU_ITEMS, "windows");
    const byId = (
      list: ReturnType<typeof searchSlashItems>,
      id: string,
    ): string => list.find((m) => m.item.id === id)?.shortcut ?? "";

    expect(byId(macAll, "heading1")).toBe("⌘1");
    expect(byId(winAll, "heading1")).toBe("Ctrl+1");
    expect(byId(macAll, "table")).toBe("⌥⌘T");
    expect(byId(winAll, "table")).toBe("Ctrl+Alt+T");
    expect(byId(macAll, "codeBlock")).toBe("⌥⌘C");
    expect(byId(macAll, "mermaid")).toBe("");
  });
});

describe("#226 registry ↔ menu-spec & menu-dispatch consistency", () => {
  let app: KalamosApp | null = null;

  afterEach(() => {
    app?.destroy();
    app = null;
  });

  it("every registry entry has unique ids, valid zh-TW/en strings, and bilingual keywords", () => {
    const ids = new Set<string>();
    const actionIds = new Set<string>();
    for (const item of SLASH_MENU_ITEMS) {
      expect(ids.has(item.id), item.id).toBe(false);
      expect(actionIds.has(item.actionId), item.actionId).toBe(false);
      ids.add(item.id);
      actionIds.add(item.actionId);

      expect(hasMessageKey(item.labelKey), item.labelKey).toBe(true);
      expect(hasMessageKey(item.descriptionKey), item.descriptionKey).toBe(
        true,
      );
      expect(zhTW[item.labelKey].trim()).not.toBe("");
      expect(en[item.labelKey].trim()).not.toBe("");
      expect(zhTW[item.descriptionKey].trim()).not.toBe("");
      expect(en[item.descriptionKey].trim()).not.toBe("");

      expect(item.keywords.some((k) => /[\u4e00-\u9fff]/.test(k))).toBe(true);
      expect(item.keywords.some((k) => /[a-z]/i.test(k))).toBe(true);
    }
  });

  it("every insert-oriented menu bar item is either in SLASH_MENU_ITEMS or explicitly excluded", () => {
    const slashActions = new Set(SLASH_MENU_ITEMS.map((i) => i.actionId));
    const excludedActions = new Set(
      Object.keys(SLASH_MENU_EXCLUDED_MENU_ACTIONS),
    );
    const allSpecActions = new Set(menuActions(MENU_SPEC).map((a) => a.id));

    // Collect every action under the 段落 submenu plus any para.* / insert.* action anywhere.
    const insertLikeMenuIds = new Set<string>();
    const walk = (nodes: MenuNode[], inParaSubmenu: boolean) => {
      for (const node of nodes) {
        if (node.type === "submenu") {
          walk(
            node.items,
            inParaSubmenu || node.labelKey === "menu.para.title",
          );
        } else if (node.type === "action") {
          if (
            inParaSubmenu ||
            node.id.startsWith("para.") ||
            node.id.startsWith("insert.")
          ) {
            insertLikeMenuIds.add(node.id);
          }
        }
      }
    };
    walk(MENU_SPEC, false);

    expect(insertLikeMenuIds.size).toBeGreaterThan(0);

    for (const id of insertLikeMenuIds) {
      const inSlash = slashActions.has(id);
      const inExcluded = excludedActions.has(id);
      expect(
        inSlash || inExcluded,
        `Menu action "${id}" must appear in SLASH_MENU_ITEMS or SLASH_MENU_EXCLUDED_MENU_ACTIONS`,
      ).toBe(true);
      expect(
        inSlash && inExcluded,
        `Menu action "${id}" cannot be in both SLASH_MENU_ITEMS and SLASH_MENU_EXCLUDED_MENU_ACTIONS`,
      ).toBe(false);
    }

    // No stale entries in the exclusion list.
    for (const id of excludedActions) {
      expect(allSpecActions.has(id), `Stale excluded action "${id}"`).toBe(
        true,
      );
      expect(SLASH_MENU_EXCLUDED_MENU_ACTIONS[id].trim()).not.toBe("");
    }

    // Every slash item's shortcut stays synced with menu-spec.json.
    for (const item of SLASH_MENU_ITEMS) {
      expect(actionShortcut(item.actionId, "macos")).toBe(
        searchSlashItems("", [item], "macos")[0].shortcut,
      );
    }
  });

  it("every registry actionId is registered in app.menu (shared menu-dispatch)", async () => {
    resetMockState();
    setupAppDom();
    app = createKalamosApp(document);
    await app.init();
    await settle();

    for (const item of SLASH_MENU_ITEMS) {
      expect(app.menu.hasCommand(item.actionId), item.actionId).toBe(true);
    }
  });
});

describe("#226 slash menu execution, single-transaction undo & preferences", () => {
  let app: KalamosApp | null = null;

  afterEach(() => {
    app?.destroy();
    app = null;
    document.querySelector(".k-table-dialog-backdrop")?.remove();
    document.querySelector(".k-snippet-dialog-backdrop")?.remove();
  });

  async function bootApp(): Promise<KalamosApp> {
    resetMockState();
    setupAppDom();
    const a = createKalamosApp(document);
    app = a;
    await a.init();
    await settle();
    return a;
  }

  async function applySlash(
    a: KalamosApp,
    doc: string,
    expectedItemId: string,
  ): Promise<{ txCount: number }> {
    a.editor.setContent(doc, { dirty: false });
    a.editor.setCursor(doc.length);
    const ctx = new CompletionContext(
      a.editor.view.state,
      doc.length,
      false,
      a.editor.view,
    );
    const result = await slashCompletionSource(ctx);
    expect(result, doc).not.toBeNull();
    const opt = result!.options[0];
    expect((opt as { slashItemId?: string }).slashItemId).toBe(expectedItemId);
    expect(typeof opt.apply).toBe("function");

    let txCount = 0;
    const origDispatch = a.editor.view.dispatch.bind(a.editor.view);
    a.editor.view.dispatch = ((...args: Parameters<EditorView["dispatch"]>) => {
      const before = a.editor.view.state.doc;
      origDispatch(...args);
      if (a.editor.view.state.doc !== before) txCount++;
    }) as EditorView["dispatch"];

    try {
      (
        opt.apply as (
          view: EditorView,
          completion: typeof opt,
          from: number,
          to: number,
        ) => void
      )(a.editor.view, opt, result!.from, result!.to ?? doc.length);
    } finally {
      a.editor.view.dispatch = origDispatch;
    }
    return { txCount };
  }

  it("replaces /query with each synchronous structure in one transaction and undoes in one step", async () => {
    const a = await bootApp();
    const cases: Array<{
      doc: string;
      id: string;
      expectedDoc: string;
      expectedCursor?: number;
    }> = [
      { doc: "/h1", id: "heading1", expectedDoc: "# ", expectedCursor: 2 },
      { doc: "/h2", id: "heading2", expectedDoc: "## ", expectedCursor: 3 },
      { doc: "/h3", id: "heading3", expectedDoc: "### ", expectedCursor: 4 },
      { doc: "/ul", id: "bulletList", expectedDoc: "- ", expectedCursor: 2 },
      { doc: "/ol", id: "orderedList", expectedDoc: "1. ", expectedCursor: 3 },
      {
        doc: "/todo",
        id: "taskList",
        expectedDoc: "- [ ] ",
        expectedCursor: 6,
      },
      { doc: "/quote", id: "quote", expectedDoc: "> ", expectedCursor: 2 },
      {
        doc: "/code",
        id: "codeBlock",
        expectedDoc: "```\n\n```",
        expectedCursor: 3, // language position right after ```
      },
      {
        doc: "/數學",
        id: "mathBlock",
        expectedDoc: "$$\n\n$$",
        expectedCursor: 3,
      },
      {
        doc: "/mermaid",
        id: "mermaid",
        expectedDoc: "```mermaid\n\n```",
        expectedCursor: 11,
      },
      {
        doc: "/hr",
        id: "horizontalRule",
        expectedDoc: "---\n",
        expectedCursor: 4,
      },
      {
        doc: "/fn",
        id: "footnote",
        expectedDoc: "[^1]\n\n[^1]: ",
        expectedCursor: 12,
      },
    ];

    for (const c of cases) {
      const { txCount } = await applySlash(a, c.doc, c.id);
      expect(txCount, c.id).toBe(1);
      expect(a.editor.getContent(), c.id).toBe(c.expectedDoc);
      if (c.expectedCursor !== undefined) {
        expect(a.editor.view.state.selection.main.head, c.id).toBe(
          c.expectedCursor,
        );
      }
      expect(undo(a.editor.view), `undo ${c.id}`).toBe(true);
      expect(a.editor.getContent(), `after undo ${c.id}`).toBe(c.doc);
    }
  });

  it("table item preserves /表格 on cancel and replaces in one undoable transaction on confirm", async () => {
    const a = await bootApp();

    // Cancel path
    await applySlash(a, "/表格", "table");
    await settle();
    const cancelBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="table-dialog-cancel"]',
    );
    expect(cancelBtn).not.toBeNull();
    cancelBtn!.click();
    await settle();
    expect(a.editor.getContent()).toBe("/表格");

    // Confirm path
    await applySlash(a, "/表格", "table");
    await settle();
    const okBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="table-dialog-ok"]',
    );
    expect(okBtn).not.toBeNull();
    okBtn!.click();
    await settle();
    expect(a.editor.getContent()).toContain("|");
    expect(a.editor.getContent()).not.toContain("/表格");

    expect(undo(a.editor.view)).toBe(true);
    expect(a.editor.getContent()).toBe("/表格");
  });

  it("#241 codeSnippet item preserves /片段 on cancel and replaces in one undoable transaction on confirm", async () => {
    const a = await bootApp();
    seedMockFile("/tmp/kalamos-test/note.md", "/片段");
    seedMockFile(
      "/tmp/kalamos-test/src/demo.ts",
      "export function greet() {\n  return 'hi';\n}\n",
    );
    await a.openFolder("/tmp/kalamos-test");
    await a.openDocument("/tmp/kalamos-test/note.md");
    await settle();

    // Cancel path preserves /片段
    await applySlash(a, "/片段", "codeSnippet");
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="snippet-dialog"]'),
      ).not.toBeNull();
    });
    const pickButtons = document.querySelectorAll<HTMLButtonElement>(
      '[data-testid="snippet-step-file"] .k-snippet-btn',
    );
    const cancelBtn = pickButtons[pickButtons.length - 1];
    expect(cancelBtn).toBeDefined();
    cancelBtn.click();
    await settle();
    expect(a.editor.getContent()).toBe("/片段");

    // Confirm path replaces /片段 with the snippet block in one undoable step
    await applySlash(a, "/片段", "codeSnippet");
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="snippet-file-item"]'),
      ).not.toBeNull();
    });
    const fileItem = document.querySelector<HTMLButtonElement>(
      '[data-testid="snippet-file-item"][data-path="/tmp/kalamos-test/src/demo.ts"]',
    );
    expect(fileItem).not.toBeNull();
    fileItem!.click();
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="snippet-line"]'),
      ).not.toBeNull();
    });
    const rangeInput = document.querySelector<HTMLInputElement>(
      '[data-testid="snippet-range"]',
    )!;
    rangeInput.value = "1-3";
    rangeInput.dispatchEvent(new Event("input"));
    const insertBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="snippet-insert"]',
    )!;
    expect(insertBtn.disabled).toBe(false);
    insertBtn.click();
    await settle();

    expect(a.editor.getContent()).toContain('file="src/demo.ts"');
    expect(a.editor.getContent()).not.toContain("/片段");

    expect(undo(a.editor.view)).toBe(true);
    expect(a.editor.getContent()).toBe("/片段");
  });

  it("image item picks and imports a local image in one undoable transaction", async () => {
    const a = await bootApp();
    seedMockFile("/tmp/kalamos-test/note.md", "/圖片");
    seedMockAssetFile("/tmp/kalamos-test/photo.png");
    await a.openDocument("/tmp/kalamos-test/note.md");
    await settle();

    // Cancel preserves /圖片
    setMockDialogHandlers({ openImage: () => null });
    await applySlash(a, "/圖片", "image");
    await settle();
    expect(a.editor.getContent()).toBe("/圖片");

    // Pick replaces /圖片 in one undoable step
    setMockDialogHandlers({ openImage: () => "/tmp/kalamos-test/photo.png" });
    await applySlash(a, "/圖片", "image");
    await settle();
    expect(a.editor.getContent()).toMatch(/^!\[\]\([^)]+photo\.png\)$/);

    expect(undo(a.editor.view)).toBe(true);
    expect(a.editor.getContent()).toBe("/圖片");
  });

  it("template item opens template picker in insert mode and inserts in one undoable transaction", async () => {
    const a = await bootApp();

    await applySlash(a, "/範本", "template");
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="template-picker"]'),
      ).not.toBeNull();
      expect(
        document.querySelectorAll('[data-testid="template-item"]').length,
      ).toBeGreaterThan(0);
    });

    // Cancel preserves /範本
    document
      .querySelector<HTMLButtonElement>('[data-testid="template-cancel"]')!
      .click();
    await settle();
    expect(a.editor.getContent()).toBe("/範本");

    // Confirm inserts rendered template into current doc (does not switch tab)
    await applySlash(a, "/範本", "template");
    await vi.waitFor(() => {
      expect(
        document.querySelectorAll('[data-testid="template-item"]').length,
      ).toBeGreaterThan(0);
    });
    const titleInput = document.querySelector<HTMLInputElement>(
      '[data-testid="template-title-input"]',
    )!;
    titleInput.value = "週報";
    titleInput.dispatchEvent(new Event("input"));
    document
      .querySelector<HTMLButtonElement>('[data-testid="template-create"]')!
      .click();
    await vi.waitFor(() => {
      expect(a.editor.getContent()).toContain("# 週報");
    });

    expect(a.editor.getContent()).not.toContain("/範本");

    expect(undo(a.editor.view)).toBe(true);
    expect(a.editor.getContent()).toBe("/範本");
  });

  it("preferences checkbox toggles slashMenu immediately and persists it", async () => {
    const a = await bootApp();
    expect(a.editor.isSlashMenu()).toBe(true);

    await a.preferences.open("editor");
    const box = document.querySelector<HTMLInputElement>(
      '[data-testid="pref-slash-menu"]',
    )!;
    expect(box).not.toBeNull();
    expect(box.checked).toBe(true);

    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await settle();

    expect(a.editor.isSlashMenu()).toBe(false);
    expect((await getSettings()).slashMenu).toBe(false);

    // Completion source returns null when disabled in editor state.
    a.editor.setContent("/", { dirty: false });
    a.editor.setCursor(1);
    const res = await slashCompletionSource(
      new CompletionContext(a.editor.view.state, 1, false, a.editor.view),
    );
    expect(res).toBeNull();

    a.preferences.close();
  });
});
