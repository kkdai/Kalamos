import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  deleteMockFile,
  getMockCheckFilesReadableCallCount,
  resetMockCheckFilesReadableCallCount,
  resetMockState,
  seedMockAssetFile,
  seedMockDir,
  seedMockFile,
  triggerMockFsChanged,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import { createBrokenLinksProvider, findBrokenLinkAt } from "./broken-links";
import {
  collectDocumentHeadings,
  findHeadingBySlug,
  hasHeadingSlug,
} from "./lists";
import { classifyMarkdownLink } from "./live-preview";

function setupDom(): void {
  document.documentElement.removeAttribute("data-theme");
  document.body.innerHTML = `
    <div id="app">
      <div id="recovery-banner" role="alert" data-visible="false">
        <span id="recovery-message"></span>
        <div id="recovery-actions">
          <button type="button" id="recovery-restore-btn">還原</button>
          <button type="button" id="recovery-discard-btn">捨棄</button>
        </div>
      </div>
      <main id="editor-container" aria-label="Markdown Editor"></main>
      <div id="status" data-testid="status" role="status" aria-live="polite"></div>
    </div>
  `;
}

beforeAll(() => {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  if (typeof proto.getClientRects !== "function") {
    proto.getClientRects = () => [] as unknown as DOMRectList;
  }
  if (typeof proto.getBoundingClientRect !== "function") {
    proto.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  }
});

describe("shared link classification & heading slug matching (#186)", () => {
  it("classifies anchors, relative markdown links, and external URLs identically to navigation", () => {
    expect(classifyMarkdownLink("#標題")).toEqual({
      kind: "anchor",
      rawSlug: "標題",
      displaySlug: "標題",
    });
    expect(classifyMarkdownLink("#%E6%A8%99%E9%A1%8C")).toEqual({
      kind: "anchor",
      rawSlug: "%E6%A8%99%E9%A1%8C",
      displaySlug: "標題",
    });
    expect(classifyMarkdownLink("<#我的 標題>")).toEqual({
      kind: "anchor",
      rawSlug: "我的 標題",
      displaySlug: "我的 標題",
    });

    expect(
      classifyMarkdownLink("sub/my%20note%20%281%29.md#%E8%A9%B3%E7%B4%B0"),
    ).toEqual({
      kind: "relative-markdown",
      pathPart: "sub/my note (1).md",
      slugPart: "%E8%A9%B3%E7%B4%B0",
      displaySlug: "詳細",
    });
    expect(classifyMarkdownLink("<sub/my note (1).md#詳細>")).toEqual({
      kind: "relative-markdown",
      pathPart: "sub/my note (1).md",
      slugPart: "詳細",
      displaySlug: "詳細",
    });
    expect(classifyMarkdownLink("other.md?ref=1#sec")).toEqual({
      kind: "relative-markdown",
      pathPart: "other.md",
      slugPart: "sec",
      displaySlug: "sec",
    });

    expect(classifyMarkdownLink("https://example.com/a.md")).toEqual({
      kind: "external",
      url: "https://example.com/a.md",
    });
    expect(classifyMarkdownLink("http://localhost:3000/test.md")).toEqual({
      kind: "external",
      url: "http://localhost:3000/test.md",
    });
    expect(classifyMarkdownLink("mailto:user@example.com")).toEqual({
      kind: "external",
      url: "mailto:user@example.com",
    });
    expect(classifyMarkdownLink("report.pdf")).toEqual({ kind: "other" });
    expect(classifyMarkdownLink("javascript:alert(1)")).toEqual({
      kind: "other",
    });
  });

  it("matches heading slugs with percent-encoding, case-folding, and duplicate suffixes", () => {
    const slugs = new Set(["setup", "setup-1", "詳細設計", "hello-world"]);
    expect(hasHeadingSlug(slugs, "setup")).toBe(true);
    expect(hasHeadingSlug(slugs, "SETUP")).toBe(true);
    expect(hasHeadingSlug(slugs, "setup-1")).toBe(true);
    expect(hasHeadingSlug(slugs, "setup-2")).toBe(false);
    expect(hasHeadingSlug(slugs, "%E8%A9%B3%E7%B4%B0%E8%A8%AD%E8%A8%88")).toBe(
      true,
    );
    expect(hasHeadingSlug(slugs, "Hello World")).toBe(true);
    expect(hasHeadingSlug(slugs, "")).toBe(false);
  });
});

