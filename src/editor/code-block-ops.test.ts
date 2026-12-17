import { history, undo } from "@codemirror/commands";
import {
  EditorSelection,
  EditorState,
  type TransactionSpec,
} from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  activeCodeBlock,
  blockCode,
  type CodeBlock,
  contentLineCount,
  copyableCode,
  findCodeBlock,
  lineDiff,
  markDiffSpec,
  selectedContentLines,
  setHighlightSpec,
  setLanguageSpec,
  setTitleSpec,
  titleProblem,
  toggleHighlightSpec,
} from "./code-block-ops";
import {
  lineDiffKind,
  parseInfo,
  serializeInfo,
  supportsDiffMarkers,
} from "./code-info";
import { mulberry32, pick, randomInfoString } from "./code-info-fuzz";
import { createMarkdownSupport } from "./markdown-lang";
import { ensureFullSyntaxTree } from "./test-utils";

function stateOf(doc: string, head = 0, anchor = head): EditorState {
  const s = EditorState.create({
    doc,
    selection: EditorSelection.single(anchor, head),
    extensions: [createMarkdownSupport(), history()],
  });
  return ensureFullSyntaxTree(s);
}

function apply(state: EditorState, spec: TransactionSpec) {
  return ensureFullSyntaxTree(state.update(spec).state);
}

const DOC = "intro\n\n```go\nfunc a() {}\nfunc b() {}\nfunc c() {}\n```\n\nend";

describe("findCodeBlock", () => {
  it("describes the block, its info string and content lines", () => {
    const pos = DOC.indexOf("func b");
    const b = findCodeBlock(stateOf(DOC), pos) as CodeBlock;
    expect(b.rawInfo).toBe("go");
    expect(b.info.lang).toBe("go");
    expect(b.hasClosingFence).toBe(true);
    expect(contentLineCount(b)).toBe(3);
    expect(b.firstContentLine).toBe(4);
    expect(findCodeBlock(stateOf(DOC), 2)).toBeNull();
  });

  it("finds an unclosed block and a block without info", () => {
    const s = stateOf("```\nx\ny");
    const b = activeCodeBlock(stateOf("```\nx\ny", 5)) as CodeBlock;
    expect(b.hasClosingFence).toBe(false);
    expect(b.rawInfo).toBe("");
    expect(contentLineCount(b)).toBe(2);
    expect(s.doc.lines).toBe(3);
  });
});

describe("info string edits", () => {
  const at = DOC.indexOf("func b");

  it("sets, changes and removes the language", () => {
    let s = stateOf("```\nx\n```", 5);
    s = apply(s, setLanguageSpec(s, activeCodeBlock(s)!, "rust")!);
    expect(s.doc.toString()).toBe("```rust\nx\n```");
    s = apply(s, setLanguageSpec(s, activeCodeBlock(s)!, "go")!);
    expect(s.doc.toString()).toBe("```go\nx\n```");
    s = apply(s, setLanguageSpec(s, activeCodeBlock(s)!, "")!);
    expect(s.doc.toString()).toBe("```\nx\n```");
    expect(setLanguageSpec(s, activeCodeBlock(s)!, "")).toBeNull();
  });

  it("adds and removes the title, keeping the rest", () => {
    let s = stateOf(DOC, at);
    s = apply(s, setTitleSpec(s, activeCodeBlock(s)!, 'say "hi".go')!);
    expect(s.doc.line(3).text).toBe('```go title="say \\"hi\\".go"');
    s = apply(s, toggleHighlightSpec(s, activeCodeBlock(s)!, [2])!);
    expect(s.doc.line(3).text).toBe('```go title="say \\"hi\\".go" {2}');
    s = apply(s, setTitleSpec(s, activeCodeBlock(s)!, "  ")!);
    expect(s.doc.line(3).text).toBe("```go {2}");
  });

  it("merges highlighted lines and un-highlights on a second press", () => {
    let s = stateOf(DOC, at);
    for (const n of [1, 2, 3]) {
      s = apply(s, toggleHighlightSpec(s, activeCodeBlock(s)!, [n])!);
    }
    expect(s.doc.line(3).text).toBe("```go {1-3}");
    s = apply(s, toggleHighlightSpec(s, activeCodeBlock(s)!, [2])!);
    expect(s.doc.line(3).text).toBe("```go {1,3}");
    s = apply(s, setHighlightSpec(s, activeCodeBlock(s)!, [])!);
    expect(s.doc.line(3).text).toBe("```go");
  });

  it("rejects a backtick in the file name of a backtick fence instead of rewriting it", () => {
    const s = stateOf(DOC, at);
    const block = activeCodeBlock(s)!;
    expect(titleProblem(block, "a`b")).toBe("backtick");
    expect(setTitleSpec(s, block, "a`b")).toBeNull();
    expect(titleProblem(block, "main.go")).toBeNull();
    const t = stateOf("~~~\nx\n~~~", 5);
    const tb = activeCodeBlock(t)!;
    expect(titleProblem(tb, "a`b")).toBeNull();
    const u = apply(t, setTitleSpec(t, tb, "a`b")!);
    expect(u.doc.line(1).text).toBe('~~~title="a`b"');
  });

  it("works inside a list item", () => {
    const doc = "- item\n\n  ```js\n  a()\n  b()\n  ```\n";
    let s = stateOf(doc, doc.indexOf("a()"));
    s = apply(s, toggleHighlightSpec(s, activeCodeBlock(s)!, [2])!);
    expect(s.doc.line(3).text).toBe("  ```js {2}");
    expect(copyableCode(s, activeCodeBlock(s)!)).toBe("a()\nb()");
  });
});

