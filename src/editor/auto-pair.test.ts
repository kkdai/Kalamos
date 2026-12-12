import { history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  EditorSelection,
  EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getSettings, resetMockState } from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";
import {
  AUTO_PAIR_BRACKETS_MESSAGE,
  AUTO_PAIR_MARKDOWN_MESSAGE,
  autoPairBracketsExtension,
  autoPairMarkdownExtension,
} from "./auto-pair";
import { cjkEmphasisExtension } from "./cjk-emphasis";
import { footnoteExtension } from "./footnotes";
import { frontMatterExtension } from "./front-matter";
import { createMarkdownSupport } from "./markdown-lang";
import { mathMarkdownExtension } from "./math";
import { ensureFullSyntaxTree, forceFullParsing } from "./test-utils";

function mount(
  doc: string,
  cursor: number,
  extensions: Extension[],
  anchor = cursor,
): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  return new EditorView({
    state: ensureFullSyntaxTree(
      EditorState.create({
        doc,
        selection: EditorSelection.single(anchor, cursor),
        extensions: [markdown({ base: markdownLanguage }), ...extensions],
      }),
    ),
    parent,
  });
}

/** Types `text` one character at a time through the input handlers, like real typing. */
function type(view: EditorView, text: string): void {
  for (const ch of Array.from(text)) {
    const { from, to } = view.state.selection.main;
    const insert = () =>
      view.state.update({
        changes: { from, to, insert: ch },
        selection: { anchor: from + ch.length },
        userEvent: "input.type",
      });
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((h) => h(view, from, to, ch, insert));
    if (!handled) view.dispatch(insert());
  }
}

function backspace(view: EditorView): void {
  const event = new KeyboardEvent("keydown", { key: "Backspace", keyCode: 8 });
  if (!runScopeHandlers(view, event, "editor")) {
    const { head } = view.state.selection.main;
    if (head > 0)
      view.dispatch({
        changes: { from: head - 1, to: head },
        selection: { anchor: head - 1 },
      });
  }
}

function docWithCursor(view: EditorView): string {
  const s = view.state;
  const { from, to } = s.selection.main;
  const doc = s.doc.toString();
  return from === to
    ? `${doc.slice(0, from)}|${doc.slice(from)}`
    : `${doc.slice(0, from)}[${doc.slice(from, to)}]${doc.slice(to)}`;
}

describe("ED-09 bracket / quote pairing", () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });

  it("pairs ( [ { \" ' and the full-width pairs", () => {
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
      ['"', '"'],
      ["'", "'"],
      ["「", "」"],
      ["『", "』"],
      ["（", "）"],
      ["【", "】"],
      ["《", "》"],
      ["“", "”"],
      ["‘", "’"],
    ]) {
      view = mount("", 0, [autoPairBracketsExtension]);
      type(view, open);
      expect(docWithCursor(view), open).toBe(`${open}|${close}`);
      view.destroy();
    }
    view = null;
  });

  it("typing the closer skips the auto-inserted one; text in between is kept", () => {
    view = mount("", 0, [autoPairBracketsExtension]);
    type(view, "「你好」");
    expect(docWithCursor(view)).toBe("「你好」|");
    type(view, "(a)");
    expect(docWithCursor(view)).toBe("「你好」(a)|");
  });

  it("Backspace inside an empty pair deletes both", () => {
    view = mount("文字 ", 3, [autoPairBracketsExtension]);
    type(view, "（");
    expect(docWithCursor(view)).toBe("文字 （|）");
    backspace(view);
    expect(docWithCursor(view)).toBe("文字 |");
  });

  it("an apostrophe after a letter is not paired (don't)", () => {
    view = mount("don", 3, [autoPairBracketsExtension]);
    type(view, "'t");
    expect(docWithCursor(view)).toBe("don't|");
  });

  it("does not pair in front of a word; wraps a selection", () => {
    view = mount("word", 0, [autoPairBracketsExtension]);
    type(view, "(");
    expect(docWithCursor(view)).toBe("(|word");
    view.destroy();
    view = mount("選取", 2, [autoPairBracketsExtension], 0);
    type(view, "「");
    expect(view.state.doc.toString()).toBe("「選取」");
  });

  it("without the extension (setting off) nothing is auto-inserted", () => {
    view = mount("", 0, []);
    type(view, "(「\"'[{");
    expect(view.state.doc.toString()).toBe("(「\"'[{");
  });

  it("* _ ` ~ are not paired by the bracket setting", () => {
    view = mount("a ", 2, [autoPairBracketsExtension]);
    type(view, "*_`~");
    expect(view.state.doc.toString()).toBe("a *_`~");
  });
});

