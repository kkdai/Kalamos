import {
  acceptCompletion,
  CompletionContext,
  currentCompletions,
  startCompletion,
} from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetMockState, seedMockDir, seedMockFile } from "../ipc";
import { createKalamosApp } from "../main";
import { prepareCandidates } from "../quick-open/fuzzy";
import { emojiExtension } from "./emoji";
import { frontMatterExtension } from "./front-matter";
import { imageDocPathField, setImageDocPathEffect } from "./images";
import {
  computeRelativePath,
  encodeMarkdownLinkPath,
  isExcludedLinkContext,
  type LinkAutocompleteProvider,
  linkAutocompleteExtension,
  linkAutocompleteProviderFacet,
  linkCompletionSource,
  MAX_LINK_OPTIONS,
  matchLinkContext,
  parentDirOf,
  parseMarkdownHeadings,
  searchHeadingAnchors,
  searchLinkFiles,
} from "./link-autocomplete";
import {
  copyHeadingBookmark,
  parseRelativeMarkdownLink,
  resolveRelativeMarkdownPath,
} from "./lists";
import { mathMarkdownExtension } from "./math";
import { ensureFullSyntaxTree } from "./test-utils";

function makeState(
  doc: string,
  options?: {
    cursor?: number;
    docPath?: string | null;
    provider?: LinkAutocompleteProvider;
  },
): EditorState {
  const cursor = options?.cursor ?? doc.length;
  let state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [
      markdown({
        base: markdownLanguage,
        extensions: [mathMarkdownExtension, frontMatterExtension],
      }),
      imageDocPathField,
      ...(options?.provider
        ? [linkAutocompleteProviderFacet.of(options.provider)]
        : []),
    ],
  });
  if (options?.docPath !== undefined) {
    state = state.update({
      effects: setImageDocPathEffect.of(options.docPath),
    }).state;
  }
  return ensureFullSyntaxTree(state);
}

async function runComplete(
  doc: string,
  options?: {
    cursor?: number;
    docPath?: string | null;
    provider?: LinkAutocompleteProvider;
  },
) {
  const cursor = options?.cursor ?? doc.length;
  const state = makeState(doc, options);
  return linkCompletionSource(new CompletionContext(state, cursor, false));
}

function makeStaticProvider(
  root: string | null,
  paths: readonly string[],
  files?: Record<string, string>,
): LinkAutocompleteProvider {
  const candidates = prepareCandidates(paths, root);
  return {
    getFolderCandidates: () => ({ root, candidates }),
    getFileHeadings: (targetPath) => {
      const content = files?.[targetPath];
      return content !== undefined ? parseMarkdownHeadings(content) : null;
    },
  };
}

describe("#180 path computation and encoding", () => {
  it("computes POSIX relative paths for same-dir, subdir, parent, and sibling folders", () => {
    expect(
      computeRelativePath(
        "/tmp/kalamos-test/vault/index.md",
        "/tmp/kalamos-test/vault/notes.md",
      ),
    ).toBe("notes.md");

    expect(
      computeRelativePath(
        "/tmp/kalamos-test/vault/index.md",
        "/tmp/kalamos-test/vault/guides/shortcuts.md",
      ),
    ).toBe("guides/shortcuts.md");

    expect(
      computeRelativePath(
        "/tmp/kalamos-test/vault/guides/shortcuts.md",
        "/tmp/kalamos-test/vault/index.md",
      ),
    ).toBe("../index.md");

    expect(
      computeRelativePath(
        "/tmp/kalamos-test/vault/guides/sub/a.md",
        "/tmp/kalamos-test/vault/notes/b.md",
      ),
    ).toBe("../../notes/b.md");

    expect(computeRelativePath("/a.md", "/b.md")).toBe("b.md");
  });

  it("computes Windows drive and UNC relative paths with forward slashes", () => {
    expect(
      computeRelativePath(
        "C:\\Users\\Evan\\vault\\guides\\a.md",
        "c:\\Users\\Evan\\vault\\notes\\b.md",
      ),
    ).toBe("../notes/b.md");

    expect(computeRelativePath("C:/a.md", "C:/sub/b.md")).toBe("sub/b.md");

    // Different drives cannot form a relative path.
    expect(computeRelativePath("C:/vault/a.md", "D:/vault/b.md")).toBeNull();

    expect(
      computeRelativePath(
        "//server/share/docs/sub/a.md",
        "//SERVER/SHARE/docs/b.md",
      ),
    ).toBe("../b.md");

    expect(
      computeRelativePath("//server/share1/a.md", "//server/share2/b.md"),
    ).toBeNull();
  });

  it("parentDirOf handles POSIX, Windows drive, and root paths", () => {
    expect(parentDirOf("/tmp/kalamos-test/a.md")).toBe("/tmp/kalamos-test");
    expect(parentDirOf("/a.md")).toBe("/");
    expect(parentDirOf("C:/Docs/a.md")).toBe("C:/Docs");
    expect(parentDirOf("C:/a.md")).toBe("C:/");
  });

  it("encodeMarkdownLinkPath round-trips through parseRelativeMarkdownLink and resolveRelativeMarkdownPath", () => {
    const base = "/tmp/kalamos-test/vault/guides/curr.md";
    const cases = [
      "/tmp/kalamos-test/vault/notes/plain.md",
      "/tmp/kalamos-test/vault/notes/中文筆記.md",
      "/tmp/kalamos-test/vault/notes/my note (1).md",
      "/tmp/kalamos-test/vault/notes/100% done #2?v=1.md",
      "/tmp/kalamos-test/vault/notes/a<b.md",
      "/tmp/kalamos-test/vault/notes/evan's note.md",
    ];
    for (const target of cases) {
      const rel = computeRelativePath(base, target);
      expect(rel).not.toBeNull();
      const encoded = encodeMarkdownLinkPath(rel!);
      expect(encoded).not.toContain("\\");
      expect(encoded).not.toMatch(/\s/);
      const parsed = parseRelativeMarkdownLink(encoded);
      expect(parsed, encoded).not.toBeNull();
      expect(resolveRelativeMarkdownPath(base, encoded)).toBe(target);
    }
    // Readable CJK and plain ASCII paths stay unencoded.
    expect(encodeMarkdownLinkPath("../notes/中文筆記.md")).toBe(
      "../notes/中文筆記.md",
    );
    expect(encodeMarkdownLinkPath("my note (1).md")).toBe(
      "my%20note%20%281%29.md",
    );
  });
});