describe("selected lines", () => {
  it("maps the selection to relative content lines", () => {
    const a = DOC.indexOf("func a");
    const s = stateOf(DOC, DOC.indexOf("func c") + 3, a + 2);
    const b = activeCodeBlock(s)!;
    expect(selectedContentLines(s, b)).toEqual([1, 2, 3]);
  });

  it("does not count a line the selection only reaches the start of", () => {
    const a = DOC.indexOf("func a");
    const s = stateOf(DOC, DOC.indexOf("func c"), a);
    expect(selectedContentLines(s, activeCodeBlock(s)!)).toEqual([1, 2]);
  });

  it("is empty on a fence line", () => {
    const s = stateOf(DOC, DOC.indexOf("```go") + 2);
    expect(selectedContentLines(s, activeCodeBlock(s)!)).toEqual([]);
  });
});

describe("diff marks", () => {
  const doc = "```go\nkeep()\nadd()\ndrop()\n```";
  const start = doc.indexOf("keep");

  it("marks, switches and clears a line with the language's comment", () => {
    let s = stateOf(doc, start);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [2], "add")!);
    expect(s.doc.line(3).text).toBe("add() // [!code ++]");
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [2], "del")!);
    expect(s.doc.line(3).text).toBe("add() // [!code --]");
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [2], "del")!);
    expect(s.doc.line(3).text).toBe("add()");
    expect(s.doc.toString()).toBe(doc);
  });

  it("uses # for python and keeps trailing spaces on a round trip", () => {
    const py = "```python\nx = 1   \n```";
    let s = stateOf(py, 12);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], "add")!);
    expect(s.doc.line(2).text).toBe("x = 1    # [!code ++]");
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], "add")!);
    expect(s.doc.toString()).toBe(py);
  });

  it("marks an empty line without leading space", () => {
    let s = stateOf("```go\n\n```", 6);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], "add")!);
    expect(s.doc.line(2).text).toBe("// [!code ++]");
  });

  it("marks several selected lines at once", () => {
    let s = stateOf(doc, start);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1, 2, 3], "del")!);
    expect(s.doc.toString()).toBe(
      "```go\nkeep() // [!code --]\nadd() // [!code --]\ndrop() // [!code --]\n```",
    );
  });

  it("uses +/- prefixes in a diff block", () => {
    let s = stateOf("```diff\na\nb\n```", 9);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], "add")!);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [2], "del")!);
    expect(s.doc.toString()).toBe("```diff\n+a\n-b\n```");
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], "del")!);
    expect(s.doc.line(2).text).toBe("-a");
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], "del")!);
    expect(s.doc.line(2).text).toBe(" a");
  });

  it("does not write a comment marker into a language without comments (json)", () => {
    expect(supportsDiffMarkers("json")).toBe(false);
    expect(supportsDiffMarkers("JSON")).toBe(false);
    expect(supportsDiffMarkers("go")).toBe(true);
    expect(supportsDiffMarkers("diff")).toBe(true);
    const json = '```json\n{"a": 1}\n```';
    const s = stateOf(json, 9);
    expect(markDiffSpec(s, activeCodeBlock(s)!, [1], "add")).toBeNull();
    expect(markDiffSpec(s, activeCodeBlock(s)!, [1], "del")).toBeNull();
  });

  it("still lets an existing marker be removed in such a language", () => {
    const json = '```json\n{"a": 1} // [!code ++]\n```';
    const s = stateOf(json, 9);
    const next = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [1], null)!);
    expect(next.doc.line(2).text).toBe('{"a": 1}');
  });

  it("reads +/- of a diff block inside a list item with the indent removed, like the editor does", () => {
    const doc = "- item\n\n  ```diff\n  +a\n  -b\n   c\n  ```\n";
    const s = stateOf(doc, doc.indexOf("+a"));
    const block = activeCodeBlock(s)!;
    expect(block.indent).toBe(2);
    expect(lineDiff(s, block, 1)).toBe("add");
    expect(lineDiff(s, block, 2)).toBe("del");
    expect(lineDiff(s, block, 3)).toBeNull();
    for (let rel = 1; rel <= 3; rel++) {
      expect(
        lineDiffKind(s.doc.line(block.openLine + rel).text, "diff", 2),
      ).toBe(lineDiff(s, block, rel));
    }
  });

  it("the copied code never contains a diff marker", () => {
    let s = stateOf(doc, start);
    s = apply(s, markDiffSpec(s, activeCodeBlock(s)!, [2], "add")!);
    expect(copyableCode(s, activeCodeBlock(s)!)).toBe("keep()\nadd()\ndrop()");
  });
});