describe("createBrokenLinksProvider caching & invalidation (#186)", () => {
  it("batches, deduplicates, caches, and supports stale-while-revalidate invalidation", async () => {
    const existing = new Set(["/tmp/kalamos-test/v/ok.md"]);
    const checkCalls: string[][] = [];
    const readCalls: string[] = [];
    const provider = createBrokenLinksProvider({
      checkFilesReadable: async (paths) => {
        checkCalls.push([...paths]);
        return paths.map((p) => existing.has(p));
      },
      readFileContent: async (path) => {
        readCalls.push(path);
        return existing.has(path) ? "# Alpha\n\n## Beta\n" : null;
      },
    });

    const changed1 = await provider.checkFiles([
      "/tmp/kalamos-test/v/ok.md",
      "/tmp/kalamos-test/v/missing.md",
      "/tmp/kalamos-test/v/ok.md",
    ]);
    expect(changed1).toBe(true);
    expect(checkCalls).toHaveLength(1);
    expect(checkCalls[0]).toEqual([
      "/tmp/kalamos-test/v/ok.md",
      "/tmp/kalamos-test/v/missing.md",
    ]);
    expect(provider.getCachedFileExists("/tmp/kalamos-test/v/ok.md")).toBe(
      true,
    );
    expect(provider.getCachedFileExists("/tmp/kalamos-test/v/missing.md")).toBe(
      false,
    );

    // Second check with same paths is a complete cache hit (0 IPC).
    const changed2 = await provider.checkFiles([
      "/tmp/kalamos-test/v/ok.md",
      "/tmp/kalamos-test/v/missing.md",
    ]);
    expect(changed2).toBe(false);
    expect(checkCalls).toHaveLength(1);

    // Load headings for existing file.
    const headingsChanged = await provider.loadFileHeadings([
      "/tmp/kalamos-test/v/ok.md",
      "/tmp/kalamos-test/v/missing.md",
    ]);
    expect(headingsChanged).toBe(true);
    expect(readCalls).toEqual(["/tmp/kalamos-test/v/ok.md"]);
    expect(
      provider
        .getCachedFileHeadingSlugs("/tmp/kalamos-test/v/ok.md")
        ?.has("beta"),
    ).toBe(true);

    // Targeted invalidation marks only the changed path stale while keeping old value (no flicker).
    let notified = 0;
    const unsub = provider.subscribe(() => {
      notified += 1;
    });
    existing.add("/tmp/kalamos-test/v/missing.md");
    provider.invalidate(["/tmp/kalamos-test/v/missing.md"]);
    expect(notified).toBe(1);
    // Stale-while-revalidate still returns previous value until re-check completes.
    expect(provider.getCachedFileExists("/tmp/kalamos-test/v/missing.md")).toBe(
      false,
    );
    expect(provider.needsFileCheck("/tmp/kalamos-test/v/missing.md")).toBe(
      true,
    );
    expect(provider.needsFileCheck("/tmp/kalamos-test/v/ok.md")).toBe(false);

    const changed3 = await provider.checkFiles([
      "/tmp/kalamos-test/v/ok.md",
      "/tmp/kalamos-test/v/missing.md",
    ]);
    expect(changed3).toBe(true);
    expect(checkCalls).toHaveLength(2);
    expect(checkCalls[1]).toEqual(["/tmp/kalamos-test/v/missing.md"]);
    expect(provider.getCachedFileExists("/tmp/kalamos-test/v/missing.md")).toBe(
      true,
    );
    unsub();
  });
});

