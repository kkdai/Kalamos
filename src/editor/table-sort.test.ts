import { history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  type ColumnSortKind,
  compareSortCells,
  detectColumnSortKind,
  getActiveTableCell,
  parseSortDate,
  parseSortNumber,
  runTableAction,
  type SortDirection,
  sortColumn,
  tableActionResult,
} from "./table-ops";
import {
  closeTableContextMenu,
  openTableContextMenu,
  TABLE_ACTION_LABELS,
  tableToolbarExtension,
} from "./table-toolbar";
import {
  extractCellPlainText,
  type ParsedTable,
  parseTableFromLines,
} from "./tables";
import { ensureFullSyntaxTree } from "./test-utils";

/** #217: table column sorting — spec tests & fixed-seed property tests. */

function parse(md: string, base = 0): ParsedTable {
  let offset = base;
  const lines = md.split("\n").map((text, i) => {
    const from = offset;
    offset += text.length + 1;
    return { text, from, to: from + text.length, lineNumber: i + 1 };
  });
  const t = parseTableFromLines(lines);
  if (!t) throw new Error(`not a table:\n${md}`);
  return t;
}

function bodyCells(md: string, col: number): string[] {
  return parse(md).bodyRows.map((r) => r.cells[col].text);
}

function bodyLines(md: string): string[] {
  return md.split("\n").slice(2);
}