describe("ED-09 Markdown symbol pairing (optional)", () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });

  it("pairs * _ ` ~ after a space; ** makes bold; typing the closers skips them", () => {
    view = mount("文字 ", 3, [autoPairMarkdownExtension]);
    type(view, "*");
    expect(docWithCursor(view)).toBe("文字 *|*");
    type(view, "*");
    expect(docWithCursor(view)).toBe("文字 **|**");
    type(view, "粗體**");
    expect(docWithCursor(view)).toBe("文字 **粗體**|");

    for (const sym of ["_", "`"]) {
      view.destroy();
      view = mount("a ", 2, [autoPairMarkdownExtension]);
      type(view, sym);
      expect(docWithCursor(view), sym).toBe(`a ${sym}|${sym}`);
    }
    view.destroy();
    view = mount("a ", 2, [autoPairMarkdownExtension]);
    type(view, "~~");
    expect(docWithCursor(view), "~~").toBe("a ~~|~~");
  });

  it("Backspace inside an empty pair deletes both", () => {
    view = mount("a ", 2, [autoPairMarkdownExtension]);
    type(view, "~~");
    backspace(view);
    expect(docWithCursor(view)).toBe("a |");
  });

  it("no pairing for list markers, intraword symbols or inside code", () => {
    view = mount("", 0, [autoPairMarkdownExtension]);
    type(view, "* 項目");
    expect(view.state.doc.toString()).toBe("* 項目");
    view.destroy();
    view = mount("snake", 5, [autoPairMarkdownExtension]);
    type(view, "_case");
    expect(view.state.doc.toString()).toBe("snake_case");
    view.destroy();
    view = mount("x `code ` y", 8, [autoPairMarkdownExtension]);
    type(view, "*");
    expect(view.state.doc.toString()).toBe("x `code *` y");
  });

  it("wraps a selection", () => {
    view = mount("強調這裡", 4, [autoPairMarkdownExtension], 2);
    type(view, "*");
    expect(docWithCursor(view)).toBe("強調*[這裡]*");
  });

  it("with only the bracket setting on, markdown symbols stay single", () => {
    view = mount("a ", 2, [autoPairBracketsExtension]);
    type(view, "**");
    expect(view.state.doc.toString()).toBe("a **");
  });
});

describe("ED-09 settings in the app", () => {
  let app: KalamosApp | null = null;

  beforeEach(() => {
    resetMockState();
    document.body.innerHTML = `<main id="editor-container"></main><div id="status"></div>`;
  });

  afterEach(() => {
    app?.destroy();
    app = null;
  });

  it("defaults: brackets and markdown on; toggles are live, persisted and announced", async () => {
    app = createKalamosApp(document);
    await app.init();
    const editor = app.editor;
    expect(editor.isAutoPairBrackets()).toBe(true);
    expect(editor.isAutoPairMarkdown()).toBe(true);

    editor.setContent("");
    editor.setCursor(0);
    type(editor.view, "(");
    expect(editor.getContent()).toBe("()");

    editor.setContent("a ");
    editor.setCursor(2);
    type(editor.view, "`");
    expect(editor.getContent()).toBe("a ``");

    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "π",
        code: "KeyP",
        metaKey: true,
        altKey: true,
      }),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.isAutoPairBrackets()).toBe(false);
    expect(app.getStatusText()).toBe(AUTO_PAIR_BRACKETS_MESSAGE(false));
    expect(app.getStatusText()).toBe("自動配對括號：關");
    expect((await getSettings()).autoPairBrackets).toBe(false);
    editor.setContent("");
    editor.setCursor(0);
    type(editor.view, "(");
    expect(editor.getContent()).toBe("(");

    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "∏",
        code: "KeyP",
        metaKey: true,
        altKey: true,
        shiftKey: true,
      }),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.isAutoPairMarkdown()).toBe(false);
    expect(app.getStatusText()).toBe(AUTO_PAIR_MARKDOWN_MESSAGE(false));
    expect(app.getStatusText()).toBe("自動配對 Markdown 符號：關");
    expect((await getSettings()).autoPairMarkdown).toBe(false);
    editor.setContent("a ");
    editor.setCursor(2);
    type(editor.view, "`");
    expect(editor.getContent()).toBe("a `");

    // Restored on the next start.
    app.destroy();
    app = createKalamosApp(document);
    await app.init();
    expect(app.editor.isAutoPairBrackets()).toBe(false);
    expect(app.editor.isAutoPairMarkdown()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// #209: Full Markdown auto-pair specification & seeded property tests
// ---------------------------------------------------------------------------

function mountFull(
  doc: string,
  cursor: number,
  extensions: Extension[] = [autoPairMarkdownExtension],
  anchor = cursor,
): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  return new EditorView({
    state: ensureFullSyntaxTree(
      EditorState.create({
        doc,
        selection: EditorSelection.single(anchor, cursor),
        extensions: [
          history(),
          createMarkdownSupport({
            extensions: [
              mathMarkdownExtension,
              cjkEmphasisExtension,
              frontMatterExtension,
              footnoteExtension,
            ],
          }),
          ...extensions,
        ],
      }),
    ),
    parent,
  });
}