describe("#180 context detection and exclusions", () => {
  it("matches file, heading, and cross-file heading contexts", () => {
    const mFile = matchLinkContext(makeState("[看這篇]("), "[看這篇](".length);
    expect(mFile?.kind).toBe("file");
    expect(mFile?.query).toBe("");

    const mAutoPair = matchLinkContext(
      makeState("[看這篇](no)"),
      "[看這篇](no".length,
    );
    expect(mAutoPair?.kind).toBe("file");
    expect(mAutoPair?.query).toBe("no");

    const mHeading = matchLinkContext(
      makeState("[跳到](#設計)"),
      "[跳到](#設計".length,
    );
    expect(mHeading?.kind).toBe("heading");
    expect(mHeading?.query).toBe("設計");

    const mCross = matchLinkContext(
      makeState("[跳到](../notes/a.md#sec)"),
      "[跳到](../notes/a.md#sec".length,
    );
    expect(mCross?.kind).toBe("cross-heading");
    if (mCross?.kind === "cross-heading") {
      expect(mCross.targetRawPath).toBe("../notes/a.md");
      expect(mCross.query).toBe("sec");
    }

    // Escaped `!` before `[` is a normal link, not an image.
    expect(
      matchLinkContext(makeState("\\![link]("), "\\![link](".length)?.kind,
    ).toBe("file");

    // Apostrophe in filename (not preceded by space) is allowed.
    expect(
      matchLinkContext(makeState("[link](evan's"), "[link](evan's".length)
        ?.kind,
    ).toBe("file");

    // Inline code inside link text is allowed (even number of backticks).
    const codeInText = "[`code`](";
    const st = makeState(codeInText);
    const m = matchLinkContext(st, codeInText.length);
    expect(m?.kind).toBe("file");
    expect(isExcludedLinkContext(st, m!.openParen)).toBe(false);
  });

  it("rejects images, closed links, explicit URL schemes, titles, and non-md cross-file anchors", () => {
    const nonMatches = [
      "![alt](",
      "![alt](#",
      "![alt](other.md#",
      "plain (text",
      "[a](b.md) after",
      "[a](https://example.com/",
      "[a](http://test",
      "[a](mailto:user@example.com",
      '[a](notes.md "title',
      "[a](notes.md 'title",
      "[a](photo.png#",
      "[a](<done.md> extra",
      "[a]\\(",
    ];
    for (const doc of nonMatches) {
      expect(matchLinkContext(makeState(doc), doc.length), doc).toBeNull();
    }
  });

  it("is excluded in fenced code, indented code, inline code, math, HTML, and front matter", async () => {
    const provider = makeStaticProvider("/tmp/kalamos-test", [
      "/tmp/kalamos-test/a.md",
      "/tmp/kalamos-test/b.md",
    ]);
    const excludedDocs: Array<[string, number?]> = [
      ["```\n[a](", undefined],
      ["    [a](", undefined],
      ["`[a](", undefined],
      ["`[a](#`", "`[a](#".length],
      ["$$\n[a](#", undefined],
      ["$x + [a](#$", "$x + [a](#".length],
      ["---\ntitle: [a](", undefined],
      ["---\ntitle: [a](\n---", "---\ntitle: [a](".length],
      ["<div>[a](", undefined],
      ["<!-- [a](", undefined],
    ];
    for (const [doc, cursor] of excludedDocs) {
      const res = await runComplete(doc, {
        cursor,
        docPath: "/tmp/kalamos-test/a.md",
        provider,
      });
      expect(res, doc).toBeNull();
    }
  });
});