describe("broken links in Kalamos editor (#186)", () => {
  const VAULT = "/tmp/kalamos-test/broken-vault";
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
    vi.restoreAllMocks();
  });

  it("marks missing relative files, missing anchors, cross-file anchors, and missing local images; ignores valid & external links", async () => {
    seedMockDir(VAULT);
    seedMockFile(
      `${VAULT}/other.md`,
      "# 其他文件\n\n## 詳細設計\n\n## 重複\n\n## 重複\n",
    );
    seedMockFile(`${VAULT}/sub/my note (1).md`, "# 空白檔名\n\n## 子節\n");
    seedMockAssetFile(`${VAULT}/assets/ok.png`);
    seedMockFile(
      `${VAULT}/index.md`,
      [
        "# 首頁",
        "",
        "## **粗體** 與 `code`",
        "",
        "有效相對：[ok](other.md)",
        "有效跨檔錨點：[ok-h](other.md#詳細設計)",
        "有效編碼錨點：[ok-enc](other.md#%E8%A9%B3%E7%B4%B0%E8%A8%AD%E8%A8%88)",
        "有效重複錨點：[ok-dup](other.md#重複-1)",
        "有效百分比路徑：[ok-space](sub/my%20note%20%281%29.md#子節)",
        "有效角括號路徑：[ok-angle](<sub/my note (1).md#子節>)",
        "有效本文件錨點：[ok-local](#粗體-與-code)",
        "有效外部網址：[ext](https://example.com/missing.md)",
        "有效郵件：[mail](mailto:test@example.com)",
        "程式碼中：`[code-link](missing-in-code.md)`",
        "",
        "失效檔案：[bad-file](missing.md)",
        "失效檔案含錨點：[bad-file-anchor](sub/nope.md#sec)",
        "失效本文件錨點：[bad-local](#不存在的標題)",
        "失效跨檔錨點：[bad-cross](other.md#沒有這個標題)",
        "失效重複錨點：[bad-dup](other.md#重複-2)",
        "",
        "![有效圖片](assets/ok.png)",
        "",
        "![失效圖片](assets/missing%20pic.png)",
        "",
        "![遠端圖片](https://example.com/nope.png)",
        "",
      ].join("\n"),
    );

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(`${VAULT}/index.md`);
    app.editor.setCursor(0);

    await vi.waitFor(() => {
      const brokenLinks =
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken");
      expect(brokenLinks.length).toBe(5);
      const brokenImages = app!.editor.view.contentDOM.querySelectorAll(
        '[data-testid="image-widget"][data-broken-link="missing-image"]',
      );
      expect(brokenImages.length).toBe(1);
    });

    const brokenMap = new Map<
      string,
      { kind: string | null; reason: string | null; aria: string | null }
    >();
    for (const el of app.editor.view.contentDOM.querySelectorAll<HTMLElement>(
      ".k-link-broken",
    )) {
      brokenMap.set(el.textContent ?? "", {
        kind: el.getAttribute("data-broken-link"),
        reason: el.getAttribute("data-broken-reason"),
        aria: el.getAttribute("aria-description"),
      });
      expect(el.getAttribute("aria-invalid")).toBe("true");
    }

    expect(brokenMap.get("bad-file")).toEqual({
      kind: "missing-file",
      reason: "找不到檔案 missing.md",
      aria: "找不到檔案 missing.md",
    });
    expect(brokenMap.get("bad-file-anchor")).toEqual({
      kind: "missing-file",
      reason: "找不到檔案 sub/nope.md",
      aria: "找不到檔案 sub/nope.md",
    });
    expect(brokenMap.get("bad-local")).toEqual({
      kind: "missing-heading",
      reason: "找不到標題 #不存在的標題",
      aria: "找不到標題 #不存在的標題",
    });
    expect(brokenMap.get("bad-cross")).toEqual({
      kind: "missing-heading",
      reason: "找不到標題 #沒有這個標題",
      aria: "找不到標題 #沒有這個標題",
    });
    expect(brokenMap.get("bad-dup")).toEqual({
      kind: "missing-heading",
      reason: "找不到標題 #重複-2",
      aria: "找不到標題 #重複-2",
    });

    const brokenImg = app.editor.view.contentDOM.querySelector<HTMLElement>(
      '[data-testid="image-widget"][data-broken-link="missing-image"]',
    )!;
    expect(brokenImg.getAttribute("aria-invalid")).toBe("true");
    expect(brokenImg.getAttribute("aria-description")).toBe(
      "找不到圖片 assets/missing pic.png",
    );
    expect(brokenImg.textContent).toContain(
      "失效圖片 — 找不到圖片 assets/missing pic.png",
    );

    // Hover hit-test finds both broken links and broken images.
    const doc = app.editor.getContent();
    const badFilePos = doc.indexOf("bad-file") + 2;
    expect(findBrokenLinkAt(app.editor.view.state, badFilePos)).toMatchObject({
      kind: "missing-file",
      reason: "找不到檔案 missing.md",
    });
    const badImgPos = doc.indexOf("![失效圖片]");
    expect(findBrokenLinkAt(app.editor.view.state, badImgPos)).toMatchObject({
      kind: "missing-image",
      reason: "找不到圖片 assets/missing pic.png",
    });

    // Source mode hides all broken link & image indicators.
    app.editor.setSourceMode(true);
    expect(
      app.editor.view.contentDOM.querySelectorAll(".k-link-broken"),
    ).toHaveLength(0);
    expect(
      app.editor.view.contentDOM.querySelectorAll("[data-broken-link]"),
    ).toHaveLength(0);

    // Returning to live preview restores them immediately from cache.
    app.editor.setSourceMode(false);
    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken"),
      ).toHaveLength(5);
    });
  });

  it("clears broken indicator when missing file is created externally or in Kalamos, and when heading is renamed", async () => {
    seedMockDir(VAULT);
    seedMockFile(
      `${VAULT}/doc.md`,
      "# 舊標題\n\n[連到檔案](missing.md) 與 [連到標題](#目標標題)\n",
    );

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(`${VAULT}/doc.md`);
    app.editor.setCursor(0);

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken"),
      ).toHaveLength(2);
    });

    // 1. Rename heading in current doc to match `#目標標題` → disappears immediately.
    const { view } = app.editor;
    view.dispatch({
      changes: { from: 2, to: 5, insert: "目標標題" },
    });
    expect(
      findHeadingBySlug(collectDocumentHeadings(view.state), "目標標題"),
    ).not.toBeNull();
    expect(
      view.contentDOM.querySelectorAll('[data-broken-link="missing-heading"]'),
    ).toHaveLength(0);
    expect(
      view.contentDOM.querySelectorAll('[data-broken-link="missing-file"]'),
    ).toHaveLength(1);

    // 2. Create `missing.md` externally and emit fs-changed → disappears!
    seedMockFile(`${VAULT}/missing.md`, "# 新建檔案\n");
    await triggerMockFsChanged({ root: VAULT, paths: [`${VAULT}/missing.md`] });

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken"),
      ).toHaveLength(0);
    });

    // 3. Delete `missing.md` externally and refocus window → re-marked broken!
    deleteMockFile(`${VAULT}/missing.md`);
    window.dispatchEvent(new Event("focus"));

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-broken-link="missing-file"]',
        ),
      ).toHaveLength(1);
    });
  });

  it("checks only in-document anchors in untitled documents without firing file IPC", async () => {
    app = createKalamosApp(document);
    await app.init();
    resetMockCheckFilesReadableCallCount();

    app.editor.setContent(
      "# 標題一\n\n[ok](#標題一) [bad](#不存在) [file](missing.md) ![](missing.png)\n",
    );
    app.editor.setCursor(0);

    const broken =
      app.editor.view.contentDOM.querySelectorAll(".k-link-broken");
    expect(broken).toHaveLength(1);
    expect(broken[0].getAttribute("data-broken-reason")).toBe(
      "找不到標題 #不存在",
    );

    // Wait past debounce window: still 0 file readability IPC calls.
    await new Promise((r) => setTimeout(r, 120));
    expect(getMockCheckFilesReadableCallCount()).toBe(0);
  });

  it("formats broken reasons in English when UI locale is en", async () => {
    initUiLocale("en");
    seedMockDir(VAULT);
    seedMockFile(
      `${VAULT}/en.md`,
      "# Intro\n\n[f](missing.md) [h](#nope)\n\n![p](pic.png)\n",
    );

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(`${VAULT}/en.md`);
    app.editor.setCursor(0);

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken"),
      ).toHaveLength(2);
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-testid="image-widget"][data-broken-link="missing-image"]',
        ),
      ).toHaveLength(1);
    });

    const reasons = Array.from(
      app.editor.view.contentDOM.querySelectorAll("[data-broken-reason]"),
    ).map((el) => el.getAttribute("data-broken-reason"));
    expect(reasons).toContain("File not found: missing.md");
    expect(reasons).toContain("Heading not found: #nope");
    expect(reasons).toContain("Image not found: pic.png");
  });

  it("handles 500 links with batched IPC and zero IPC per keystroke while typing", async () => {
    seedMockDir(VAULT);
    const lines = ["# 500 Links Stress Test", "", "Typing line: "];
    for (let i = 0; i < 500; i++) {
      if (i % 5 === 0) {
        const p = `${VAULT}/valid-${i}.md`;
        seedMockFile(p, `# Valid ${i}\n`);
        lines.push(`- [link ${i}](valid-${i}.md)`);
      } else {
        lines.push(`- [broken ${i}](missing-${i}.md)`);
      }
    }
    seedMockFile(`${VAULT}/five-hundred.md`, `${lines.join("\n")}\n`);

    app = createKalamosApp(document);
    await app.init();
    resetMockCheckFilesReadableCallCount();
    await app.openDocument(`${VAULT}/five-hundred.md`);
    app.editor.setCursor(0);

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken").length,
      ).toBeGreaterThan(0);
    });

    const callsAfterLoad = getMockCheckFilesReadableCallCount();
    // All visible paths checked in a single batch call (never 500 individual IPCs).
    expect(callsAfterLoad).toBe(1);

    // Simulate 50 rapid keystrokes on the typing line and measure duration.
    const { view } = app.editor;
    const typingLine = view.state.doc.line(3);
    let pos = typingLine.to;
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) {
      view.dispatch({
        changes: { from: pos, to: pos, insert: "a" },
        selection: { anchor: pos + 1 },
        userEvent: "input.type",
      });
      pos += 1;
    }
    const elapsedMs = performance.now() - t0;

    // Wait past typing debounce: zero new IPC calls because no new uncached links were added.
    await new Promise((r) => setTimeout(r, 350));
    expect(getMockCheckFilesReadableCallCount()).toBe(callsAfterLoad);
    // Typing 50 characters in a 500-link document stays well within budget even in jsdom.
    expect(elapsedMs).toBeLessThan(1500);
  });

  it("clears broken link when target file is created inside Kalamos via Save As, and reflects unsaved headings in open tabs", async () => {
    seedMockDir(VAULT);
    seedMockFile(
      `${VAULT}/main.md`,
      "# 主頁\n\n[新檔](created.md) 與 [新錨點](created.md#即時標題)\n",
    );

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(`${VAULT}/main.md`);
    app.editor.setCursor(0);

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-broken-link="missing-file"]',
        ),
      ).toHaveLength(2);
    });

    // Create `created.md` in a new Kalamos tab via Save As (initially without `#即時標題`).
    await app.newTab();
    app.editor.setContent("# 初始標題\n");
    await app.saveDocumentAs(`${VAULT}/created.md`);

    // Switch back to `main.md`: file link is now valid, only cross-file anchor is broken!
    await app.openDocument(`${VAULT}/main.md`);
    app.editor.setCursor(0);
    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-broken-link="missing-file"]',
        ),
      ).toHaveLength(0);
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-broken-link="missing-heading"]',
        ),
      ).toHaveLength(1);
    });

    // Edit `created.md` in its open tab WITHOUT saving to add `## 即時標題`.
    await app.openDocument(`${VAULT}/created.md`);
    app.editor.view.dispatch({
      changes: {
        from: app.editor.view.state.doc.length,
        insert: "\n## 即時標題\n",
      },
    });

    // Switch back to `main.md`: unsaved heading in open tab resolves immediately!
    await app.openDocument(`${VAULT}/main.md`);
    app.editor.setCursor(0);
    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(".k-link-broken"),
      ).toHaveLength(0);
    });
  });

  it("handles Setext headings, self-links, image root folders, and broken image recovery", async () => {
    seedMockDir(VAULT);
    seedMockAssetFile(`${VAULT}/imgroot/pics/found.png`);
    seedMockFile(
      `${VAULT}/self.md`,
      [
        "---",
        "typora-root-url: ./imgroot",
        "---",
        "",
        "舊標題",
        "======",
        "",
        "[自連失效](self.md#新標題)",
        "",
        "![根目錄有效](/pics/found.png)",
        "",
        "![根目錄失效](/pics/later.png)",
        "",
      ].join("\n"),
    );

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(`${VAULT}/self.md`);
    app.editor.setCursor(0);

    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-broken-link="missing-heading"]',
        ),
      ).toHaveLength(1);
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-testid="image-widget"][data-broken-link="missing-image"]',
        ),
      ).toHaveLength(1);
    });

    // Edit Setext heading text from `舊標題` to `新標題` → self-link clears immediately!
    const { view } = app.editor;
    const oldPos = view.state.doc.toString().indexOf("舊標題");
    view.dispatch({
      changes: { from: oldPos, to: oldPos + 3, insert: "新標題" },
    });
    expect(
      view.contentDOM.querySelectorAll('[data-broken-link="missing-heading"]'),
    ).toHaveLength(0);

    // Create `/pics/later.png` and emit fs-changed → image widget recovers from broken fallback!
    seedMockAssetFile(`${VAULT}/imgroot/pics/later.png`);
    await triggerMockFsChanged({
      root: VAULT,
      paths: [`${VAULT}/imgroot/pics/later.png`],
    });
    await vi.waitFor(() => {
      expect(
        app!.editor.view.contentDOM.querySelectorAll(
          '[data-testid="image-widget"][data-broken-link="missing-image"]',
        ),
      ).toHaveLength(0);
    });
  });
});
