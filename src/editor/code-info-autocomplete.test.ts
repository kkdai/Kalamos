import { CompletionContext } from "@codemirror/autocomplete";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { codeInfoCompletionSource } from "./code-info-autocomplete";
import { createMarkdownSupport } from "./markdown-lang";
import { ensureFullSyntaxTree } from "./test-utils";

function complete(doc: string, pos = doc.length) {
  const state = ensureFullSyntaxTree(
    EditorState.create({
      doc,
      selection: EditorSelection.cursor(pos),
      extensions: [createMarkdownSupport()],
    }),
  );
  return codeInfoCompletionSource(new CompletionContext(state, pos, false));
}

describe("code block option completion (#224)", () => {
  it("lists title and highlight after the language and a space", () => {
    const r = complete("text\n\n```go ");
    expect(r?.options.map((o) => o.label)).toEqual(['title=""', "{}"]);
    expect(r?.from).toBe("text\n\n```go ".length);
  });

  it("lists them when the fence has no language yet", () => {
    expect(complete("```  ")?.options).toHaveLength(2);
  });

  it("filters by what was typed and replaces it", () => {
    const r = complete("```go ti");
    expect(r?.options.map((o) => o.label)).toEqual(['title=""']);
    expect(r?.from).toBe("```go ".length);
    expect(complete("```go {")?.options.map((o) => o.label)).toEqual(["{}"]);
  });

  it("skips options that are already there", () => {
    expect(complete('```go title="a" ')?.options.map((o) => o.label)).toEqual([
      "{}",
    ]);
    expect(complete("```go {2} ")?.options.map((o) => o.label)).toEqual([
      'title=""',
    ]);
    expect(complete('```go title="a" {2} ')).toBeNull();
  });

  it("stays quiet without a space, inside code, or on other lines", () => {
    expect(complete("```go")).toBeNull();
    expect(complete("```go\nfoo ")).toBeNull();
    expect(complete("text ``` ")).toBeNull();
    expect(complete("plain words ")).toBeNull();
    expect(complete("```go xyz")).toBeNull();
  });

  it("does not open on a closing fence", () => {
    expect(complete("```go\ncode\n``` ")).toBeNull();
  });
});