function forwardDelete(view: EditorView): void {
  const event = new KeyboardEvent("keydown", { key: "Delete", keyCode: 46 });
  if (!runScopeHandlers(view, event, "editor")) {
    const { from, to } = view.state.selection.main;
    if (from !== to) {
      view.dispatch({
        changes: { from, to },
        selection: { anchor: from },
        userEvent: "delete.forward",
      });
    } else if (to < view.state.doc.length) {
      view.dispatch({
        changes: { from: to, to: to + 1 },
        selection: { anchor: to },
        userEvent: "delete.forward",
      });
    }
  }
}

function pressEnter(view: EditorView): void {
  const event = new KeyboardEvent("keydown", { key: "Enter", keyCode: 13 });
  if (!runScopeHandlers(view, event, "editor")) {
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: "\n" },
      selection: { anchor: from + 1 },
      userEvent: "input",
    });
  }
}

/** Deterministic PRNG (Mulberry32) for repeatable property tests. */
function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

describe("#209 Markdown auto-pair specification", () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });

  describe("1. Symbols that pair (and those that do not)", () => {
    it("pairs `, *, **, _, ~~ and leaves $ single", () => {
      view = mountFull("a ", 2);
      type(view, "`");
      expect(docWithCursor(view)).toBe("a `|`");
      view.destroy();

      view = mountFull("a ", 2);
      type(view, "*");
      expect(docWithCursor(view)).toBe("a *|*");
      type(view, "*");
      expect(docWithCursor(view)).toBe("a **|**");
      view.destroy();

      view = mountFull("a ", 2);
      type(view, "_");
      expect(docWithCursor(view)).toBe("a _|_");
      view.destroy();

      // Single ~ stays single (GFM strikethrough is ~~, avoids corrupting "10 ~ 20");
      // second ~ pairs to ~~|~~.
      view = mountFull("a ", 2);
      type(view, "~");
      expect(docWithCursor(view)).toBe("a ~|");
      type(view, "~");
      expect(docWithCursor(view)).toBe("a ~~|~~");
      view.destroy();

      // $ is out of scope and must never pair (e.g. "$5").
      view = mountFull("價格 ", 3);
      type(view, "$5");
      expect(docWithCursor(view)).toBe("價格 $5|");
    });

    it("typing ``` at line start leaves ```| (never 4+ or unbalanced backticks) and Enter closes the fence", () => {
      view = mountFull("", 0);
      type(view, "`");
      expect(docWithCursor(view)).toBe("`|`");
      type(view, "`");
      expect(docWithCursor(view)).toBe("``|");
      type(view, "`");
      expect(docWithCursor(view)).toBe("```|");
      type(view, "ts");
      expect(docWithCursor(view)).toBe("```ts|");
      pressEnter(view);
      expect(docWithCursor(view)).toBe("```ts\n|\n```");

      // Cmd+Z after Enter removes only the auto-inserted closing fence.
      undo(view);
      expect(docWithCursor(view)).toBe("```ts\n|");
    });

    it("Enter on a fenced code opening line that already has a closing fence does not insert a second fence", () => {
      view = mountFull("```js\ncode\n```", 5);
      pressEnter(view);
      expect(docWithCursor(view)).toBe("```js\n|\ncode\n```");
    });

    it("typing ** at line start pairs to **|** while single * stays single for list markers", () => {
      view = mountFull("", 0);
      type(view, "* 項目");
      expect(docWithCursor(view)).toBe("* 項目|");
      view.destroy();

      view = mountFull("", 0);
      type(view, "*");
      expect(docWithCursor(view)).toBe("*|");
      type(view, "*");
      expect(docWithCursor(view)).toBe("**|**");
      type(view, "標題**");
      expect(docWithCursor(view)).toBe("**標題**|");
    });

    it("typing *** or ~~~ at line start produces a clean horizontal rule / fence without stray closers", () => {
      view = mountFull("", 0);
      type(view, "***");
      expect(docWithCursor(view)).toBe("***|");
      view.destroy();

      view = mountFull("", 0);
      type(view, "~~~");
      expect(docWithCursor(view)).toBe("~~~|");
    });

    it("typing single ~ in prose (10 ~ 20) leaves no stray tilde", () => {
      view = mountFull("約 10 ", 5);
      type(view, "~ 20");
      expect(docWithCursor(view)).toBe("約 10 ~ 20|");
    });
  });

  describe("2. When NOT to auto-pair", () => {
    it("does not pair right before letters, digits, or CJK characters", () => {
      for (const [doc, sym] of [
        ["code", "`"],
        ["123", "`"],
        ["中文", "`"],
        ["word", "*"],
        ["粗體", "*"],
        ["斜體", "_"],
        ["刪除", "~"],
      ] as const) {
        view = mountFull(doc, 0);
        type(view, sym);
        expect(docWithCursor(view), `${sym} before ${doc}`).toBe(
          `${sym}|${doc}`,
        );
        view.destroy();
      }
      view = null;
    });

    it("does not pair right after letters, digits, or CJK characters", () => {
      for (const [doc, sym] of [
        ["code", "`"],
        ["123", "`"],
        ["中文", "`"],
        ["word", "*"],
        ["粗體", "*"],
        ["snake", "_"],
        ["中文", "_"],
      ] as const) {
        view = mountFull(doc, doc.length);
        type(view, sym);
        expect(docWithCursor(view), `${sym} after ${doc}`).toBe(
          `${doc}${sym}|`,
        );
        view.destroy();
      }
      view = null;
    });

    it("does not pair when there is an unclosed matching symbol earlier on the same line", () => {
      // Unclosed inline code with trailing space: "`code |" + "`" -> "`code `|"
      view = mountFull("`code ", 6);
      type(view, "`");
      expect(docWithCursor(view)).toBe("`code `|");
      view.destroy();

      // Unclosed bold in CJK with punctuation: "**粗。" + "**" -> "**粗。**"
      view = mountFull("**粗。", 4);
      type(view, "*");
      expect(docWithCursor(view)).toBe("**粗。*|");
      type(view, "*");
      expect(docWithCursor(view)).toBe("**粗。**|");
      view.destroy();

      // Unclosed bold in CJK directly after word: "**粗" + "**" -> "**粗**"
      view = mountFull("**粗", 3);
      type(view, "**");
      expect(docWithCursor(view)).toBe("**粗**|");
      view.destroy();

      // Mixed Chinese + paired code + unclosed code: "這是 `ok` 與 `code " + "`"
      const mixedCode = "這是 `ok` 與 `code ";
      view = mountFull(mixedCode, mixedCode.length);
      type(view, "`");
      expect(docWithCursor(view)).toBe(`${mixedCode}\`|`);
      view.destroy();

      // Paired code before cursor DOES allow new auto-pair: "這是 `ok` " + "`"
      const closedCode = "這是 `ok` ";
      view = mountFull(closedCode, closedCode.length);
      type(view, "`");
      expect(docWithCursor(view)).toBe(`${closedCode}\`|\``);
      view.destroy();

      // Bullet list `* ` does NOT count as unclosed `*`: "* 項目 " + "**" -> "* 項目 **|**"
      view = mountFull("* 項目 ", 5);
      type(view, "**");
      expect(docWithCursor(view)).toBe("* 項目 **|**");
      view.destroy();

      // Unclosed strikethrough: "~~舊文 " + "~~" -> "~~舊文 ~~|"
      view = mountFull("~~舊文 ", 5);
      type(view, "~~");
      expect(docWithCursor(view)).toBe("~~舊文 ~~|");
      view.destroy();

      // Intraword snake_case does NOT block a subsequent `_` pair
      view = mountFull("snake_case ", 11);
      type(view, "_");
      expect(docWithCursor(view)).toBe("snake_case _|_");
      view.destroy();

      // Already-closed `**bold**|` + `*` or `_italic_|` + `_` never starts an unbalanced pair
      view = mountFull("**bold**", 8);
      type(view, "*");
      expect(docWithCursor(view)).toBe("**bold***|");
      view.destroy();

      view = mountFull("_italic_", 8);
      type(view, "_");
      expect(docWithCursor(view)).toBe("_italic__|");
      view.destroy();

      // Closed strikethrough followed by space allows a new `~~` pair
      view = mountFull("~~舊文~~ ", 7);
      type(view, "~~");
      expect(docWithCursor(view)).toBe("~~舊文~~ ~~|~~");
    });

    it("does not pair inside fenced code, inline code, math, front matter, link URLs, or HTML", () => {
      const cases: Array<[string, string, number, string]> = [
        ["fenced code", "```js\n \n```", 7, "*"],
        ["inline code", "a `code ` b", 8, "*"],
        ["inline math", "a $x + ()$ b", 8, "_"],
        ["block math", "$$\n \n$$", 4, "*"],
        ["front matter", "---\ntitle: \n---\n", 11, "`"],
        ["link URL non-empty", "[t](https://a.com/ )", 18, "_"],
        ["link URL empty", "[t]()", 4, "`"],
        ["HTML tag", "<span >hi</span>", 6, "`"],
        ["HTML block", "<div>\n  hi \n</div>", 11, "*"],
      ];
      for (const [label, doc, pos, sym] of cases) {
        view = mountFull(doc, pos);
        type(view, sym);
        expect(docWithCursor(view), label).toBe(
          `${doc.slice(0, pos)}${sym}|${doc.slice(pos)}`,
        );
        view.destroy();
      }
      view = null;
    });

    it("does not pair during IME composition", () => {
      view = mountFull("a ", 2);
      Object.defineProperty(view, "composing", {
        value: true,
        configurable: true,
      });
      type(view, "`");
      expect(docWithCursor(view)).toBe("a `|");
    });

    it("wraps a single-line selection (and keeps selection inside)", () => {
      view = mountFull("強調這裡", 4, [autoPairMarkdownExtension], 2);
      type(view, "`");
      expect(docWithCursor(view)).toBe("強調`[這裡]`");
    });
  });

  describe("3. Easy removal & closer tracking", () => {
    it("Cmd+Z immediately after auto-pair removes ONLY the auto-inserted closer; second Cmd+Z removes the typed symbol", () => {
      // Inline code `
      view = mountFull("hello ", 6);
      type(view, "`");
      expect(docWithCursor(view)).toBe("hello `|`");
      undo(view);
      expect(docWithCursor(view)).toBe("hello `|");
      undo(view);
      expect(docWithCursor(view)).toBe("hello |");
      view.destroy();

      // Italic * -> Bold **
      view = mountFull("hello ", 6);
      type(view, "*");
      expect(docWithCursor(view)).toBe("hello *|*");
      type(view, "*");
      expect(docWithCursor(view)).toBe("hello **|**");
      undo(view);
      expect(docWithCursor(view)).toBe("hello **|*");
      undo(view);
      expect(docWithCursor(view)).toBe("hello *|*");
      undo(view);
      expect(docWithCursor(view)).toBe("hello *|");
      undo(view);
      expect(docWithCursor(view)).toBe("hello |");
      view.destroy();

      // Strikethrough ~~
      view = mountFull("hello ", 6);
      type(view, "~");
      expect(docWithCursor(view)).toBe("hello ~|");
      type(view, "~");
      expect(docWithCursor(view)).toBe("hello ~~|~~");
      undo(view);
      expect(docWithCursor(view)).toBe("hello ~~|");
      undo(view);
      expect(docWithCursor(view)).toBe("hello ~|");
      view.destroy();

      // Typing text right before the symbol stays intact across the two undos
      view = mountFull("", 0);
      type(view, "前文 ");
      type(view, "`");
      expect(docWithCursor(view)).toBe("前文 `|`");
      undo(view);
      expect(docWithCursor(view)).toBe("前文 `|");
      undo(view);
      expect(docWithCursor(view)).toBe("前文 |");
    });

    it("Backspace inside an empty auto-pair deletes the whole pair (`|`, **|**, ~~|~~)", () => {
      view = mountFull("a ", 2);
      type(view, "`");
      backspace(view);
      expect(docWithCursor(view)).toBe("a |");
      view.destroy();

      view = mountFull("a ", 2);
      type(view, "**");
      expect(docWithCursor(view)).toBe("a **|**");
      backspace(view);
      expect(docWithCursor(view)).toBe("a |");
      view.destroy();

      view = mountFull("a ", 2);
      type(view, "~~");
      expect(docWithCursor(view)).toBe("a ~~|~~");
      backspace(view);
      expect(docWithCursor(view)).toBe("a |");
    });

    it("Delete removes the auto-inserted closer and it never comes back or stays tracked", () => {
      view = mountFull("a ", 2);
      type(view, "`");
      expect(docWithCursor(view)).toBe("a `|`");
      forwardDelete(view);
      expect(docWithCursor(view)).toBe("a `|");
      // Backspace now deletes only the single remaining backtick
      backspace(view);
      expect(docWithCursor(view)).toBe("a |");
    });

    it("deleting a pre-existing symbol never deletes or restores its partner", () => {
      // Pre-existing empty pair ``
      view = mountFull("a `` b", 3);
      backspace(view);
      expect(docWithCursor(view)).toBe("a |` b");
      view.destroy();

      // Pre-existing ****
      view = mountFull("a **** b", 4);
      backspace(view);
      expect(docWithCursor(view)).toBe("a *|** b");
      view.destroy();

      // Pre-existing `code`
      view = mountFull("a `code` b", 3);
      backspace(view);
      expect(docWithCursor(view)).toBe("a |code` b");
    });

    it("skips only our unedited auto-inserted closer, NEVER pre-existing symbols", () => {
      // Pre-existing `code`: cursor before closing ` must NOT skip it
      view = mountFull("`code`", 5);
      type(view, "`");
      expect(docWithCursor(view)).toBe("`code`|`");
      view.destroy();

      // Auto-inserted closer IS skipped, and once skipped is not skipped again
      view = mountFull("a ", 2);
      type(view, "`code`");
      expect(docWithCursor(view)).toBe("a `code`|");
      // Move left before the closing ` and type ` -> must NOT skip (already consumed)
      view.dispatch({ selection: EditorSelection.cursor(7) });
      type(view, "`");
      expect(docWithCursor(view)).toBe("a `code`|`");
      view.destroy();

      // Deleting the auto-inserted closer drops tracking even if an identical symbol sits after it
      view = mountFull("a ", 2);
      type(view, "`");
      // Insert a literal ` after the auto-inserted closer
      view.dispatch({ changes: { from: 4, insert: "`" } });
      expect(docWithCursor(view)).toBe("a `|``");
      // Delete the auto-inserted closer at pos 3
      forwardDelete(view);
      expect(docWithCursor(view)).toBe("a `|`");
      // Now the ` at pos 3 is the pre-existing/other `, NOT our auto closer:
      // Backspace must delete only 1 char, not both!
      backspace(view);
      expect(docWithCursor(view)).toBe("a |`");
    });

    it("works cleanly alongside autoPairBrackets without interfering", () => {
      view = mountFull("", 0, [
        autoPairBracketsExtension,
        autoPairMarkdownExtension,
      ]);
      type(view, "「`code`」");
      expect(docWithCursor(view)).toBe("「`code`」|");
      type(view, " (**粗體**)");
      expect(docWithCursor(view)).toBe("「`code`」 (**粗體**)|");
      // Backspace inside empty () still deletes both brackets
      type(view, " (");
      expect(docWithCursor(view)).toBe("「`code`」 (**粗體**) (|)");
      backspace(view);
      expect(docWithCursor(view)).toBe("「`code`」 (**粗體**) |");
    });
  });
});

