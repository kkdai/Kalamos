import { undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frontMatterExtension } from "../editor/front-matter";
import { createMarkdownSupport } from "../editor/markdown-lang";
import { ensureFullSyntaxTree } from "../editor/test-utils";
import { resetMockState } from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import {
  classifyDropGap,
  computeSectionMove,
  extractOutlineHeadings,
  findSiblingMoveGap,
  getFrontMatterEnd,
  getSectionRange,
  OUTLINE_DEBOUNCE_MS,
} from "./outline";

function setupDom(): HTMLElement {
  document.body.innerHTML = `
    <div id="app">
      <div id="recovery-banner" role="alert" data-visible="false">
        <span id="recovery-message">偵測到上次未儲存的內容，是否還原？</span>
        <div id="recovery-actions">
          <button type="button" id="recovery-restore-btn">還原</button>
          <button type="button" id="recovery-discard-btn">捨棄</button>
        </div>
      </div>
      <aside id="sidebar" data-testid="sidebar" data-visible="false"></aside>
      <main id="editor-container" aria-label="Markdown Editor"></main>
      <div id="status" data-testid="status" role="status" aria-live="polite"></div>
    </div>
  `;
  return document.getElementById("app")!;
}

describe("Outline panel (NV-02) — ATX/Setext syntax tree parsing, code block exclusion, click jump & active highlight", () => {
  let app: KalamosApp | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    resetMockState();
    setupDom();
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    vi.useRealTimers();
  });

  it("extracts ATX (H1-H6) and Setext (H1/H2) headings from syntax tree while ignoring # in code blocks", async () => {
    app = createKalamosApp(document);
    await app.init();

    const doc = [
      "# 第一章：ATX 一級標題",
      "",
      "前言段落內容。",
      "",
      "Setext 一級標題",
      "===============",
      "",
      "Setext 二級標題",
      "---------------",
      "",
      "```bash",
      "# 這是在 fenced code block 內的註解，絕對不能算進大綱",
      "## 另一個假標題",
      "```",
      "",
      "    # 這是在四格縮排程式碼區塊內的 #，也不能算進大綱",
      "",
      "### 1.1 三級子標題 ###",
      "",
      "###### 六級註記標題",
    ].join("\n");

    app.editor.setContent(doc);
    await vi.advanceTimersByTimeAsync(OUTLINE_DEBOUNCE_MS);

    // Switch sidebar tab to Outline
    const outlineTabBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-tab-outline"]',
    )!;
    expect(outlineTabBtn).not.toBeNull();
    outlineTabBtn.click();

    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(items.map((el) => `${el.dataset.level}:${el.textContent}`)).toEqual([
      "1:第一章：ATX 一級標題",
      "1:Setext 一級標題",
      "2:Setext 二級標題",
      "3:1.1 三級子標題",
      "6:六級註記標題",
    ]);

    // Verify indentation scales with heading level
    expect(items[0].style.paddingLeft).toBe("12px"); // level 1
    expect(items[2].style.paddingLeft).toBe("26px"); // level 2
    expect(items[3].style.paddingLeft).toBe("40px"); // level 3
    expect(items[4].style.paddingLeft).toBe("82px"); // level 6
  });

  it("highlights current section heading on cursor move without re-parsing and jumps cursor on item click", async () => {
    app = createKalamosApp(document);
    await app.init();

    const doc = [
      "# 導論 Introduction",
      "第一段內文",
      "",
      "## 架構設計 Architecture",
      "第二段內文在此",
      "",
      "### 效能細節 Performance",
      "第三段內文在此",
    ].join("\n");

    app.editor.setContent(doc);
    await vi.advanceTimersByTimeAsync(OUTLINE_DEBOUNCE_MS);
    await app.sidebar.setTab("outline");

    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(items).toHaveLength(3);

    // Move cursor into paragraph under "## 架構設計 Architecture"
    const archBodyPos = doc.indexOf("第二段內文在此");
    app.editor.setCursor(archBodyPos);

    // Active highlight updates immediately (0ms, no debounce wait needed for selectionSet)
    expect(items[0].dataset.active).toBe("false");
    expect(items[1].dataset.active).toBe("true");
    expect(items[2].dataset.active).toBe("false");

    // Click third outline item ("效能細節 Performance") -> cursor jumps to heading data-pos
    const perfHeadingPos = doc.indexOf("### 效能細節 Performance");
    expect(Number(items[2].dataset.pos)).toBe(perfHeadingPos);

    items[2].click();
    expect(app.editor.view.state.selection.main.head).toBe(perfHeadingPos);
    expect(items[1].dataset.active).toBe("false");
    expect(items[2].dataset.active).toBe("true");
  });

  it("debounces outline rebuild by 150ms when editing document text", async () => {
    app = createKalamosApp(document);
    await app.init();
    await app.sidebar.setTab("outline");

    app.editor.setContent("# 初始標題\n");
    await vi.advanceTimersByTimeAsync(OUTLINE_DEBOUNCE_MS);

    expect(
      document.querySelectorAll('[data-testid="outline-item"]'),
    ).toHaveLength(1);

    // User types a new heading
    const { view } = app.editor;
    view.dispatch({
      changes: { from: view.state.doc.length, insert: "\n## 新增二級標題\n" },
    });

    // At 100ms (< 150ms debounce), outline has not rebuilt yet
    await vi.advanceTimersByTimeAsync(100);
    expect(
      document.querySelectorAll('[data-testid="outline-item"]'),
    ).toHaveLength(1);

    // At 150ms, outline updates with the new heading
    await vi.advanceTimersByTimeAsync(OUTLINE_DEBOUNCE_MS);
    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(items).toHaveLength(2);
    expect(items[1].textContent).toBe("新增二級標題");
  });
});