/** Deterministic PRNG (mulberry32) for fixed-seed property tests. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

afterEach(() => {
  initUiLocale(DEFAULT_UI_LOCALE);
  closeTableContextMenu();
  document.body.replaceChildren();
});

describe("#217 cell plain-text extraction", () => {
  it("strips inline markdown formatting, unescapes \\|, and treats <br> as space", () => {
    expect(extractCellPlainText("**1,234**")).toBe("1,234");
    expect(extractCellPlainText("*italic* and ~~strike~~")).toBe(
      "italic and strike",
    );
    expect(extractCellPlainText("`inline code`")).toBe("inline code");
    expect(extractCellPlainText("[Kalamos](https://example.com)")).toBe(
      "Kalamos",
    );
    expect(extractCellPlainText("[**2024-01-05**](https://example.com)")).toBe(
      "2024-01-05",
    );
    expect(extractCellPlainText("a \\| b")).toBe("a | b");
    expect(extractCellPlainText("foo<br>bar")).toBe("foo bar");
    expect(extractCellPlainText("foo<br/>bar<BR />baz")).toBe("foo bar baz");
    expect(extractCellPlainText("<br>")).toBe("");
    expect(extractCellPlainText("  <br/>  ")).toBe("");
    expect(extractCellPlainText("<br>**10**")).toBe("10");
    expect(extractCellPlainText("`<br>`")).toBe("<br>");
    expect(extractCellPlainText("&lt;br&gt;")).toBe("<br>");
    expect(extractCellPlainText("")).toBe("");
  });
});

describe("#217 value parsers and column type detection", () => {
  it("parses numbers with thousands commas, negatives, decimals, and %", () => {
    expect(parseSortNumber("0")).toBe(0);
    expect(parseSortNumber("-0")).toBe(0);
    expect(parseSortNumber("-42")).toBe(-42);
    expect(parseSortNumber("−12.5")).toBe(-12.5);
    expect(parseSortNumber("+3.14")).toBe(3.14);
    expect(parseSortNumber("1,234")).toBe(1234);
    expect(parseSortNumber("-1,234,567.89")).toBe(-1234567.89);
    expect(parseSortNumber("50%")).toBe(0.5);
    expect(parseSortNumber("-12.5%")).toBe(-0.125);
    expect(parseSortNumber("1,000%")).toBe(10);
    expect(parseSortNumber(".5")).toBe(0.5);

    expect(parseSortNumber("")).toBeNull();
    expect(parseSortNumber("%")).toBeNull();
    expect(parseSortNumber("1,2")).toBeNull();
    expect(parseSortNumber("1.2.3")).toBeNull();
    expect(parseSortNumber("2024-01-01")).toBeNull();
    expect(parseSortNumber("100px")).toBeNull();
    expect(parseSortNumber("第2章")).toBeNull();
  });

  it("parses dates in YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD with optional time", () => {
    const d1 = parseSortDate("2024-01-05");
    const d2 = parseSortDate("2024/01/05");
    const d3 = parseSortDate("2024.01.05");
    expect(d1).not.toBeNull();
    expect(d1).toBe(d2);
    expect(d1).toBe(d3);

    expect(parseSortDate("2024/1/5")).toBe(d1);
    expect(parseSortDate("2024-01-05 09:30")).toBeGreaterThan(d1!);
    expect(parseSortDate("2024-01-05 09:30:45")).toBeGreaterThan(
      parseSortDate("2024-01-05 09:30")!,
    );
    expect(parseSortDate("2024-01-05T14:30:00+08:00")).toBe(
      parseSortDate("2024-01-05T06:30:00Z"),
    );
    expect(parseSortDate("2024-02-29")).not.toBeNull();

    expect(parseSortDate("2023-02-29")).toBeNull();
    expect(parseSortDate("2024-13-01")).toBeNull();
    expect(parseSortDate("2024-04-31")).toBeNull();
    expect(parseSortDate("2024-01/05")).toBeNull();
    expect(parseSortDate("2024-01-05 25:00")).toBeNull();
    expect(parseSortDate("2024-01")).toBeNull();
    expect(parseSortDate("not a date")).toBeNull();
  });

  it("detects column kind from non-empty plain texts", () => {
    expect(detectColumnSortKind(["10", "", "-2.5", "1,000%"])).toBe("number");
    expect(
      detectColumnSortKind([
        "2024-01-05",
        "",
        "2024/02/01 09:30",
        "2023.12.31",
      ]),
    ).toBe("date");
    expect(detectColumnSortKind(["10", "abc"])).toBe("text");
    expect(detectColumnSortKind(["2024-01-05", "TBD"])).toBe("text");
    expect(detectColumnSortKind(["", ""])).toBe("text");
  });
});

describe("#217 unit & spec sorting cases", () => {
  it("sorts numbers (thousands commas, negatives, decimals, percentages) numerically", () => {
    const md = [
      "| 項目 | 數值 |",
      "| --- | ---: |",
      "| a | 1,000 |",
      "| b | -20 |",
      "| c | 2.5 |",
      "| d | -1,500.5 |",
      "| e | 100 |",
    ].join("\n");
    const asc = sortColumn(parse(md), { row: 0, col: 1 }, "asc")!;
    expect(bodyCells(asc.markdown!, 1)).toEqual([
      "-1,500.5",
      "-20",
      "2.5",
      "100",
      "1,000",
    ]);
    const desc = sortColumn(parse(md), { row: 0, col: 1 }, "desc")!;
    expect(bodyCells(desc.markdown!, 1)).toEqual([
      "1,000",
      "100",
      "2.5",
      "-20",
      "-1,500.5",
    ]);

    const pct = [
      "| k | rate |",
      "| - | -: |",
      "| a | 100% |",
      "| b | 5% |",
      "| c | -12.5% |",
      "| d | 50.5% |",
    ].join("\n");
    const pctAsc = sortColumn(parse(pct), { row: 1, col: 1 }, "asc")!;
    expect(bodyCells(pctAsc.markdown!, 1)).toEqual([
      "-12.5%",
      "5%",
      "50.5%",
      "100%",
    ]);
  });

  it("sorts dates across -, /, . separators and optional times", () => {
    const md = [
      "| 事件 | 時間 |",
      "| --- | --- |",
      "| d | 2024/10/2 |",
      "| b | 2024-01-05 14:30 |",
      "| a | 2024.01.05 |",
      "| c | 2024/1/5 09:00 |",
      "| e | 2023-12-31 23:59:59 |",
    ].join("\n");
    const asc = sortColumn(parse(md), { row: 0, col: 1 }, "asc")!;
    expect(bodyCells(asc.markdown!, 0)).toEqual(["e", "a", "c", "b", "d"]);
    const desc = sortColumn(parse(md), { row: 0, col: 1 }, "desc")!;
    expect(bodyCells(desc.markdown!, 0)).toEqual(["d", "b", "c", "a", "e"]);
  });

  it("sorts Chinese using zh-Hant rules and numeric collation (第2章 before 第10章)", () => {
    const chapters = [
      "| 章節 | 頁數 |",
      "| --- | --- |",
      "| 第10章 | 100 |",
      "| 第2章 | 20 |",
      "| 第1章 | 1 |",
    ].join("\n");
    const asc = sortColumn(
      parse(chapters),
      { row: 0, col: 0 },
      "asc",
      "zh-TW",
    )!;
    expect(bodyCells(asc.markdown!, 0)).toEqual(["第1章", "第2章", "第10章"]);

    const chinese = [
      "| 字詞 |",
      "| --- |",
      "| 蘋果 |",
      "| 三 |",
      "| 一 |",
      "| 香蕉 |",
      "| 甲 |",
    ].join("\n");
    const zhAsc = sortColumn(
      parse(chinese),
      { row: 0, col: 0 },
      "asc",
      "zh-TW",
    )!;
    const expectedZh = ["蘋果", "三", "一", "香蕉", "甲"].sort(
      new Intl.Collator("zh-Hant", { numeric: true }).compare,
    );
    expect(bodyCells(zhAsc.markdown!, 0)).toEqual(expectedZh);
  });

  it("sorts mixed Chinese and English according to UI locale with numeric collation", () => {
    const md = [
      "| Title |",
      "| --- |",
      "| item 10 |",
      "| item 2 |",
      "| Beta |",
      "| alpha |",
      "| 第10章 |",
      "| 第2章 |",
    ].join("\n");
    const enAsc = sortColumn(parse(md), { row: 0, col: 0 }, "asc", "en")!;
    const expectedEn = [
      "item 10",
      "item 2",
      "Beta",
      "alpha",
      "第10章",
      "第2章",
    ].sort(new Intl.Collator("en", { numeric: true }).compare);
    expect(bodyCells(enAsc.markdown!, 0)).toEqual(expectedEn);

    const zhAsc = sortColumn(parse(md), { row: 0, col: 0 }, "asc", "zh-TW")!;
    const expectedZh = [
      "item 10",
      "item 2",
      "Beta",
      "alpha",
      "第10章",
      "第2章",
    ].sort(new Intl.Collator("zh-Hant", { numeric: true }).compare);
    expect(bodyCells(zhAsc.markdown!, 0)).toEqual(expectedZh);
  });

  it("always places empty cells (including <br>-only cells) last in both asc and desc", () => {
    const md = [
      "| id | val |",
      "| --- | --- |",
      "| e1 |  |",
      "| a | 20 |",
      "| e2 | <br> |",
      "| b | 5 |",
      "| e3 |   |",
      "| c | 100 |",
    ].join("\n");
    const asc = sortColumn(parse(md), { row: 0, col: 1 }, "asc")!;
    expect(bodyCells(asc.markdown!, 0)).toEqual([
      "b",
      "a",
      "c",
      "e1",
      "e2",
      "e3",
    ]);
    const desc = sortColumn(parse(md), { row: 0, col: 1 }, "desc")!;
    expect(bodyCells(desc.markdown!, 0)).toEqual([
      "c",
      "a",
      "b",
      "e1",
      "e2",
      "e3",
    ]);
  });

  it("is stable for equal keys in both asc and desc", () => {
    const md = [
      "| label | score |",
      "| --- | --- |",
      "| first-10 | 10 |",
      "| only-20 | 20 |",
      "| second-10 | 10.0 |",
      "| third-10 | **10** |",
      "| only-5 | 5 |",
    ].join("\n");
    const asc = sortColumn(parse(md), { row: 0, col: 1 }, "asc")!;
    expect(bodyCells(asc.markdown!, 0)).toEqual([
      "only-5",
      "first-10",
      "second-10",
      "third-10",
      "only-20",
    ]);
    const desc = sortColumn(parse(md), { row: 0, col: 1 }, "desc")!;
    expect(bodyCells(desc.markdown!, 0)).toEqual([
      "only-20",
      "first-10",
      "second-10",
      "third-10",
      "only-5",
    ]);
  });

  it("compares stripped plain text for formatted cells and keeps raw lines byte-for-byte intact", () => {
    const rows = [
      "| **[Beta](https://b.test)** | `20` | keep \\| pipe<br>line2 |",
      "| `alpha` | **3** | *italic* \\| end |",
      "| ~~Gamma~~ | [100](https://c.test) | plain<br/>break |",
    ];
    const md = ["| Name | Num | Notes |", "|:---|---:|:---:|", ...rows].join(
      "\n",
    );

    const byName = sortColumn(parse(md), { row: 1, col: 0 }, "asc", "en")!;
    expect(byName.markdown!.split("\n")).toEqual([
      "| Name | Num | Notes |",
      "|:---|---:|:---:|",
      rows[1],
      rows[0],
      rows[2],
    ]);

    const byNum = sortColumn(parse(md), { row: 1, col: 1 }, "asc", "en")!;
    expect(byNum.markdown!.split("\n")).toEqual([
      "| Name | Num | Notes |",
      "|:---|---:|:---:|",
      rows[1],
      rows[0],
      rows[2],
    ]);
  });

  it("handles cells containing \\| and <br> during comparison while preserving every character", () => {
    const rows = [
      "| a \\| z | x<br>20 |",
      "| a \\| b | x<br>2 |",
      "| a \\| m | x 10 |",
    ];
    const md = ["| Col1 | Col2 |", "| --- | --- |", ...rows].join("\n");

    const byCol1 = sortColumn(parse(md), { row: 0, col: 0 }, "asc", "en")!;
    expect(bodyLines(byCol1.markdown!)).toEqual([rows[1], rows[2], rows[0]]);

    const byCol2 = sortColumn(parse(md), { row: 0, col: 1 }, "asc", "en")!;
    expect(bodyLines(byCol2.markdown!)).toEqual([rows[1], rows[2], rows[0]]);
  });

  it("returns null for header-only tables (no body rows)", () => {
    const headerOnly = "| A | B |\n| --- | --- |";
    expect(sortColumn(parse(headerOnly), { row: 0, col: 0 }, "asc")).toBeNull();
    expect(
      sortColumn(parse(headerOnly), { row: 0, col: 1 }, "desc"),
    ).toBeNull();
    expect(
      tableActionResult("sortAsc", {
        table: parse(headerOnly),
        row: 0,
        col: 0,
      }),
    ).toBeNull();
  });

  it("handles CJK emphasis, short rows, and overflow rows without losing characters", () => {
    const rows = [
      "| 這是**第10章** | 20 |",
      "| 這是**第2章** |",
      "| 這是**第1章** | 5 | overflow |",
    ];
    const md = ["| 標題 | 數值 |", "| --- | ---: |", ...rows].join("\n");

    const byTitle = sortColumn(parse(md), { row: 0, col: 0 }, "asc", "zh-TW")!;
    expect(bodyLines(byTitle.markdown!)).toEqual([rows[2], rows[1], rows[0]]);

    // Short row has empty col 1, so it sorts last in both asc and desc.
    const byNumAsc = sortColumn(parse(md), { row: 0, col: 1 }, "asc", "zh-TW")!;
    expect(bodyLines(byNumAsc.markdown!)).toEqual([rows[2], rows[0], rows[1]]);
    const byNumDesc = sortColumn(
      parse(md),
      { row: 0, col: 1 },
      "desc",
      "zh-TW",
    )!;
    expect(bodyLines(byNumDesc.markdown!)).toEqual([rows[0], rows[2], rows[1]]);
  });

  it("uses the active UI locale automatically via tableActionResult", () => {
    const md = ["| 字 |", "| --- |", "| 蘋果 |", "| 香蕉 |"].join("\n");
    initUiLocale("zh-TW");
    const zh = tableActionResult("sortAsc", {
      table: parse(md),
      row: 0,
      col: 0,
    })!;
    expect(bodyCells(zh.markdown!, 0)).toEqual(["香蕉", "蘋果"]);

    initUiLocale("en");
    const en = tableActionResult("sortAsc", {
      table: parse(md),
      row: 0,
      col: 0,
    })!;
    expect(bodyCells(en.markdown!, 0)).toEqual(["蘋果", "香蕉"]);
  });
});

describe("#217 editor transaction, single-step undo, cursor column, and UI controls", () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });

  function mount(doc: string, cursor: number): EditorView {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const state = ensureFullSyntaxTree(
      EditorState.create({
        doc,
        selection: EditorSelection.cursor(cursor),
        extensions: [
          history(),
          markdown({ base: markdownLanguage, addKeymap: false }),
          tableToolbarExtension,
        ],
      }),
    );
    view = new EditorView({ parent, state });
    return view;
  }

  it("sorts in one transaction, keeps cursor in the same column, and undoes completely with one undo()", () => {
    const table = [
      "| Name | Score |",
      "| --- | ---: |",
      "| Charlie | 30 |",
      "| Alice | 100 |",
      "| Bob | 5 |",
    ].join("\n");
    const doc = `before\n\n${table}\n\nafter`;
    mount(doc, doc.indexOf("30"));

    expect(getActiveTableCell(view!.state)).toMatchObject({ row: 1, col: 1 });
    expect(runTableAction(view!, "sortAsc")).toBe(true);
    expect(getActiveTableCell(view!.state)).toMatchObject({ col: 1 });
    expect(bodyCells(view!.state.doc.toString().split("\n\n")[1], 1)).toEqual([
      "5",
      "30",
      "100",
    ]);

    // Surrounding document untouched.
    expect(view!.state.doc.toString().startsWith("before\n\n|")).toBe(true);
    expect(view!.state.doc.toString().endsWith("|\n\nafter")).toBe(true);

    // One Cmd+Z restores the exact original table.
    expect(undo(view!)).toBe(true);
    expect(view!.state.doc.toString()).toBe(doc);
  });

  it("isolates consecutive sorts so one undo steps back one sort at a time", () => {
    const table = [
      "| k | v |",
      "| - | - |",
      "| b | 2 |",
      "| a | 1 |",
      "| c | 3 |",
    ].join("\n");
    mount(table, table.indexOf("2"));
    expect(runTableAction(view!, "sortAsc")).toBe(true);
    const afterAsc = view!.state.doc.toString();
    expect(runTableAction(view!, "sortDesc")).toBe(true);
    expect(view!.state.doc.toString()).not.toBe(afterAsc);

    expect(undo(view!)).toBe(true);
    expect(view!.state.doc.toString()).toBe(afterAsc);
    expect(undo(view!)).toBe(true);
    expect(view!.state.doc.toString()).toBe(table);
  });

  it("exposes sortAsc / sortDesc in toolbar and context menu, disabled for header-only tables", () => {
    expect(TABLE_ACTION_LABELS.sortAsc).toBe("editor.table.sortColumnAsc");
    expect(TABLE_ACTION_LABELS.sortDesc).toBe("editor.table.sortColumnDesc");

    const headerOnly = "| A | B |\n| --- | --- |";
    mount(headerOnly, headerOnly.indexOf("A"));
    const target0 = getActiveTableCell(view!.state)!;
    const menu0 = openTableContextMenu(view!, target0, 10, 10);
    expect(
      menu0.querySelector<HTMLButtonElement>('[data-action="sortAsc"]')
        ?.disabled,
    ).toBe(true);
    expect(
      menu0.querySelector<HTMLButtonElement>('[data-action="sortDesc"]')
        ?.disabled,
    ).toBe(true);
    closeTableContextMenu();
    view!.destroy();

    const withRows = "| A | B |\n| --- | --- |\n| 2 | x |\n| 1 | y |";
    mount(withRows, withRows.indexOf("A"));
    const target1 = getActiveTableCell(view!.state)!;
    const menu1 = openTableContextMenu(view!, target1, 10, 10);
    const ascItem = menu1.querySelector<HTMLButtonElement>(
      '[data-action="sortAsc"]',
    )!;
    const descItem = menu1.querySelector<HTMLButtonElement>(
      '[data-action="sortDesc"]',
    )!;
    expect(ascItem.disabled).toBe(false);
    expect(descItem.disabled).toBe(false);
    ascItem.click();
    expect(bodyCells(view!.state.doc.toString(), 0)).toEqual(["1", "2"]);
  });
});

describe("#217 property tests (fixed seed)", () => {
  const SEED = 0x217_c0de;

  function wrapFormat(rng: () => number, core: string): string {
    if (!core) return pick(rng, ["", " ", "<br>", "<br/>"]);
    const style = Math.floor(rng() * 8);
    switch (style) {
      case 0:
        return core;
      case 1:
        return `**${core}**`;
      case 2:
        return `*${core}*`;
      case 3:
        return `\`${core}\``;
      case 4:
        return `[${core}](https://example.test/x)`;
      case 5:
        return `~~${core}~~`;
      case 6:
        return `[**${core}**](https://example.test/y)`;
      default:
        return core;
    }
  }

  function genNumericCell(rng: () => number): string {
    if (rng() < 0.2) return pick(rng, ["", "  ", "<br>"]);
    const sign = rng() < 0.35 ? "-" : "";
    const intPart = Math.floor(rng() * 10000);
    let raw = rng() < 0.4 ? intPart.toLocaleString("en-US") : String(intPart);
    if (rng() < 0.35) raw += `.${Math.floor(rng() * 100)}`;
    if (rng() < 0.25) raw += "%";
    return wrapFormat(rng, `${sign}${raw}`);
  }

  function genDateCell(rng: () => number): string {
    if (rng() < 0.2) return pick(rng, ["", "<br>"]);
    const y = 2020 + Math.floor(rng() * 6);
    const m = 1 + Math.floor(rng() * 12);
    const maxDay = [
      31,
      y % 4 === 0 ? 29 : 28,
      31,
      30,
      31,
      30,
      31,
      31,
      30,
      31,
      30,
      31,
    ][m - 1];
    const d = 1 + Math.floor(rng() * maxDay);
    const sep = pick(rng, ["-", "/", "."]);
    const pad = (n: number) =>
      rng() < 0.7 ? String(n).padStart(2, "0") : String(n);
    let s = `${y}${sep}${pad(m)}${sep}${pad(d)}`;
    if (rng() < 0.45) {
      const hh = String(Math.floor(rng() * 24)).padStart(2, "0");
      const mm = String(Math.floor(rng() * 60)).padStart(2, "0");
      const tSep = pick(rng, [" ", "T"]);
      s += `${tSep}${hh}:${mm}`;
      if (rng() < 0.5) {
        const ss = String(Math.floor(rng() * 60)).padStart(2, "0");
        s += `:${ss}`;
      }
    }
    return wrapFormat(rng, s);
  }

  function genMixedTextCell(rng: () => number): string {
    if (rng() < 0.2) return pick(rng, ["", " ", "<br>"]);
    const pool = [
      "蘋果",
      "香蕉",
      "一",
      "二",
      "三",
      "甲",
      "乙",
      "丙",
      "第1章",
      "第2章",
      "第10章",
      "第12章",
      "alpha",
      "Alpha",
      "beta",
      "Item 2",
      "Item 10",
      "a \\| b",
      "c \\| d",
      "foo<br>bar",
      "foo<br/>baz",
      "100",
      "20",
      "2024-01-01",
    ];
    return wrapFormat(rng, pick(rng, pool));
  }

  function genTable(
    rng: () => number,
    colCount: number,
    rowCount: number,
  ): string {
    const colModes = Array.from({ length: colCount }, () =>
      pick(rng, ["num", "date", "text"] as const),
    );
    const header = `| ${Array.from({ length: colCount }, (_, i) => `Col ${i + 1}`).join(" | ")} |`;
    const delim = `| ${Array.from({ length: colCount }, () =>
      pick(rng, ["---", ":---", ":---:", "---:"]),
    ).join(" | ")} |`;
    const rows = Array.from({ length: rowCount }, () => {
      const cells = colModes.map((mode) =>
        mode === "num"
          ? genNumericCell(rng)
          : mode === "date"
            ? genDateCell(rng)
            : genMixedTextCell(rng),
      );
      // Randomly vary spacing around pipes to ensure raw lines stay byte-for-byte intact.
      const pad = rng() < 0.5 ? " " : "  ";
      return `|${pad}${cells.join(`${pad}|${pad}`)}${pad}|`;
    });
    return [header, delim, ...rows].join("\n");
  }

  function multiset(lines: string[]): Map<string, number> {
    const m = new Map<string, number>();
    for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  }

  function assertInvariants(
    md: string,
    col: number,
    locale: "zh-TW" | "en",
  ): void {
    const original = parse(md);
    const origLines = md.split("\n");
    const origHeader = origLines[0];
    const origDelim = origLines[1];
    const origBody = origLines.slice(2);
    const origMulti = multiset(origBody);

    const kind: ColumnSortKind = detectColumnSortKind(
      original.bodyRows.map((r) => extractCellPlainText(r.cells[col].text)),
    );

    const checkDir = (dir: SortDirection): string => {
      const res = sortColumn(original, { row: 0, col }, dir, locale)!;
      expect(res).not.toBeNull();
      const outLines = res.markdown!.split("\n");

      // (c) Header and delimiter rows are byte-for-byte unchanged.
      expect(outLines[0]).toBe(origHeader);
      expect(outLines[1]).toBe(origDelim);

      // (a) Body rows are a permutation with identical multiset and unchanged raw lines.
      const outBody = outLines.slice(2);
      expect(outBody.length).toBe(origBody.length);
      expect(multiset(outBody)).toEqual(origMulti);

      // (b) Every adjacent pair satisfies the comparison rule (and empties are last).
      const sortedTable = parse(res.markdown!);
      const keys = sortedTable.bodyRows.map((r) =>
        extractCellPlainText(r.cells[col].text),
      );
      for (let i = 0; i < keys.length - 1; i++) {
        expect(
          compareSortCells(keys[i], keys[i + 1], kind, dir, locale),
        ).toBeLessThanOrEqual(0);
      }

      // Empty cells are strictly at the end.
      const firstEmpty = keys.indexOf("");
      if (firstEmpty !== -1) {
        for (let i = firstEmpty; i < keys.length; i++) {
          expect(keys[i]).toBe("");
        }
      }

      return res.markdown!;
    };

    const ascMd = checkDir("asc");
    const descMd = checkDir("desc");

    // (d) Sorting asc then desc equals sorting desc directly (empties stay last).
    const ascThenDesc = sortColumn(
      parse(ascMd),
      { row: 0, col },
      "desc",
      locale,
    )!;
    expect(ascThenDesc.markdown).toBe(descMd);
  }

  it("satisfies invariants (a), (b), (c), (d) across 80 random tables for both zh-TW and en", () => {
    const rng = mulberry32(SEED);
    for (let t = 0; t < 80; t++) {
      const colCount = 1 + Math.floor(rng() * 4);
      const rowCount = 1 + Math.floor(rng() * 14);
      const md = genTable(rng, colCount, rowCount);
      for (let col = 0; col < colCount; col++) {
        assertInvariants(md, col, "zh-TW");
        assertInvariants(md, col, "en");
      }
    }
  });
});
