import { describe, expect, it } from "vitest";
import {
  analyzeCode,
  type CodeInfo,
  clampRanges,
  diffMarkerText,
  findDiffMarker,
  formatRanges,
  type LineRange,
  mergeRanges,
  parseInfo,
  parseRangeList,
  serializeInfo,
  stripDiffMarker,
  toggleLines,
} from "./code-info";
import { mulberry32, randomInfoString } from "./code-info-fuzz";

describe("parseInfo", () => {
  it("parses a language only", () => {
    expect(parseInfo("go")).toEqual({
      lang: "go",
      title: null,
      highlight: [],
      file: null,
      lines: null,
      extra: [],
    });
  });

  it("parses title and highlight in any order and with spaces", () => {
    const a = parseInfo('go title="main.go" {3,5-7}');
    const b = parseInfo('go {3, 5-7} title="main.go"');
    expect(a).toEqual(b);
    expect(a.title).toBe("main.go");
    expect(a.highlight).toEqual([
      [3, 3],
      [5, 7],
    ]);
  });

  it("handles a block without a language", () => {
    expect(parseInfo('title="a.txt"').lang).toBe("");
    expect(parseInfo("{2}").lang).toBe("");
    expect(parseInfo("{2}").highlight).toEqual([[2, 2]]);
  });

  it("reads quotes and escapes", () => {
    expect(parseInfo(String.raw`js title="say \"hi\" \\ x"`).title).toBe(
      String.raw`say "hi" \ x`,
    );
    expect(parseInfo("js title='it\\'s'").title).toBe("it's");
    expect(parseInfo('js title="a b  c"').title).toBe("a b  c");
  });

  it("merges ranges", () => {
    expect(parseInfo("js {3,4,5}").highlight).toEqual([[3, 5]]);
    expect(parseInfo("js {5-6,1,2,3-4}").highlight).toEqual([[1, 6]]);
  });

  it("keeps unknown tokens", () => {
    const info = parseInfo('go source="../a b.go" lines="x" {bad} {0} x=1');
    expect(info.lang).toBe("go");
    expect(info.extra).toEqual([
      'source="../a b.go"',
      'lines="x"',
      "{bad}",
      "{0}",
      "x=1",
    ]);
  });

  it("reads file and lines (#225)", () => {
    const info = parseInfo('go file="../a b.go" lines="40-62" {2}');
    expect(info.file).toBe("../a b.go");
    expect(info.lines).toEqual([40, 62]);
    expect(info.highlight).toEqual([[2, 2]]);
    expect(info.extra).toEqual([]);
    expect(parseInfo('go file="a.go" lines="7"').lines).toEqual([7, 7]);
  });

  it("keeps a bad lines value or an empty file as unknown", () => {
    for (const bad of ['lines="0-2"', 'lines="5-2"', 'lines="a"', 'lines=""']) {
      const info = parseInfo(`go file="a.go" ${bad}`);
      expect(info.lines).toBeNull();
      expect(info.extra).toEqual([bad]);
    }
    expect(parseInfo('go file=""').file).toBeNull();
  });

  it("drops empty options", () => {
    expect(parseInfo('go title="" {}')).toEqual({
      lang: "go",
      title: null,
      highlight: [],
      file: null,
      lines: null,
      extra: [],
    });
    expect(parseInfo('title="" {} go').lang).toBe("go");
  });

  it("treats an unterminated quote as one unknown token", () => {
    const info = parseInfo('go title="abc {3}');
    expect(info.title).toBeNull();
    expect(info.highlight).toEqual([]);
    expect(info.extra).toEqual(['title="abc {3}']);
  });

  it("refuses absurd ranges", () => {
    expect(parseRangeList("1-99999999")).toBeNull();
    expect(parseRangeList("5-3")).toBeNull();
    expect(parseRangeList("0")).toBeNull();
    expect(parseRangeList("a")).toBeNull();
  });
});

describe("serializeInfo", () => {
  it("writes the canonical form", () => {
    expect(
      serializeInfo({
        lang: "go",
        title: 'a "b" \\c',
        highlight: [
          [3, 5],
          [7, 7],
        ],
        file: "x y.go",
        lines: [40, 62],
        extra: ["x=1"],
      }),
    ).toBe(
      String.raw`go title="a \"b\" \\c" {3-5,7} file="x y.go" lines="40-62" x=1`,
    );
  });

  it("round-trips fixed examples", () => {
    for (const src of [
      "",
      "go",
      "{2}",
      'title="x"',
      "c++ {1-3}",
      "js title='a' {9,2,3}",
      'title="" {} go',
      '{bad} go title="x"',
      'a=1 b "c" d',
      'go title="a\\',
      "ts {1-2} {4}",
    ]) {
      const once = parseInfo(src);
      expect(parseInfo(serializeInfo(once))).toEqual(once);
    }
  });

  it("round-trips random info strings (seeded)", () => {
    const rnd = mulberry32(0x224);
    for (let i = 0; i < 3000; i++) {
      const src = randomInfoString(rnd);
      const once = parseInfo(src);
      const text = serializeInfo(once);
      expect(parseInfo(text), `${JSON.stringify(src)} -> ${text}`).toEqual(
        once,
      );
      expect(serializeInfo(parseInfo(text))).toBe(text);
    }
  });

  it("round-trips random titles", () => {
    const rnd = mulberry32(7);
    const chars = ['"', "'", "\\", " ", "{", "}", "a", "é", "中", "=", "#"];
    for (let i = 0; i < 500; i++) {
      let title = "";
      const n = 1 + Math.floor(rnd() * 8);
      for (let k = 0; k < n; k++)
        title += chars[Math.floor(rnd() * chars.length)];
      const info: CodeInfo = {
        lang: "go",
        title,
        highlight: [[2, 3]],
        file: title,
        lines: [i + 1, i + 3],
        extra: [],
      };
      expect(parseInfo(serializeInfo(info))).toEqual(info);
    }
  });
});

