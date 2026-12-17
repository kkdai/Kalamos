import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import type { SourceFileResult } from "../ipc";
import { findCodeBlock } from "./code-block-ops";
import { mulberry32, pick } from "./code-info-fuzz";
import {
  compareSnippet,
  parseRangeInput,
  resolveSnippetPath,
  sliceSource,
  snippetCopy,
  snippetFileValue,
  splitSourceLines,
} from "./code-snippet";
import {
  fenceFor,
  insertSnippetSpec,
  replaceSnippetSpec,
  snippetMarkdown,
  updateFromSourceSpec,
} from "./code-snippet-edit";
import {
  codeSnippetHostFacet,
  createSnippetSourceProvider,
  snippetStateOf,
} from "./code-snippet-status";
import { imageDocPathField, setImageDocPathEffect } from "./images";
import { createMarkdownSupport } from "./markdown-lang";
import { ensureFullSyntaxTree } from "./test-utils";

const ok = (content: string): SourceFileResult => ({
  status: "ok",
  content,
  size: content.length,
  mtimeMs: 1,
});

describe("source lines", () => {
  it("splits like an editor: CRLF is one break, a final newline adds no line", () => {
    expect(splitSourceLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitSourceLines("a\r\nb")).toEqual(["a", "b"]);
    expect(splitSourceLines("a\n\nb\n\n")).toEqual(["a", "", "b", ""]);
    expect(splitSourceLines("")).toEqual([]);
    expect(splitSourceLines("\n")).toEqual([""]);
  });

  it("slices a 1-based inclusive range, null outside the file", () => {
    const text = "a\nb\nc\nd\n";
    expect(sliceSource(text, [2, 3])).toBe("b\nc");
    expect(sliceSource(text, [4, 4])).toBe("d");
    expect(sliceSource(text, [4, 5])).toBeNull();
    expect(sliceSource(text, [5, 5])).toBeNull();
    expect(sliceSource(text, null)).toBe("a\nb\nc\nd");
    expect(sliceSource("", null)).toBe("");
    expect(sliceSource("", [1, 1])).toBeNull();
  });
});