describe("#180 file and heading ranking, slug parity, and large-folder performance", () => {
  it("excludes current file, ranks same-directory siblings first on empty query, and fuzzy-matches queries", () => {
    const root = "/tmp/kalamos-test/vault";
    const paths = [
      `${root}/guides/alpha.md`,
      `${root}/guides/beta.md`,
      `${root}/notes/gamma.md`,
      `${root}/index.md`,
    ];
    const candidates = prepareCandidates(paths, root);
    const current = `${root}/guides/alpha.md`;

    const emptyRes = searchLinkFiles(candidates, current, "", root);
    expect(emptyRes.map((r) => r.relPath)).toEqual([
      "beta.md",
      "../notes/gamma.md",
      "../index.md",
    ]);

    const fuzzyRes = searchLinkFiles(candidates, current, "gam", root);
    expect(fuzzyRes[0]?.relPath).toBe("../notes/gamma.md");

    const parentRes = searchLinkFiles(candidates, current, "../", root);
    expect(parentRes.map((r) => r.relPath)).toEqual([
      "../notes/gamma.md",
      "../index.md",
    ]);

    const parentQueryRes = searchLinkFiles(candidates, current, "../ind", root);
    expect(parentQueryRes[0]?.relPath).toBe("../index.md");
  });

  it("handles 5,000 files smoothly and caps output at MAX_LINK_OPTIONS", () => {
    const root = "/tmp/kalamos-test/big";
    const paths: string[] = [];
    for (let i = 0; i < 5000; i++) {
      paths.push(`${root}/dir-${i % 50}/note-${i}.md`);
    }
    const candidates = prepareCandidates(paths, root);
    const current = `${root}/dir-0/note-0.md`;

    const t0 = performance.now();
    const emptyRes = searchLinkFiles(candidates, current, "", root);
    const fuzzyRes = searchLinkFiles(candidates, current, "note-4999", root);
    const elapsed = performance.now() - t0;

    expect(emptyRes.length).toBe(MAX_LINK_OPTIONS);
    expect(emptyRes[0]?.relPath).not.toBe("note-0.md");
    expect(fuzzyRes[0]?.relPath).toBe("../dir-49/note-4999.md");
    expect(elapsed).toBeLessThan(200);
  });

  it("produces heading slugs identical to copyHeadingBookmark (CJK, punctuation, duplicates, Setext)", () => {
    const doc = [
      "# 第一章：簡介",
      "",
      "## 第二章 設計",
      "",
      "## `code` 與 **粗體**",
      "",
      "## 重複標題",
      "",
      "## 重複標題",
      "",
      "Setext 標題",
      "---",
      "",
      "[跳到](#",
    ].join("\n");

    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
      state: makeState(doc),
      parent,
    });
    try {
      const headings = parseMarkdownHeadings(doc);
      // Compare every heading slug against copyHeadingBookmark.
      for (const h of headings) {
        view.dispatch({ selection: EditorSelection.cursor(h.contentFrom) });
        const bookmark = copyHeadingBookmark(view);
        expect(bookmark).toBe(`[${h.text}](#${h.slug})`);
      }

      expect(headings.map((h) => h.slug)).toEqual([
        "第一章簡介",
        "第二章-設計",
        "code-與-粗體",
        "重複標題",
        "重複標題-1",
        "setext-標題",
      ]);

      // Fuzzy match by heading text and by slug.
      const byText = searchHeadingAnchors(headings, "設計");
      expect(byText[0]?.heading.slug).toBe("第二章-設計");

      const bySlug = searchHeadingAnchors(headings, "重複標題-1");
      expect(bySlug[0]?.heading.slug).toBe("重複標題-1");
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

describe("#180 editor integration, Tab/Enter acceptance, IME guard, and app wiring", () => {
  let view: EditorView | null = null;

  afterEach(() => {
    view?.destroy();
    view = null;
  });

  it("blocks completion while IME is composing", async () => {
    const provider = makeStaticProvider("/tmp/kalamos-test", [
      "/tmp/kalamos-test/a.md",
      "/tmp/kalamos-test/b.md",
    ]);
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      state: makeState("[看這篇](#", {
        docPath: "/tmp/kalamos-test/a.md",
        provider,
      }),
      parent,
    });
    const fakeComposingView = Object.create(view, {
      composing: { value: true },
    }) as EditorView;
    const res = await linkCompletionSource(
      new CompletionContext(
        view.state,
        view.state.doc.length,
        false,
        fakeComposingView,
      ),
    );
    expect(res).toBeNull();
  });

  it("accepts file and heading completions via Tab and Enter", async () => {
    const provider = makeStaticProvider(
      "/tmp/kalamos-test",
      ["/tmp/kalamos-test/a.md", "/tmp/kalamos-test/notes.md"],
      { "/tmp/kalamos-test/notes.md": "# 目標標題\n\n## 詳細說明\n" },
    );
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    let state = EditorState.create({
      doc: "[看這篇](",
      selection: EditorSelection.cursor("[看這篇](".length),
      extensions: [
        markdown({ base: markdownLanguage }),
        imageDocPathField,
        linkAutocompleteProviderFacet.of(provider),
        linkAutocompleteExtension,
        emojiExtension,
      ],
    });
    state = ensureFullSyntaxTree(
      state.update({
        effects: setImageDocPathEffect.of("/tmp/kalamos-test/a.md"),
      }).state,
    );
    view = new EditorView({ state, parent });

    startCompletion(view);
    for (
      let i = 0;
      i < 40 && currentCompletions(view.state).length === 0;
      i++
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(currentCompletions(view.state)[0]?.label).toBe("notes.md");

    // Wait past CodeMirror's interactionDelay (75ms) before accepting.
    await new Promise((r) => setTimeout(r, 90));
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("[看這篇](notes.md");

    // Now type `#` for cross-file heading anchor completion.
    view.dispatch({
      changes: { from: view.state.doc.length, insert: "#" },
      selection: { anchor: view.state.doc.length + 1 },
      userEvent: "input.type",
    });
    startCompletion(view);
    for (
      let i = 0;
      i < 40 && currentCompletions(view.state).length === 0;
      i++
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(currentCompletions(view.state).map((c) => c.detail)).toEqual([
      "#目標標題",
      "#詳細說明",
    ]);
    await new Promise((r) => setTimeout(r, 90));
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("[看這篇](notes.md#目標標題");
  });

  it("untitled document offers heading anchors only (no file links)", async () => {
    const provider = makeStaticProvider("/tmp/kalamos-test", [
      "/tmp/kalamos-test/notes.md",
    ]);
    const fileRes = await runComplete("# 標題\n\n[看](", {
      docPath: null,
      provider,
    });
    expect(fileRes).toBeNull();

    const headingRes = await runComplete("# 標題\n\n[跳](#", {
      docPath: null,
      provider,
    });
    expect(headingRes?.options.map((o) => o.apply)).toEqual(["#標題"]);
  });

  it("falls back to current file's parent folder when no sidebar folder is open, and opens inserted links in app", async () => {
    resetMockState();
    seedMockDir("/tmp/kalamos-test/lone");
    seedMockFile("/tmp/kalamos-test/lone/curr.md", "# 目前文件\n\n[看這篇](");
    seedMockFile(
      "/tmp/kalamos-test/lone/my note.md",
      "# 目標筆記\n\n## 第二章 設計\n",
    );

    document.body.innerHTML = `<main id="editor-container"></main><div id="status"></div>`;
    const app = createKalamosApp(document);
    await app.init();
    try {
      await app.openDocument("/tmp/kalamos-test/lone/curr.md");
      const v = app.editor.view;
      app.editor.setCursor(v.state.doc.length);
      startCompletion(v);
      for (let i = 0; i < 50 && currentCompletions(v.state).length === 0; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const fileOpts = currentCompletions(v.state);
      expect(fileOpts.map((o) => o.label)).toEqual(["my note.md"]);
      expect(fileOpts[0]?.apply).toBe("my%20note.md");

      // Insert complete link `[看這篇](my%20note.md#第二章-設計)` and Cmd+Click it.
      app.editor.setContent("# 目前文件\n\n[看這篇](my%20note.md#第二章-設計)");
      const linkPos = app.editor.getContent().indexOf("看這篇") + 1;
      app.editor.setCursor(linkPos);
      v.contentDOM.dispatchEvent(
        new MouseEvent("click", { bubbles: true, metaKey: true }),
      );
      await vi.waitFor(() => {
        expect(app.getCurrentPath()).toBe("/tmp/kalamos-test/lone/my note.md");
      });
      const activeLine = v.state.doc.lineAt(v.state.selection.main.head);
      expect(activeLine.text).toBe("## 第二章 設計");
    } finally {
      app.destroy();
    }
  });
});