describe("#209 property tests (seeded invariants)", () => {
  const CORPUS = [
    "",
    "hello `code` and **bold** world",
    "這是 `行內程式碼` 與 **粗體** 和 *斜體* 的文章。",
    "- 項目一\n* 項目二\n1. 項目三\n",
    "```js\nconst x = 1;\n```\n\n段落文字",
    "---\ntitle: 筆記\n---\n\n正文 `a`",
    "公式 $a + b$ 與\n$$\nx^2 + y^2\n$$\n結束",
    "[連結](https://example.com/a_b) 與 <span>HTML</span>",
    "~~刪除線~~ 與 snake_case 和 `` 與 ****",
  ];

  const SYMBOLS = ["`", "*", "_", "~"] as const;
  const TEXT_CHARS = ["a", "b", " ", "中", "文", "。", "1", "\n"];

  it("satisfies all 5 invariants across seeded random editing sequences", async () => {
    const { syntaxTree } = await import("@codemirror/language");
    const rng = makeRng(209_2026);
    const violations: string[] = [];

    const isProtected = (state: EditorState, pos: number): boolean => {
      const protectedNames = new Set([
        "InlineCode",
        "FencedCode",
        "CodeBlock",
        "CodeText",
        "InlineMath",
        "BlockMath",
        "FrontMatter",
      ]);
      const tree = syntaxTree(ensureFullSyntaxTree(state));
      // Strictly inside a protected node (not on its outer boundary)
      for (
        let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(
          pos,
          -1,
        );
        n;
        n = n.parent
      ) {
        if (protectedNames.has(n.name) && pos > n.from && pos < n.to) {
          return true;
        }
      }
      return false;
    };

    for (let docIdx = 0; docIdx < CORPUS.length; docIdx++) {
      const initialDoc = CORPUS[docIdx];
      for (let trial = 0; trial < 12; trial++) {
        const startPos = randInt(rng, initialDoc.length + 1);
        const view = mountFull(initialDoc, startPos);
        try {
          for (let step = 0; step < 35; step++) {
            forceFullParsing(view);
            const beforeDoc = view.state.doc.toString();
            const beforePos = view.state.selection.main.head;
            const action = randInt(rng, 6);

            if (action === 0) {
              // Type a Markdown symbol
              const sym = SYMBOLS[randInt(rng, SYMBOLS.length)];
              const protectedBefore = isProtected(view.state, beforePos);
              const expectedPlain =
                beforeDoc.slice(0, beforePos) +
                sym +
                beforeDoc.slice(beforePos);

              type(view, sym);
              const afterDoc = view.state.doc.toString();
              const afterPos = view.state.selection.main.head;
              const delta = afterDoc.length - beforeDoc.length;

              // Invariant 5: inside code, math, front matter -> strictly +1 user char
              if (protectedBefore && afterDoc !== expectedPlain) {
                violations.push(
                  `[Inv5] doc#${docIdx} trial#${trial} step#${step}: typed ${JSON.stringify(sym)} inside protected node at ${beforePos} in ${JSON.stringify(beforeDoc)} -> got ${JSON.stringify(afterDoc)}`,
                );
              }

              // Invariant 4: at most +2 chars, or +3 on ** / ~~ double-delimiter upgrade
              const isDoubleUpgrade =
                (sym === "*" &&
                  beforePos > 0 &&
                  beforeDoc[beforePos - 1] === "*" &&
                  afterDoc ===
                    `${beforeDoc.slice(0, beforePos)}***${beforeDoc.slice(beforePos)}`) ||
                (sym === "~" &&
                  beforePos > 0 &&
                  beforeDoc[beforePos - 1] === "~" &&
                  afterDoc ===
                    `${beforeDoc.slice(0, beforePos)}~~~${beforeDoc.slice(beforePos)}`);
              if (delta > 2 && !isDoubleUpgrade) {
                violations.push(
                  `[Inv4] doc#${docIdx} trial#${trial} step#${step}: typed ${JSON.stringify(sym)} at ${beforePos} increased doc by ${delta}: ${JSON.stringify(beforeDoc)} -> ${JSON.stringify(afterDoc)}`,
                );
              }

              // Invariant 3: if auto-paired (delta >= 2), immediate Cmd+Z equals typing only that symbol
              if (delta >= 2) {
                undo(view);
                const afterUndoDoc = view.state.doc.toString();
                const afterUndoPos = view.state.selection.main.head;
                if (
                  afterUndoDoc !== expectedPlain ||
                  afterUndoPos !== beforePos + 1
                ) {
                  violations.push(
                    `[Inv3] doc#${docIdx} trial#${trial} step#${step}: typed ${JSON.stringify(sym)} at ${beforePos} in ${JSON.stringify(beforeDoc)} -> ${JSON.stringify(afterDoc)}, then Cmd+Z -> ${JSON.stringify(afterUndoDoc)}@${afterUndoPos} (expected ${JSON.stringify(expectedPlain)}@${beforePos + 1})`,
                  );
                }
              }
              void afterPos;
            } else if (action === 1) {
              // Type regular text
              const ch = TEXT_CHARS[randInt(rng, TEXT_CHARS.length)];
              type(view, ch);
            } else if (action === 2) {
              // Backspace — Invariant 1
              backspace(view);
              const afterDoc = view.state.doc.toString();
              if (afterDoc.length > beforeDoc.length) {
                violations.push(
                  `[Inv1-BS] doc#${docIdx} trial#${trial} step#${step}: Backspace grew doc from ${beforeDoc.length} to ${afterDoc.length}`,
                );
              }
              const deleted = beforeDoc.length - afterDoc.length;
              if (deleted > 0) {
                // Verify pure deletion (no inserted chars)
                const afterPos = view.state.selection.main.head;
                const reconstructed =
                  beforeDoc.slice(0, afterPos) +
                  beforeDoc.slice(afterPos + deleted);
                if (reconstructed !== afterDoc) {
                  violations.push(
                    `[Inv1-BS] doc#${docIdx} trial#${trial} step#${step}: Backspace inserted/mutated chars: ${JSON.stringify(beforeDoc)} -> ${JSON.stringify(afterDoc)}`,
                  );
                }
              }
            } else if (action === 3) {
              // Delete — Invariant 1
              forwardDelete(view);
              const afterDoc = view.state.doc.toString();
              if (afterDoc.length > beforeDoc.length) {
                violations.push(
                  `[Inv1-Del] doc#${docIdx} trial#${trial} step#${step}: Delete grew doc from ${beforeDoc.length} to ${afterDoc.length}`,
                );
              }
              const deleted = beforeDoc.length - afterDoc.length;
              if (deleted > 0) {
                const reconstructed =
                  beforeDoc.slice(0, beforePos) +
                  beforeDoc.slice(beforePos + deleted);
                if (reconstructed !== afterDoc) {
                  violations.push(
                    `[Inv1-Del] doc#${docIdx} trial#${trial} step#${step}: Delete inserted/mutated chars: ${JSON.stringify(beforeDoc)} -> ${JSON.stringify(afterDoc)}`,
                  );
                }
              }
            } else if (action === 4) {
              // Cmd+Z
              undo(view);
            } else {
              // Move cursor
              const nextPos = randInt(rng, beforeDoc.length + 1);
              view.dispatch({ selection: EditorSelection.cursor(nextPos) });
            }
          }
        } finally {
          view.destroy();
        }
      }
    }

    // Invariant 2: deleting any pre-existing symbol never deletes or restores its partner
    const existingDocs = [
      "`code`",
      "**bold**",
      "*italic*",
      "_em_",
      "~~strike~~",
      "``",
      "****",
      "這是 `code` 與 **粗體** 的句子。",
    ];
    for (const doc of existingDocs) {
      for (let i = 0; i < doc.length; i++) {
        if (!["`", "*", "_", "~"].includes(doc[i])) continue;
        // Backspace on doc[i] (cursor at i + 1)
        const v1 = mountFull(doc, i + 1);
        try {
          backspace(v1);
          const expected = doc.slice(0, i) + doc.slice(i + 1);
          if (v1.state.doc.toString() !== expected) {
            violations.push(
              `[Inv2-BS] existing ${JSON.stringify(doc)} pos=${i + 1}: got ${JSON.stringify(v1.state.doc.toString())}, expected ${JSON.stringify(expected)}`,
            );
          }
        } finally {
          v1.destroy();
        }
        // Delete on doc[i] (cursor at i)
        const v2 = mountFull(doc, i);
        try {
          forwardDelete(v2);
          const expected = doc.slice(0, i) + doc.slice(i + 1);
          if (v2.state.doc.toString() !== expected) {
            violations.push(
              `[Inv2-Del] existing ${JSON.stringify(doc)} pos=${i}: got ${JSON.stringify(v2.state.doc.toString())}, expected ${JSON.stringify(expected)}`,
            );
          }
        } finally {
          v2.destroy();
        }
      }
    }

    // Invariant 2b: after deleting an auto-inserted closer adjacent to an existing symbol,
    // Backspace must NOT delete the existing symbol as if it were an auto-inserted closer.
    for (const sym of ["`", "*", "_"] as const) {
      const v = mountFull(`a  ${sym}existing${sym}`, 2);
      try {
        type(v, sym); // a <sym>|<sym> <sym>existing<sym>
        // Delete space + auto closer so cursor sits between typed sym and existing sym
        forwardDelete(v); // deletes auto closer
        forwardDelete(v); // deletes space -> a <sym>|<sym>existing<sym>
        const before = v.state.doc.toString();
        const pos = v.state.selection.main.head;
        backspace(v);
        const expected = before.slice(0, pos - 1) + before.slice(pos);
        if (v.state.doc.toString() !== expected) {
          violations.push(
            `[Inv2-StaleCloser] sym=${sym}: Backspace at ${pos} in ${JSON.stringify(before)} got ${JSON.stringify(v.state.doc.toString())}, expected ${JSON.stringify(expected)}`,
          );
        }
      } finally {
        v.destroy();
      }
    }

    // Summarize violations by invariant so failures pinpoint every violated invariant
    const byInv = {
      Inv1: violations.filter((v) => v.startsWith("[Inv1")),
      Inv2: violations.filter((v) => v.startsWith("[Inv2")),
      Inv3: violations.filter((v) => v.startsWith("[Inv3")),
      Inv4: violations.filter((v) => v.startsWith("[Inv4")),
      Inv5: violations.filter((v) => v.startsWith("[Inv5")),
    };
    expect(
      Object.fromEntries(
        Object.entries(byInv)
          .filter(([, list]) => list.length > 0)
          .map(([k, list]) => [k, { count: list.length, sample: list[0] }]),
      ),
    ).toEqual({});
  });
});