describe("line ranges", () => {
  it("merges adjacent and overlapping ranges", () => {
    expect(
      mergeRanges([
        [3, 3],
        [4, 4],
        [5, 5],
      ]),
    ).toEqual([[3, 5]]);
    expect(
      mergeRanges([
        [7, 9],
        [1, 2],
        [3, 3],
        [8, 12],
      ]),
    ).toEqual([
      [1, 3],
      [7, 12],
    ]);
    expect(
      formatRanges([
        [3, 3],
        [4, 4],
        [5, 5],
        [9, 9],
      ]),
    ).toBe("3-5,9");
  });

  it("toggles lines on and off", () => {
    let r: LineRange[] = [];
    r = toggleLines(r, [3]);
    r = toggleLines(r, [4]);
    r = toggleLines(r, [5]);
    expect(formatRanges(r)).toBe("3-5");
    r = toggleLines(r, [4]);
    expect(formatRanges(r)).toBe("3,5");
    r = toggleLines(r, [3, 4, 5]);
    expect(formatRanges(r)).toBe("3-5");
    r = toggleLines(r, [3, 4, 5]);
    expect(r).toEqual([]);
  });

  it("clamps to the block length", () => {
    expect(
      clampRanges(
        [
          [2, 99],
          [120, 130],
        ],
        10,
      ),
    ).toEqual([[2, 10]]);
  });
});

describe("diff markers", () => {
  it("finds markers for every comment style", () => {
    expect(findDiffMarker("a(); // [!code ++]")?.kind).toBe("add");
    expect(findDiffMarker("a = 1  # [!code --]")?.kind).toBe("del");
    expect(findDiffMarker("select 1 -- [!code ++]")?.kind).toBe("add");
    expect(findDiffMarker("a{} /* [!code --] */")?.kind).toBe("del");
    expect(findDiffMarker("<p/> <!-- [!code ++] -->")?.kind).toBe("add");
    expect(findDiffMarker("// [!code ++] in the middle")).toBeNull();
  });

  it("strips only the marker", () => {
    expect(stripDiffMarker("a(); // [!code ++]")).toBe("a();");
    expect(stripDiffMarker("a();   // [!code ++]")).toBe("a();  ");
    expect(stripDiffMarker("// [!code ++]")).toBe("");
    expect(stripDiffMarker("plain")).toBe("plain");
  });

  it("uses the comment syntax of the language", () => {
    expect(diffMarkerText("go", "add")).toBe("// [!code ++]");
    expect(diffMarkerText("python", "del")).toBe("# [!code --]");
    expect(diffMarkerText("sql", "add")).toBe("-- [!code ++]");
    expect(diffMarkerText("css", "add")).toBe("/* [!code ++] */");
    expect(diffMarkerText("html", "del")).toBe("<!-- [!code --] -->");
    expect(diffMarkerText("", "add")).toBe("// [!code ++]");
  });

  it("every marker it writes is found and stripped again", () => {
    for (const lang of ["go", "python", "sql", "css", "html", "lisp", ""]) {
      for (const kind of ["add", "del"] as const) {
        const line = `code ${diffMarkerText(lang, kind)}`;
        expect(findDiffMarker(line)?.kind).toBe(kind);
        expect(stripDiffMarker(line)).toBe("code");
      }
    }
  });
});

describe("analyzeCode", () => {
  it("applies highlight, title and diff markers", () => {
    const a = analyzeCode(
      "one\ntwo // [!code ++]\nthree // [!code --]\nfour",
      'go title="x.go" {1,4}',
    );
    expect(a.title).toBe("x.go");
    expect(a.decorated).toBe(true);
    expect(a.lines.map((l) => l.highlight)).toEqual([true, false, false, true]);
    expect(a.lines.map((l) => l.diff)).toEqual([null, "add", "del", null]);
    expect(a.text).toBe("one\ntwo\nthree\nfour");
  });

  it("colours diff blocks by their first character and keeps the text", () => {
    const a = analyzeCode("@@ x\n-old\n+new\n ctx", "diff");
    expect(a.lines.map((l) => l.diff)).toEqual([null, "del", "add", null]);
    expect(a.text).toBe("@@ x\n-old\n+new\n ctx");
    expect(a.decorated).toBe(true);
  });

  it("is not decorated without any option", () => {
    expect(analyzeCode("a\nb", "go").decorated).toBe(false);
    expect(analyzeCode("a\nb", "").decorated).toBe(false);
  });
});