function createParsedState(doc: string): EditorState {
  const state = EditorState.create({
    doc,
    extensions: [createMarkdownSupport({ extensions: [frontMatterExtension] })],
  });
  return ensureFullSyntaxTree(state);
}

function applyMove(
  doc: string,
  sourceIndex: number,
  targetGap: number,
): { doc: string; newHeadingPos: number; newHeadingIndex: number } | null {
  const state = createParsedState(doc);
  const headings = extractOutlineHeadings(state);
  const plan = computeSectionMove(state, headings, sourceIndex, targetGap);
  if (!plan) return null;
  const nextState = ensureFullSyntaxTree(
    state.update({ changes: plan.changes }).state,
  );
  return {
    doc: nextState.doc.toString(),
    newHeadingPos: plan.newHeadingPos,
    newHeadingIndex: plan.newHeadingIndex,
  };
}

describe("#181 Outline section range, drop validation & move math", () => {
  it("computes section ranges including nested descendants up to next same-or-higher heading", () => {
    const doc = [
      "# Ch 1",
      "Intro 1",
      "## 1.1 Sub",
      "Sub body",
      "### 1.1.1 Deep",
      "Deep body",
      "# Ch 2",
      "Body 2",
    ].join("\n");
    const state = createParsedState(doc);
    const headings = extractOutlineHeadings(state);

    const ch1 = getSectionRange(state, headings, 0)!;
    expect(ch1.endHeadingIndex).toBe(3);
    expect(doc.slice(ch1.from, ch1.to)).toBe(
      "# Ch 1\nIntro 1\n## 1.1 Sub\nSub body\n### 1.1.1 Deep\nDeep body\n",
    );

    const sub11 = getSectionRange(state, headings, 1)!;
    expect(sub11.endHeadingIndex).toBe(3);
    expect(doc.slice(sub11.from, sub11.to)).toBe(
      "## 1.1 Sub\nSub body\n### 1.1.1 Deep\nDeep body\n",
    );

    const ch2 = getSectionRange(state, headings, 3)!;
    expect(ch2.endHeadingIndex).toBe(4);
    expect(doc.slice(ch2.from, ch2.to)).toBe("# Ch 2\nBody 2");
  });

  it("classifies drop gaps: forbids dropping into own descendants, marks adjacent gaps noop", () => {
    const doc = [
      "# Ch 1",
      "## 1.1",
      "### 1.1.1",
      "# Ch 2",
      "## 2.1",
      "# Ch 3",
    ].join("\n");
    const state = createParsedState(doc);
    const headings = extractOutlineHeadings(state);

    // Dragging # Ch 1 (index 0, covers 0..2, end=3)
    expect(classifyDropGap(headings, 0, 0)).toBe("noop");
    expect(classifyDropGap(headings, 0, 1)).toBe("invalid");
    expect(classifyDropGap(headings, 0, 2)).toBe("invalid");
    expect(classifyDropGap(headings, 0, 3)).toBe("noop");
    expect(classifyDropGap(headings, 0, 4)).toBe("valid");
    expect(classifyDropGap(headings, 0, 5)).toBe("valid");
    expect(classifyDropGap(headings, 0, 6)).toBe("valid");

    // Out-of-bounds
    expect(classifyDropGap(headings, -1, 0)).toBe("invalid");
    expect(classifyDropGap(headings, 0, 99)).toBe("invalid");
  });

  it("moves Chapter 3 (with children) before Chapter 1 without trailing newline and preserves exact inverse", () => {
    const original = [
      "# Ch 1",
      "",
      "Body 1",
      "",
      "# Ch 2",
      "",
      "Body 2",
      "",
      "# Ch 3",
      "",
      "## 3.1 Child",
      "",
      "Child body without trailing newline",
    ].join("\n");

    const moved = applyMove(original, 2, 0)!;
    expect(moved).not.toBeNull();
    expect(moved.doc).toBe(
      [
        "# Ch 3",
        "",
        "## 3.1 Child",
        "",
        "Child body without trailing newline",
        "",
        "# Ch 1",
        "",
        "Body 1",
        "",
        "# Ch 2",
        "",
        "Body 2",
      ].join("\n"),
    );
    expect(moved.newHeadingIndex).toBe(0);
    expect(moved.doc.slice(moved.newHeadingPos)).toMatch(/^# Ch 3/);

    // Moving Ch 3 (now index 0, covers 0..1) back to the end (gap 4) restores exact original!
    const restored = applyMove(moved.doc, 0, 4)!;
    expect(restored.doc).toBe(original);
    expect(restored.doc.slice(restored.newHeadingPos)).toMatch(/^# Ch 3/);
  });

  it("preserves trailing newline at EOF when moving last section up or first section to EOF", () => {
    const original =
      "# Ch 1\n\nBody 1\n\n# Ch 2\n\nBody 2\n\n# Ch 3\n\nBody 3\n";

    const movedUp = applyMove(original, 2, 0)!;
    expect(movedUp.doc).toBe(
      "# Ch 3\n\nBody 3\n\n# Ch 1\n\nBody 1\n\n# Ch 2\n\nBody 2\n",
    );
    expect(movedUp.doc.slice(movedUp.newHeadingPos)).toMatch(/^# Ch 3/);

    const movedDown = applyMove(original, 0, 3)!;
    expect(movedDown.doc).toBe(
      "# Ch 2\n\nBody 2\n\n# Ch 3\n\nBody 3\n\n# Ch 1\n\nBody 1\n",
    );
    expect(movedDown.doc.slice(movedDown.newHeadingPos)).toMatch(/^# Ch 1/);
  });

  it("handles compact documents with no blank lines and no trailing newline", () => {
    const original = "# Ch 1\nBody 1\n# Ch 2\nBody 2\n# Ch 3\nBody 3";
    const moved = applyMove(original, 2, 0)!;
    expect(moved.doc).toBe("# Ch 3\nBody 3\n# Ch 1\nBody 1\n# Ch 2\nBody 2");
    expect(moved.doc.slice(moved.newHeadingPos)).toMatch(/^# Ch 3/);
  });

  it("protects YAML front matter: never moves it and never inserts before it", () => {
    const withBlank = [
      "---",
      "title: Test Doc",
      "tags: [a, b]",
      "---",
      "",
      "# Ch 1",
      "",
      "Body 1",
      "",
      "# Ch 2",
      "",
      "Body 2",
    ].join("\n");

    const state = createParsedState(withBlank);
    expect(getFrontMatterEnd(state)).toBe(withBlank.indexOf("\n\n# Ch 1") + 1);

    const moved = applyMove(withBlank, 1, 0)!;
    expect(moved.doc).toBe(
      [
        "---",
        "title: Test Doc",
        "tags: [a, b]",
        "---",
        "",
        "# Ch 2",
        "",
        "Body 2",
        "",
        "# Ch 1",
        "",
        "Body 1",
      ].join("\n"),
    );
    expect(moved.doc.slice(moved.newHeadingPos)).toMatch(/^# Ch 2/);

    // Also when no blank line follows front matter
    const noBlank = "---\ntitle: Tight\n---\n# Ch 1\nBody 1\n# Ch 2\nBody 2";
    const movedTight = applyMove(noBlank, 1, 0)!;
    expect(movedTight.doc).toBe(
      "---\ntitle: Tight\n---\n# Ch 2\nBody 2\n# Ch 1\nBody 1",
    );
    expect(movedTight.doc.slice(movedTight.newHeadingPos)).toMatch(/^# Ch 2/);
  });

  it("keeps preamble before the first heading intact when moving a section to gap 0", () => {
    const doc = [
      "---",
      "title: Preamble",
      "---",
      "",
      "Intro paragraph before any heading.",
      "",
      "# Ch 1",
      "",
      "Body 1",
      "",
      "# Ch 2",
      "",
      "Body 2",
    ].join("\n");

    const moved = applyMove(doc, 1, 0)!;
    expect(moved.doc).toBe(
      [
        "---",
        "title: Preamble",
        "---",
        "",
        "Intro paragraph before any heading.",
        "",
        "# Ch 2",
        "",
        "Body 2",
        "",
        "# Ch 1",
        "",
        "Body 1",
      ].join("\n"),
    );
  });

  it("keeps # lines inside fenced and indented code blocks within their owning section", () => {
    const doc = [
      "# Ch 1",
      "",
      "```bash",
      "# fake heading in fence",
      "## another fake",
      "```",
      "",
      "    # fake indented heading",
      "",
      "After code",
      "",
      "# Ch 2",
      "",
      "Body 2",
    ].join("\n");

    const moved = applyMove(doc, 0, 2)!;
    expect(moved.doc).toBe(
      [
        "# Ch 2",
        "",
        "Body 2",
        "",
        "# Ch 1",
        "",
        "```bash",
        "# fake heading in fence",
        "## another fake",
        "```",
        "",
        "    # fake indented heading",
        "",
        "After code",
      ].join("\n"),
    );
    const reparsed = extractOutlineHeadings(createParsedState(moved.doc));
    expect(reparsed.map((h) => h.text)).toEqual(["Ch 2", "Ch 1"]);
  });

  it("handles Setext headings (=== / ---) and prevents paragraph absorption", () => {
    const setextDoc = [
      "Chapter 1",
      "=========",
      "",
      "Body 1",
      "",
      "Sub 1.1",
      "-------",
      "",
      "Sub body",
      "",
      "Chapter 2",
      "=========",
      "",
      "Body 2",
    ].join("\n");

    const moved = applyMove(setextDoc, 2, 0)!;
    expect(moved.doc).toBe(
      [
        "Chapter 2",
        "=========",
        "",
        "Body 2",
        "",
        "Chapter 1",
        "=========",
        "",
        "Body 1",
        "",
        "Sub 1.1",
        "-------",
        "",
        "Sub body",
      ].join("\n"),
    );
    expect(
      extractOutlineHeadings(createParsedState(moved.doc)).map(
        (h) => `${h.level}:${h.text}`,
      ),
    ).toEqual(["1:Chapter 2", "1:Chapter 1", "2:Sub 1.1"]);

    // Moving a Setext heading right after a compact ATX paragraph must insert a blank line
    // so the paragraph isn't absorbed into the Setext heading.
    const mixed = "# Ch 1\nBody 1\n# Ch 2\n\nSetext 3\n========\nBody 3";
    const movedMixed = applyMove(mixed, 2, 1)!;
    const mixedHeadings = extractOutlineHeadings(
      createParsedState(movedMixed.doc),
    );
    expect(mixedHeadings.map((h) => `${h.level}:${h.text}`)).toEqual([
      "1:Ch 1",
      "1:Setext 3",
      "1:Ch 2",
    ]);
    expect(movedMixed.doc.slice(movedMixed.newHeadingPos)).toMatch(
      /^Setext 3\n========/,
    );

    // Removing a middle section before a Setext heading must keep a blank line
    // between the preceding paragraph and the Setext heading.
    const middleBeforeSetext =
      "# Ch 1\nBody 1\n# Ch 2\n\nSetext 3\n========\nBody 3";
    const movedMiddle = applyMove(middleBeforeSetext, 1, 0)!;
    const middleHeadings = extractOutlineHeadings(
      createParsedState(movedMiddle.doc),
    );
    expect(middleHeadings.map((h) => `${h.level}:${h.text}`)).toEqual([
      "1:Ch 2",
      "1:Ch 1",
      "1:Setext 3",
    ]);
  });

  it("does not alter heading levels when moving an H2 before an H1", () => {
    const doc = "# Ch 1\n\n## Sub A\n\nBody A\n\n# Ch 2\n\nBody 2";
    const moved = applyMove(doc, 1, 0)!;
    expect(moved.doc).toBe("## Sub A\n\nBody A\n\n# Ch 1\n\n# Ch 2\n\nBody 2");
    expect(
      extractOutlineHeadings(createParsedState(moved.doc)).map(
        (h) => `${h.level}:${h.text}`,
      ),
    ).toEqual(["2:Sub A", "1:Ch 1", "1:Ch 2"]);
  });

  it("finds previous and next sibling move gaps within the same parent scope", () => {
    const doc = [
      "# Ch 1",
      "## 1.1",
      "### 1.1.1",
      "## 1.2",
      "# Ch 2",
      "## 2.1",
      "# Ch 3",
    ].join("\n");
    const headings = extractOutlineHeadings(createParsedState(doc));

    expect(findSiblingMoveGap(headings, 0, "up")).toBeNull();
    expect(findSiblingMoveGap(headings, 0, "down")).toBe(6); // after Ch 2 (4..5)
    expect(findSiblingMoveGap(headings, 4, "up")).toBe(0); // before Ch 1
    expect(findSiblingMoveGap(headings, 4, "down")).toBe(7); // after Ch 3
    expect(findSiblingMoveGap(headings, 6, "up")).toBe(4); // before Ch 2
    expect(findSiblingMoveGap(headings, 6, "down")).toBeNull();

    // H2 siblings under Ch 1
    expect(findSiblingMoveGap(headings, 1, "up")).toBeNull();
    expect(findSiblingMoveGap(headings, 1, "down")).toBe(4); // after 1.2
    expect(findSiblingMoveGap(headings, 3, "up")).toBe(1); // before 1.1
    expect(findSiblingMoveGap(headings, 3, "down")).toBeNull(); // blocked by # Ch 2

    // Lone H2 under Ch 2 cannot escape its parent
    expect(findSiblingMoveGap(headings, 5, "up")).toBeNull();
    expect(findSiblingMoveGap(headings, 5, "down")).toBeNull();
  });
});

describe("#181 Outline interactive drag-and-drop & keyboard reordering", () => {
  let app: KalamosApp | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    resetMockState();
    setupDom();
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    vi.useRealTimers();
  });

  function mockItemRects(items: HTMLElement[], rowHeight = 30): void {
    items.forEach((el, idx) => {
      Object.defineProperty(el, "offsetTop", {
        configurable: true,
        value: idx * rowHeight,
      });
      Object.defineProperty(el, "offsetHeight", {
        configurable: true,
        value: rowHeight,
      });
      el.getBoundingClientRect = () =>
        ({
          top: idx * rowHeight,
          bottom: (idx + 1) * rowHeight,
          left: 0,
          right: 220,
          width: 220,
          height: rowHeight,
          x: 0,
          y: idx * rowHeight,
          toJSON: () => ({}),
        }) as DOMRect;
    });
  }

  function makeDragEvent(type: string, clientY: number): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clientY", { value: clientY });
    Object.defineProperty(ev, "dataTransfer", {
      value: {
        effectAllowed: "",
        dropEffect: "",
        setData: vi.fn(),
        getData: vi.fn(() => ""),
      },
    });
    return ev;
  }

  it("drags Chapter 3 before Chapter 1 in one undoable transaction and moves cursor to the heading", async () => {
    app = createKalamosApp(document);
    await app.init();

    const original = [
      "# 第一章",
      "",
      "第一章內文",
      "",
      "## 1.1 子節",
      "",
      "子節內文",
      "",
      "# 第二章",
      "",
      "第二章內文",
      "",
      "# 第三章",
      "",
      "## 3.1 子節",
      "",
      "第三章結尾無換行",
    ].join("\n");

    app.editor.setContent(original);
    app.sidebar.outline.refreshNow();
    await app.sidebar.setTab("outline");

    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(items.map((el) => el.textContent)).toEqual([
      "第一章",
      "1.1 子節",
      "第二章",
      "第三章",
      "3.1 子節",
    ]);
    mockItemRects(items);

    const list = document.querySelector<HTMLElement>(".k-outline-list")!;
    const indicator = document.querySelector<HTMLElement>(
      '[data-testid="outline-drop-indicator"]',
    )!;

    // Start dragging 第三章 (index 3)
    items[3].dispatchEvent(makeDragEvent("dragstart", 105));
    expect(items[3].dataset.dragging).toBe("true");
    expect(items[4].dataset.draggingDescendant).toBe("true");

    // Drag over top half of 第一章 (y = 4 < 15 -> gap 0)
    const dragOver = makeDragEvent("dragover", 4);
    list.dispatchEvent(dragOver);
    expect(dragOver.defaultPrevented).toBe(true);
    expect(indicator.dataset.visible).toBe("true");
    expect(indicator.dataset.dropGap).toBe("0");

    // Drop
    list.dispatchEvent(makeDragEvent("drop", 4));

    const expectedAfter = [
      "# 第三章",
      "",
      "## 3.1 子節",
      "",
      "第三章結尾無換行",
      "",
      "# 第一章",
      "",
      "第一章內文",
      "",
      "## 1.1 子節",
      "",
      "子節內文",
      "",
      "# 第二章",
      "",
      "第二章內文",
    ].join("\n");
    expect(app.editor.getContent()).toBe(expectedAfter);
    expect(app.editor.view.state.selection.main.head).toBe(0);

    const updatedItems = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(updatedItems.map((el) => el.textContent)).toEqual([
      "第三章",
      "3.1 子節",
      "第一章",
      "1.1 子節",
      "第二章",
    ]);

    // Single undo restores the exact original document
    expect(undo(app.editor.view)).toBe(true);
    expect(app.editor.getContent()).toBe(original);
  });

  it("rejects dropping a section into its own descendant", async () => {
    app = createKalamosApp(document);
    await app.init();

    const original = "# Ch 1\n\n## 1.1\n\n### 1.1.1\n\n# Ch 2\n\nBody 2";
    app.editor.setContent(original);
    app.sidebar.outline.refreshNow();
    await app.sidebar.setTab("outline");

    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    mockItemRects(items);
    const list = document.querySelector<HTMLElement>(".k-outline-list")!;
    const indicator = document.querySelector<HTMLElement>(
      '[data-testid="outline-drop-indicator"]',
    )!;

    // Drag Ch 1 (index 0, covers 0..2) over top half of ## 1.1 (gap 1 -> invalid)
    items[0].dispatchEvent(makeDragEvent("dragstart", 10));
    const overDescendant = makeDragEvent("dragover", 35);
    list.dispatchEvent(overDescendant);
    expect(overDescendant.defaultPrevented).toBe(false);
    expect(indicator.dataset.visible).toBe("false");
    expect(list.dataset.dropInvalid).toBe("true");

    // Synthetic drop must also be a no-op
    list.dispatchEvent(makeDragEvent("drop", 35));
    expect(app.editor.getContent()).toBe(original);
  });

  it("supports keyboard Alt+ArrowUp / Alt+ArrowDown reorder and Cmd+Z undo in both live preview and source mode", async () => {
    app = createKalamosApp(document);
    await app.init();

    const original = [
      "# Alpha",
      "",
      "Body A",
      "",
      "# Beta",
      "",
      "## Beta.1",
      "",
      "Body B1",
      "",
      "# Gamma",
      "",
      "Body G",
    ].join("\n");

    app.editor.setContent(original);
    app.sidebar.outline.refreshNow();
    await app.sidebar.setTab("outline");

    // Focus Gamma (index 3) and press Alt+ArrowUp -> swaps with Beta (including Beta.1)
    let items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    items[3].focus();
    items[3].dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(app.editor.getContent()).toBe(
      [
        "# Alpha",
        "",
        "Body A",
        "",
        "# Gamma",
        "",
        "Body G",
        "",
        "# Beta",
        "",
        "## Beta.1",
        "",
        "Body B1",
      ].join("\n"),
    );

    // Focus stays on Gamma at its new index (1) so user can press Alt+ArrowUp again
    items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(document.activeElement).toBe(items[1]);
    expect(items[1].textContent).toBe("Gamma");

    // Switch to Source Mode (⌘/) and move Gamma up again before Alpha
    app.editor.setSourceMode(true);
    expect(app.editor.isSourceMode()).toBe(true);

    items[1].dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(app.editor.getContent()).toBe(
      [
        "# Gamma",
        "",
        "Body G",
        "",
        "# Alpha",
        "",
        "Body A",
        "",
        "# Beta",
        "",
        "## Beta.1",
        "",
        "Body B1",
      ].join("\n"),
    );
    expect(app.editor.view.state.selection.main.head).toBe(0);

    // Undo twice via Cmd+Z directly on the focused outline item restores original
    items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    items[1].dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(app.editor.getContent()).toBe(original);
  });

  it("defers outline DOM rebuilds while dragging so the outline does not flicker", async () => {
    app = createKalamosApp(document);
    await app.init();

    app.editor.setContent("# One\n\n# Two\n");
    app.sidebar.outline.refreshNow();
    await app.sidebar.setTab("outline");

    const itemsBefore = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="outline-item"]'),
    );
    itemsBefore[0].dispatchEvent(makeDragEvent("dragstart", 10));

    // Simulate a doc update mid-drag -> outline must NOT rebuild yet
    app.editor.view.dispatch({
      changes: {
        from: app.editor.view.state.doc.length,
        insert: "\n# Three\n",
      },
    });
    await vi.advanceTimersByTimeAsync(OUTLINE_DEBOUNCE_MS * 2);
    expect(
      document.querySelectorAll('[data-testid="outline-item"]'),
    ).toHaveLength(2);
    expect(document.querySelector('[data-testid="outline-item"]')).toBe(
      itemsBefore[0],
    );

    // Once drag ends, the deferred refresh runs
    itemsBefore[0].dispatchEvent(makeDragEvent("dragend", 10));
    expect(
      document.querySelectorAll('[data-testid="outline-item"]'),
    ).toHaveLength(3);
  });
});