// ---------------------------------------------------------------------------
// Property tests (fixed seed)
// ---------------------------------------------------------------------------

const CODE_LINES = [
  "func main() {}",
  "  indented()",
  "",
  "x := 1   ",
  "// comment",
  "# hash",
  "a -- b",
  'say("{3}")',
  'title="not info"',
  "中文 line",
  "[!code ++] in the middle",
];

function randomDoc(rnd: () => number): { doc: string; lines: string[] } {
  const n = 1 + Math.floor(rnd() * 8);
  const lines: string[] = [];
  for (let i = 0; i < n; i++) lines.push(pick(rnd, CODE_LINES));
  const info = randomInfoString(rnd).replace(/`/g, "");
  return {
    doc: `before\n\n\`\`\`${info}\n${lines.join("\n")}\n\`\`\`\n\nafter`,
    lines,
  };
}

describe("property: toolbar operations on random blocks", () => {
  it("never change the code, round-trip the info string and undo in one step", () => {
    const rnd = mulberry32(0x224);
    let ran = 0;
    for (let i = 0; i < 400; i++) {
      const { doc } = randomDoc(rnd);
      const probe = stateOf(doc, doc.indexOf("\n```") + 5);
      const first = findCodeBlock(probe, doc.indexOf("\n```") + 5);
      if (!first?.hasClosingFence) continue;

      let state = probe;
      for (let step = 0; step < 6; step++) {
        const block = findCodeBlock(state, state.doc.line(first.openLine).from);
        if (!block) break;
        const before = state.doc.toString();
        const codeBefore = copyableCode(state, block);
        const rawCodeBefore = blockCode(state, block);
        const count = contentLineCount(block);
        const lines = [1 + Math.floor(rnd() * count)];
        if (rnd() < 0.3) lines.push(Math.min(count, lines[0] + 1));

        const kind = Math.floor(rnd() * 5);
        const spec =
          kind === 0
            ? setLanguageSpec(
                state,
                block,
                pick(rnd, ["go", "python", "diff", "", "c++"]),
              )
            : kind === 1
              ? setTitleSpec(
                  state,
                  block,
                  pick(rnd, ["main.go", 'a "b" \\c', "", "x y"]),
                )
              : kind === 2
                ? toggleHighlightSpec(state, block, lines)
                : kind === 3
                  ? setHighlightSpec(state, block, [
                      [lines[0], lines[lines.length - 1]],
                    ])
                  : markDiffSpec(
                      state,
                      block,
                      lines,
                      pick(rnd, ["add", "del", null]),
                    );
        if (!spec) continue;
        ran++;

        const next = apply(state, spec);
        const after = findCodeBlock(next, next.doc.line(first.openLine).from);
        expect(
          after,
          `block lost after op ${kind} on ${JSON.stringify(before)}`,
        ).not.toBeNull();

        // (a) The code is untouched (diff marks only change the marker or a +/- sign).
        if (kind <= 3) {
          expect(blockCode(next, after!)).toBe(rawCodeBefore);
        } else if (!/^diff$/i.test(block.info.lang)) {
          expect(copyableCode(next, after!)).toBe(codeBefore);
        }
        // Text outside the block is untouched.
        expect(next.doc.sliceString(0, block.from)).toBe(
          before.slice(0, block.from),
        );
        expect(next.doc.sliceString(after!.to)).toBe(before.slice(block.to));

        // (b) parse -> write -> parse is stable.
        const reparsed = parseInfo(serializeInfo(after!.info));
        expect(reparsed).toEqual(after!.info);
        expect(parseInfo(after!.rawInfo)).toEqual(after!.info);

        // (c) one Cmd+Z restores the document.
        let undone = next;
        undo({
          state: undone,
          dispatch: (tr) => {
            undone = tr.state;
          },
        });
        expect(undone.doc.toString()).toBe(before);

        state = next;
      }
    }
    expect(ran).toBeGreaterThan(300);
  });
});