describe("parseRangeInput", () => {
  it("reads 40-62, 7 and dash variants", () => {
    expect(parseRangeInput("40-62", 100)).toEqual({
      ok: true,
      range: [40, 62],
    });
    expect(parseRangeInput(" 7 ", 100)).toEqual({ ok: true, range: [7, 7] });
    expect(parseRangeInput("40 – 62", 100)).toEqual({
      ok: true,
      range: [40, 62],
    });
    expect(parseRangeInput("62-40", 100)).toEqual({
      ok: true,
      range: [40, 62],
    });
  });

  it("explains what is wrong", () => {
    expect(parseRangeInput("", 10)).toEqual({ ok: false, reason: "empty" });
    expect(parseRangeInput("a-b", 10)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(parseRangeInput("0-3", 10)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(parseRangeInput("3-11", 10)).toEqual({
      ok: false,
      reason: "out-of-range",
    });
    expect(parseRangeInput("11", 10)).toEqual({
      ok: false,
      reason: "out-of-range",
    });
    expect(parseRangeInput("12-9", 10)).toEqual({
      ok: false,
      reason: "out-of-range",
    });
  });
});

describe("paths", () => {
  it("resolves relative to the document's folder", () => {
    expect(resolveSnippetPath("/w/docs/a.md", "../src/main.go")).toBe(
      "/w/src/main.go",
    );
    expect(resolveSnippetPath("/w/docs/a.md", "./x/y.go")).toBe(
      "/w/docs/x/y.go",
    );
    expect(resolveSnippetPath("C:/w/docs/a.md", "../src/m.go")).toBe(
      "C:/w/src/m.go",
    );
    expect(resolveSnippetPath("C:\\w\\docs\\a.md", "..\\src\\m.go")).toBe(
      "C:/w/src/m.go",
    );
  });

  it("keeps an absolute path and cannot resolve a relative one without a document", () => {
    expect(resolveSnippetPath("/w/a.md", "/etc/x.conf")).toBe("/etc/x.conf");
    expect(resolveSnippetPath("/w/a.md", "D:\\x\\y.c")).toBe("D:/x/y.c");
    expect(resolveSnippetPath(null, "src/a.go")).toBeNull();
    expect(resolveSnippetPath(null, "/src/a.go")).toBe("/src/a.go");
    expect(resolveSnippetPath("/w/a.md", "  ")).toBeNull();
  });

  it("writes a relative path for a saved document and the full path otherwise", () => {
    expect(snippetFileValue("/w/docs/a.md", "/w/src/main.go")).toBe(
      "../src/main.go",
    );
    expect(snippetFileValue("/w/a.md", "/w/main.go")).toBe("main.go");
    expect(snippetFileValue("/w/a.md", "/w/x/y/z.go")).toBe("x/y/z.go");
    expect(snippetFileValue(null, "/w/src/main.go")).toBe("/w/src/main.go");
    // Hardly any shared folder: the full path, not ../../../..
    expect(
      snippetFileValue("/private/tmp/x/work/n.md", "/tmp/x/work/a.go"),
    ).toBe("/tmp/x/work/a.go");
    expect(snippetFileValue("C:/w/a.md", "D:/x/y.go")).toBe("D:/x/y.go");
    expect(snippetFileValue("c:/w/a.md", "C:/w/src/y.go")).toBe("src/y.go");
  });

  it("round-trips: resolving what was written finds the source", () => {
    const rnd = mulberry32(5);
    const dirs = ["w", "docs", "src", "a b", "中文", "x"];
    for (let i = 0; i < 200; i++) {
      const mk = () =>
        Array.from({ length: 1 + Math.floor(rnd() * 4) }, () =>
          pick(rnd, dirs),
        );
      const doc = `/${mk().join("/")}/n.md`;
      const src = `/${mk().join("/")}/s.go`;
      expect(resolveSnippetPath(doc, snippetFileValue(doc, src))).toBe(src);
    }
  });
});

describe("compareSnippet", () => {
  const src = ok("a\nb\nc\nd\n");
  it("is ok when the lines are the same (any line ending)", () => {
    expect(compareSnippet("b\nc", src, [2, 3])).toBe("ok");
    expect(compareSnippet("b\r\nc", src, [2, 3])).toBe("ok");
    expect(compareSnippet("a\nb\nc\nd", src, null)).toBe("ok");
  });

  it("reports changed, out-of-range, missing and unreadable", () => {
    expect(compareSnippet("b\nX", src, [2, 3])).toBe("changed");
    expect(compareSnippet("b\nc ", src, [2, 3])).toBe("changed");
    expect(compareSnippet("d\ne", src, [4, 5])).toBe("out-of-range");
    const none = { size: 0, mtimeMs: 0 };
    expect(compareSnippet("x", { status: "missing", ...none }, [1, 1])).toBe(
      "missing",
    );
    for (const status of ["tooLarge", "binary", "unreadable"] as const) {
      expect(compareSnippet("x", { status, ...none }, [1, 1])).toBe(
        "unreadable",
      );
    }
  });
});

describe("fences", () => {
  it("grows past any fence the code contains", () => {
    expect(fenceFor("a\nb")).toBe("```");
    expect(fenceFor("a\n```\nb")).toBe("````");
    expect(fenceFor("a\n  `````\nb")).toBe("``````");
    expect(fenceFor("    ```\n")).toBe("```");
    expect(fenceFor("~~~\n", "`")).toBe("```");
    expect(fenceFor("~~~\n", "~")).toBe("~~~~");
  });

  it("writes the info string and a safe fence", () => {
    expect(
      snippetMarkdown({
        lang: "go",
        file: "src/a b.go",
        range: [3, 5],
        code: "x\n```\ny",
      }),
    ).toBe('````go file="src/a b.go" lines="3-5"\nx\n```\ny\n````');
    expect(
      snippetMarkdown({ lang: "", file: "a`b.txt", range: [1, 1], code: "x" }),
    ).toBe('~~~file="a`b.txt" lines="1"\nx\n~~~');
  });
});

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

function stateOf(doc: string, head = 0): EditorState {
  return ensureFullSyntaxTree(
    EditorState.create({
      doc,
      selection: EditorSelection.cursor(head),
      extensions: [createMarkdownSupport(), history()],
    }),
  );
}

const PREFIX = "intro\n\n";
const SUFFIX = "\n\nend";

/** The document `intro`, a blank line, the snippet and `end`, with the caret on the blank line. */
function withSnippet(file: string, range: [number, number], source: string) {
  const code = sliceSource(source, range) as string;
  const s0 = stateOf("intro\n\n\n\nend", PREFIX.length);
  const s1 = ensureFullSyntaxTree(
    s0.update(insertSnippetSpec(s0, { lang: "go", file, range, code })).state,
  );
  return s1;
}

function blockOf(state: EditorState) {
  return findCodeBlock(state, PREFIX.length + 2);
}

describe("insertSnippetSpec", () => {
  it("replaces the blank line it is on and keeps the text around it", () => {
    const s = withSnippet("a.go", [2, 3], "l1\nl2\nl3\n");
    expect(s.doc.toString()).toBe(
      `${PREFIX}\`\`\`go file="a.go" lines="2-3"\nl2\nl3\n\`\`\`${SUFFIX}`,
    );
  });

  it("goes below a text line, apart by blank lines", () => {
    const s0 = stateOf("hello", 2);
    const s1 = s0.update(
      insertSnippetSpec(s0, { lang: "", file: "a", range: [1, 1], code: "x" }),
    ).state;
    expect(s1.doc.toString()).toBe('hello\n\n```file="a" lines="1"\nx\n```');
  });
});

describe("updateFromSourceSpec", () => {
  it("replaces the copy with the source's lines and keeps the info", () => {
    const s = withSnippet("a.go", [2, 3], "l1\nl2\nl3\n");
    const block = blockOf(s);
    expect(block?.info.file).toBe("a.go");
    const spec = updateFromSourceSpec(s, block!, ok("l1\nNEW\nl3\nl4\n"));
    expect(spec).not.toBeNull();
    const s2 = ensureFullSyntaxTree(s.update(spec!).state);
    expect(s2.doc.toString()).toBe(
      `${PREFIX}\`\`\`go file="a.go" lines="2-3"\nNEW\nl3\n\`\`\`${SUFFIX}`,
    );
  });

  it("does nothing when the copy already matches, or the lines are gone", () => {
    const s = withSnippet("a.go", [2, 3], "l1\nl2\nl3\n");
    const block = blockOf(s)!;
    expect(updateFromSourceSpec(s, block, ok("l1\nl2\nl3\n"))).toBeNull();
    expect(updateFromSourceSpec(s, block, ok("l1\n"))).toBeNull();
    expect(
      updateFromSourceSpec(s, block, {
        status: "missing",
        size: 0,
        mtimeMs: 0,
      }),
    ).toBeNull();
  });

  it("is one undo step", () => {
    const s = withSnippet("a.go", [1, 2], "a\nb\n");
    const spec = updateFromSourceSpec(s, blockOf(s)!, ok("a\nX\n"))!;
    let after = s.update(spec).state;
    expect(after.doc.toString()).not.toBe(s.doc.toString());
    undo({
      state: after,
      dispatch: (tr) => {
        after = tr.state;
      },
    });
    expect(after.doc.toString()).toBe(s.doc.toString());
  });

  it("widens the fences when the new text holds a fence", () => {
    const s = withSnippet("a.go", [1, 2], "a\nb\n");
    const s2 = ensureFullSyntaxTree(
      s.update(updateFromSourceSpec(s, blockOf(s)!, ok("a\n```\n"))!).state,
    );
    const block = blockOf(s2)!;
    expect(block.hasClosingFence).toBe(true);
    expect(snippetCopy(s2, block)).toBe("a\n```");
    expect(s2.doc.toString()).toContain("````go");
  });

  it("works for a block with no lines (the whole file)", () => {
    const s = stateOf('```go file="a.go"\nold\n```', 4);
    const block = findCodeBlock(s, 4)!;
    const s2 = s.update(updateFromSourceSpec(s, block, ok("x\ny\n"))!).state;
    expect(s2.doc.toString()).toBe('```go file="a.go" lines="1-2"\nx\ny\n```');
  });

  it("fills an empty block and keeps a list item's indentation", () => {
    const s = stateOf('```go file="a.go" lines="1"\n```', 4);
    const s2 = s.update(
      updateFromSourceSpec(s, findCodeBlock(s, 4)!, ok("q\n"))!,
    ).state;
    expect(s2.doc.toString()).toBe('```go file="a.go" lines="1"\nq\n```');
    const li = stateOf(
      '- item\n\n  ```go file="a.go" lines="1"\n  old\n  ```',
      20,
    );
    const blk = findCodeBlock(li, 20)!;
    expect(blk.indent).toBe(2);
    const li2 = li.update(updateFromSourceSpec(li, blk, ok("new\n"))!).state;
    expect(li2.doc.toString()).toBe(
      '- item\n\n  ```go file="a.go" lines="1"\n  new\n  ```',
    );
  });
});

describe("replaceSnippetSpec", () => {
  it("points the block at another file and range in one step", () => {
    const s = withSnippet("a.go", [1, 1], "one\n");
    const spec = replaceSnippetSpec(
      s,
      blockOf(s)!,
      { file: "../b.go", range: [2, 3] },
      ok("x\ny\nz\n"),
    )!;
    const s2 = s.update(spec).state;
    expect(s2.doc.toString()).toBe(
      `${PREFIX}\`\`\`go file="../b.go" lines="2-3"\ny\nz\n\`\`\`${SUFFIX}`,
    );
  });
});

// ---------------------------------------------------------------------------
// The status cache
// ---------------------------------------------------------------------------

describe("snippet source provider", () => {
  it("reads a path once until it is invalidated", async () => {
    let reads = 0;
    const p = createSnippetSourceProvider({
      readSource: async () => {
        reads++;
        return ok(`v${reads}`);
      },
    });
    expect(p.needsLoad("/w/a.go")).toBe(true);
    expect(await p.load(["/w/a.go", "/w/a.go"])).toBe(true);
    expect(reads).toBe(1);
    expect(p.needsLoad("/w/a.go")).toBe(false);
    expect(await p.load(["/w/a.go"])).toBe(false);
    expect(reads).toBe(1);
    let notified = 0;
    p.subscribe(() => notified++);
    p.invalidate();
    expect(notified).toBe(1);
    expect(p.getCached("/w/a.go")?.content).toBe("v1"); // stale, still shown
    expect(p.needsLoad("/w/a.go")).toBe(true);
    expect(await p.load(["/w/a.go"])).toBe(true);
    expect(p.getCached("/w/a.go")?.content).toBe("v2");
    expect((await p.readFresh("/w/a.go")).content).toBe("v3");
  });

  it("derives the status from the cache and never reports what it has not seen", async () => {
    const src = ok("a\nb\nc\n");
    const p = createSnippetSourceProvider({ readSource: async () => src });
    const make = (doc: string) =>
      ensureFullSyntaxTree(
        EditorState.create({
          doc,
          extensions: [
            createMarkdownSupport(),
            imageDocPathField,
            codeSnippetHostFacet.of({ provider: p, reselect: () => {} }),
          ],
        }),
      );
    const base = make('```go file="s.go" lines="2-3"\nb\nc\n```');
    const withPath = ensureFullSyntaxTree(
      base.update({ effects: setImageDocPathEffect.of("/w/n.md") }).state,
    );
    const block = findCodeBlock(withPath, 2)!;
    expect(snippetStateOf(withPath, block)).toBeNull(); // nothing read yet
    await p.load(["/w/s.go"]);
    expect(snippetStateOf(withPath, block)).toEqual({
      status: "ok",
      path: "/w/s.go",
    });
    const changed = make('```go file="s.go" lines="2-3"\nb\nX\n```');
    const changed2 = ensureFullSyntaxTree(
      changed.update({ effects: setImageDocPathEffect.of("/w/n.md") }).state,
    );
    expect(snippetStateOf(changed2, findCodeBlock(changed2, 2)!)?.status).toBe(
      "changed",
    );
    // Not a snippet: nothing.
    const plain = make("```go\nx\n```");
    expect(snippetStateOf(plain, findCodeBlock(plain, 2)!)).toBeNull();
    // An unsaved document cannot resolve a relative path.
    expect(snippetStateOf(base, findCodeBlock(base, 2)!)?.status).toBe(
      "missing",
    );
  });
});

// ---------------------------------------------------------------------------
// Property: insert → the source changes → update
// ---------------------------------------------------------------------------

const LINE_POOL = [
  "",
  "  ",
  "func main() {}",
  "    indented();",
  "\tтаб",
  "中文 注釋",
  "```",
  "````",
  "~~~",
  "   ```go",
  "    ```",
  "`inline`",
  "# heading-like",
  "- list-like",
  "> quote-like",
  "<div>",
  "trailing space ",
  "{3}",
];

function randomSource(rnd: () => number): { text: string; lines: string[] } {
  const n = 1 + Math.floor(rnd() * 30);
  const lines = Array.from({ length: n }, (_, i) =>
    rnd() < 0.5
      ? `line ${i + 1} ${Math.floor(rnd() * 1000)}`
      : pick(rnd, LINE_POOL),
  );
  const eol = rnd() < 0.3 ? "\r\n" : "\n";
  // A last empty line needs its final newline to exist at all.
  const final = rnd() < 0.7 || lines[lines.length - 1] === "" ? eol : "";
  return { text: lines.join(eol) + final, lines };
}

function mutate(rnd: () => number, lines: string[]): string[] {
  const out = [...lines];
  const kind = Math.floor(rnd() * 4);
  if (kind === 0 && out.length > 0) {
    out[Math.floor(rnd() * out.length)] = `edited ${Math.floor(rnd() * 100)}`;
  } else if (kind === 1) {
    out.splice(Math.floor(rnd() * (out.length + 1)), 0, pick(rnd, LINE_POOL));
  } else if (kind === 2 && out.length > 1) {
    out.splice(Math.floor(rnd() * out.length), 1);
  } else {
    out.length = Math.max(1, Math.floor(out.length / 2));
  }
  return out;
}

describe("seeded property: insert, change the source, update", () => {
  it("the copy equals the source's lines after an update; without one the document never changes", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const rnd = mulberry32(seed);
      const first = randomSource(rnd);
      const a = 1 + Math.floor(rnd() * first.lines.length);
      const b = a + Math.floor(rnd() * (first.lines.length - a + 1));
      const range: [number, number] = [a, b];
      const s1 = withSnippet("src/a.go", range, first.text);
      const doc1 = s1.doc.toString();
      const block = blockOf(s1);
      expect(block, `seed ${seed}`).not.toBeNull();
      expect(block?.info.file).toBe("src/a.go");
      expect(block?.info.lines).toEqual(range);
      expect(block?.hasClosingFence, `seed ${seed}`).toBe(true);
      // Inserted copy is exactly the source lines, and the text around is intact.
      const wanted = first.lines.slice(a - 1, b).join("\n");
      expect(snippetCopy(s1, block!), `seed ${seed}`).toBe(wanted);
      expect(
        compareSnippet(snippetCopy(s1, block!), ok(first.text), range),
      ).toBe("ok");
      expect(doc1.startsWith(PREFIX)).toBe(true);
      expect(doc1.endsWith(SUFFIX)).toBe(true);

      // The source changes. Looking (status, building the edit) never touches the document.
      const changedLines = mutate(rnd, first.lines);
      const changed = ok(`${changedLines.join("\n")}\n`);
      const status = compareSnippet(snippetCopy(s1, block!), changed, range);
      const spec = updateFromSourceSpec(s1, block!, changed);
      expect(s1.doc.toString()).toBe(doc1);

      const inRange = range[1] <= changedLines.length;
      if (!inRange) {
        expect(status).toBe("out-of-range");
        expect(spec).toBeNull();
        continue;
      }
      const expected = changedLines.slice(a - 1, b).join("\n");
      if (status === "ok") {
        expect(spec, `seed ${seed}`).toBeNull();
        continue;
      }
      expect(status).toBe("changed");
      expect(spec, `seed ${seed}`).not.toBeNull();
      let s2 = ensureFullSyntaxTree(s1.update(spec!).state);
      const block2 = blockOf(s2)!;
      expect(snippetCopy(s2, block2), `seed ${seed}`).toBe(expected);
      expect(block2.hasClosingFence).toBe(true);
      expect(block2.info.file).toBe("src/a.go");
      expect(block2.info.lines).toEqual(range);
      expect(compareSnippet(snippetCopy(s2, block2), changed, range)).toBe(
        "ok",
      );
      expect(s2.doc.toString().startsWith(PREFIX)).toBe(true);
      expect(s2.doc.toString().endsWith(SUFFIX)).toBe(true);
      // One ⌘Z brings the old document back byte for byte.
      undo({
        state: s2,
        dispatch: (tr) => {
          s2 = tr.state;
        },
      });
      expect(s2.doc.toString(), `seed ${seed}`).toBe(doc1);
    }
  });
});
