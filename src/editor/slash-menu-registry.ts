/**
 * #226: Single-source-of-truth registry, bilingual fuzzy search, and option
 * renderers for the `/` insert menu.
 *
 * Loaded lazily on the first `/` trigger so icons, keyword tables, and CSS
 * stay out of the startup bundle chunk. Every entry dispatches an `actionId`
 * shared with `src/menu/menu-dispatch.ts` (`menuCommands` in `src/main.ts`),
 * so adding a new insertable structure only requires adding one entry here.
 */
import "./slash-menu.css";

import {
  type Completion,
  type CompletionResult,
  closeCompletion,
} from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { type MessageKey, t } from "../i18n";
import { actionShortcut, type MenuPlatform } from "../menu/menu-dispatch";
import { fuzzyScoreText } from "../quick-open/fuzzy";
import { insertFencedBlock, type ReplaceRange } from "./paragraph-commands";

export type SlashIconName =
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "quote"
  | "table"
  | "codeBlock"
  | "mathBlock"
  | "mermaid"
  | "horizontalRule"
  | "footnote"
  | "image"
  | "template";

export interface SlashMenuItemDef {
  /** Stable unique identifier. */
  readonly id: string;
  /** Shared menu-dispatch action ID (`menuCommands` in `src/main.ts`). */
  readonly actionId: string;
  /** Icon rendered on the left of the row. */
  readonly icon: SlashIconName;
  /** i18n key for the item's display name. */
  readonly labelKey: MessageKey;
  /** i18n key for the one-line description. */
  readonly descriptionKey: MessageKey;
  /**
   * Bilingual (zh-TW & en) search keywords and common shorthands.
   * Always searched regardless of the active UI locale.
   */
  readonly keywords: readonly string[];
}

/**
 * Registry of all `/` insert menu items in default display order.
 * Future features (e.g. code snippets, callouts) only need to append an entry
 * here and register the matching `actionId` in `menuCommands`.
 */
export const SLASH_MENU_ITEMS: readonly SlashMenuItemDef[] = [
  {
    id: "heading1",
    actionId: "para.heading1",
    icon: "heading1",
    labelKey: "slashMenu.heading1.label",
    descriptionKey: "slashMenu.heading1.desc",
    keywords: [
      "標題 1",
      "標題1",
      "大標題",
      "一級標題",
      "heading 1",
      "heading1",
      "h1",
      "title",
      "#",
    ],
  },
  {
    id: "heading2",
    actionId: "para.heading2",
    icon: "heading2",
    labelKey: "slashMenu.heading2.label",
    descriptionKey: "slashMenu.heading2.desc",
    keywords: [
      "標題 2",
      "標題2",
      "中標題",
      "二級標題",
      "heading 2",
      "heading2",
      "h2",
      "subtitle",
      "##",
    ],
  },
  {
    id: "heading3",
    actionId: "para.heading3",
    icon: "heading3",
    labelKey: "slashMenu.heading3.label",
    descriptionKey: "slashMenu.heading3.desc",
    keywords: [
      "標題 3",
      "標題3",
      "小標題",
      "三級標題",
      "heading 3",
      "heading3",
      "h3",
      "###",
    ],
  },
  {
    id: "bulletList",
    actionId: "para.bulletList",
    icon: "bulletList",
    labelKey: "slashMenu.bulletList.label",
    descriptionKey: "slashMenu.bulletList.desc",
    keywords: [
      "條列",
      "條列清單",
      "無序清單",
      "項目清單",
      "清單",
      "bullet",
      "bulleted list",
      "unordered list",
      "list",
      "ul",
      "-",
    ],
  },
  {
    id: "orderedList",
    actionId: "para.orderedList",
    icon: "orderedList",
    labelKey: "slashMenu.orderedList.label",
    descriptionKey: "slashMenu.orderedList.desc",
    keywords: [
      "編號",
      "編號清單",
      "有序清單",
      "數字清單",
      "清單",
      "ordered",
      "ordered list",
      "numbered list",
      "number",
      "ol",
      "1.",
    ],
  },
  {
    id: "taskList",
    actionId: "para.taskList",
    icon: "taskList",
    labelKey: "slashMenu.taskList.label",
    descriptionKey: "slashMenu.taskList.desc",
    keywords: [
      "任務",
      "任務清單",
      "待辦",
      "待辦事項",
      "核取方塊",
      "清單",
      "task",
      "task list",
      "todo",
      "checkbox",
      "checklist",
      "[]",
    ],
  },
  {
    id: "quote",
    actionId: "para.quote",
    icon: "quote",
    labelKey: "slashMenu.quote.label",
    descriptionKey: "slashMenu.quote.desc",
    keywords: [
      "引言",
      "引用",
      "引文",
      "blockquote",
      "block quote",
      "quote",
      "bq",
      ">",
    ],
  },
  {
    id: "table",
    actionId: "para.table",
    icon: "table",
    labelKey: "slashMenu.table.label",
    descriptionKey: "slashMenu.table.desc",
    keywords: ["表格", "插入表格", "資料表", "table", "tbl", "grid"],
  },
  {
    id: "codeBlock",
    actionId: "para.codeBlock",
    icon: "codeBlock",
    labelKey: "slashMenu.codeBlock.label",
    descriptionKey: "slashMenu.codeBlock.desc",
    keywords: [
      "程式碼",
      "程式碼區塊",
      "程式",
      "代碼",
      "code",
      "code block",
      "codeblock",
      "fence",
      "cb",
      "```",
    ],
  },
  {
    id: "codeSnippet",
    actionId: "para.codeSnippet",
    icon: "codeBlock",
    labelKey: "slashMenu.codeSnippet.label",
    descriptionKey: "slashMenu.codeSnippet.desc",
    keywords: [
      "程式碼片段",
      "引用程式碼",
      "代碼",
      "代碼片段",
      "原始檔",
      "片段",
      "snippet",
      "code snippet",
      "source file",
      "include",
      "reference",
    ],
  },
  {
    id: "mathBlock",
    actionId: "para.mathBlock",
    icon: "mathBlock",
    labelKey: "slashMenu.mathBlock.label",
    descriptionKey: "slashMenu.mathBlock.desc",
    keywords: [
      "數學",
      "數學區塊",
      "公式",
      "方程式",
      "math",
      "math block",
      "latex",
      "katex",
      "equation",
      "formula",
      "$$",
    ],
  },
  {
    id: "mermaid",
    actionId: "para.mermaid",
    icon: "mermaid",
    labelKey: "slashMenu.mermaid.label",
    descriptionKey: "slashMenu.mermaid.desc",
    keywords: [
      "圖表",
      "流程圖",
      "時序圖",
      "mermaid",
      "diagram",
      "chart",
      "flowchart",
      "sequence",
    ],
  },
  {
    id: "horizontalRule",
    actionId: "para.horizontalRule",
    icon: "horizontalRule",
    labelKey: "slashMenu.horizontalRule.label",
    descriptionKey: "slashMenu.horizontalRule.desc",
    keywords: [
      "分隔線",
      "水平線",
      "線",
      "divider",
      "horizontal rule",
      "hr",
      "line",
      "separator",
      "---",
    ],
  },
  {
    id: "footnote",
    actionId: "para.footnote",
    icon: "footnote",
    labelKey: "slashMenu.footnote.label",
    descriptionKey: "slashMenu.footnote.desc",
    keywords: ["註腳", "腳註", "附註", "footnote", "fn", "note", "[^"],
  },
  {
    id: "image",
    actionId: "para.image",
    icon: "image",
    labelKey: "slashMenu.image.label",
    descriptionKey: "slashMenu.image.desc",
    keywords: [
      "圖片",
      "影像",
      "照片",
      "插圖",
      "image",
      "img",
      "picture",
      "pic",
      "photo",
    ],
  },
  {
    id: "template",
    actionId: "para.insertTemplate",
    icon: "template",
    labelKey: "slashMenu.template.label",
    descriptionKey: "slashMenu.template.desc",
    keywords: [
      "範本",
      "從範本插入",
      "模板",
      "樣板",
      "template",
      "tpl",
      "boilerplate",
    ],
  },
];

/**
 * Insert-oriented actions in `src/menu/menu-spec.json` (`para.*` / `insert.*`)
 * that are intentionally omitted from the `/` slash menu, with rationale.
 * Checked by unit tests so the menu bar and `/` menu never drift out of sync.
 */
export const SLASH_MENU_EXCLUDED_MENU_ACTIONS: Readonly<
  Record<string, string>
> = {
  "para.heading4":
    "Slash menu shows headings 1–3; H4–H6 remain in the menu bar and shortcuts.",
  "para.heading5":
    "Slash menu shows headings 1–3; H4–H6 remain in the menu bar and shortcuts.",
  "para.heading6":
    "Slash menu shows headings 1–3; H4–H6 remain in the menu bar and shortcuts.",
  "para.paragraph":
    "Resets an existing heading back to body text rather than inserting a new structure.",
};

// ---------------------------------------------------------------------------
// Bilingual fuzzy search
// ---------------------------------------------------------------------------

export interface SlashMenuMatch {
  item: SlashMenuItemDef;
  label: string;
  description: string;
  shortcut: string;
  score: number;
  labelMatches: number[];
}

const EXACT_MATCH_BONUS = 240;
const PREFIX_MATCH_BONUS = 120;
const LABEL_MATCH_BONUS = 40;
const KEYWORD_MATCH_BONUS = 30;

function scoreCandidateText(
  text: string,
  query: string,
  queryLower: string,
  fieldBonus: number,
): { score: number; positions: number[] } | null {
  const textLower = text.toLowerCase();
  const hit = fuzzyScoreText(text, textLower, query, queryLower);
  if (!hit) return null;
  let bonus = fieldBonus;
  if (textLower === queryLower) {
    bonus += EXACT_MATCH_BONUS;
  } else if (textLower.startsWith(queryLower)) {
    bonus += PREFIX_MATCH_BONUS;
  }
  return { score: hit.score + bonus, positions: hit.positions };
}

/**
 * Filters and ranks slash menu items against `rawQuery` across localized label,
 * localized description, and bilingual zh-TW / en keywords.
 * Empty query preserves the canonical registry order.
 */
export function searchSlashItems(
  rawQuery: string,
  items: readonly SlashMenuItemDef[] = SLASH_MENU_ITEMS,
  platform?: MenuPlatform,
): SlashMenuMatch[] {
  const query = rawQuery.trim();
  if (!query) {
    return items.map((item) => ({
      item,
      label: t(item.labelKey),
      description: t(item.descriptionKey),
      shortcut: actionShortcut(item.actionId, platform),
      score: 0,
      labelMatches: [],
    }));
  }

  const queryLower = query.toLowerCase();
  const scored: Array<{ match: SlashMenuMatch; order: number }> = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const label = t(item.labelKey);
    const description = t(item.descriptionKey);
    let bestScore = Number.NEGATIVE_INFINITY;
    let labelMatches: number[] = [];

    const labelHit = scoreCandidateText(
      label,
      query,
      queryLower,
      LABEL_MATCH_BONUS,
    );
    if (labelHit) {
      bestScore = Math.max(bestScore, labelHit.score);
      labelMatches = labelHit.positions;
    }

    for (const kw of item.keywords) {
      const kwHit = scoreCandidateText(
        kw,
        query,
        queryLower,
        KEYWORD_MATCH_BONUS,
      );
      if (kwHit && kwHit.score > bestScore) {
        bestScore = kwHit.score;
      }
    }

    const descHit = scoreCandidateText(description, query, queryLower, 0);
    if (descHit && descHit.score > bestScore) {
      bestScore = descHit.score;
    }

    if (bestScore === Number.NEGATIVE_INFINITY) continue;

    scored.push({
      match: {
        item,
        label,
        description,
        shortcut: actionShortcut(item.actionId, platform),
        score: bestScore,
        labelMatches,
      },
      order: i,
    });
  }

  scored.sort((a, b) => b.match.score - a.match.score || a.order - b.order);
  return scored.map((entry) => entry.match);
}

// ---------------------------------------------------------------------------
// DOM icon & shortcut renderers (no HTML strings)
// ---------------------------------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";

const TEXT_BADGE_ICONS: Partial<Record<SlashIconName, string>> = {
  heading1: "H1",
  heading2: "H2",
  heading3: "H3",
};

const SVG_ICON_PATHS: Partial<Record<SlashIconName, readonly string[]>> = {
  bulletList: [
    "M8 6h12",
    "M8 12h12",
    "M8 18h12",
    "M4 6h.01",
    "M4 12h.01",
    "M4 18h.01",
  ],
  orderedList: [
    "M10 6h10",
    "M10 12h10",
    "M10 18h10",
    "M4 6h1v4",
    "M4 10h2",
    "M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
  ],
  taskList: [
    "M9 11l3 3L20 6",
    "M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9",
  ],
  quote: [
    "M10 11H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4",
    "M20 11h-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4",
  ],
  table: [
    "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Z",
    "M3 9h18",
    "M3 15h18",
    "M9 3v18",
    "M15 3v18",
  ],
  codeBlock: ["M8 8l-4 4 4 4", "M16 8l4 4-4 4", "M14 5l-4 14"],
  mathBlock: ["M18 6H7l6 6-6 6h11"],
  mermaid: [
    "M4 4h6v5H4z",
    "M14 4h6v5h-6z",
    "M9 15h6v5H9z",
    "M7 9v3h10V9",
    "M12 12v3",
  ],
  horizontalRule: ["M3 12h18", "M7 7h10", "M7 17h10"],
  footnote: ["M5 17V7h6", "M5 12h5", "M15 8h4", "M17 8v8", "M15 16h4"],
  image: [
    "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Z",
    "M9 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
    "M21 15l-5-5L5 21",
  ],
  template: [
    "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z",
    "M14 3v6h6",
    "M8 13h8",
    "M8 17h5",
  ],
};

export function renderSlashIcon(
  icon: SlashIconName,
  slashId: string,
  doc: Document = document,
): HTMLElement {
  const span = doc.createElement("span");
  span.className = "k-slash-option-icon";
  span.dataset.testid = "slash-option-icon";
  span.dataset.slashId = slashId;
  span.setAttribute("aria-hidden", "true");

  const badge = TEXT_BADGE_ICONS[icon];
  if (badge) {
    span.textContent = badge;
    return span;
  }

  const paths = SVG_ICON_PATHS[icon] ?? [];
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  span.appendChild(svg);
  return span;
}

export function renderSlashShortcut(
  shortcut: string,
  doc: Document = document,
): HTMLElement | null {
  if (!shortcut) return null;
  const span = doc.createElement("span");
  span.className = "k-slash-option-shortcut";
  span.dataset.testid = "slash-option-shortcut";
  span.textContent = shortcut;
  return span;
}

// ---------------------------------------------------------------------------
// Context exclusion, completion builder, and slash-specific insert commands
// (kept in this lazy chunk so the startup bundle stays lean)
// ---------------------------------------------------------------------------

const EXCLUDED_SLASH_NODES = new Set([
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "CodeText",
  "InlineMath",
  "BlockMath",
  "URL",
  "Autolink",
  "HTMLBlock",
  "HTMLTag",
  "FrontMatter",
  "LinkReference",
  "Comment",
  "CommentBlock",
]);

/** True when `slashPos` sits inside code, math, HTML, comments, or front matter. */
export function isExcludedSlashContext(
  state: EditorState,
  slashPos: number,
): boolean {
  const line = state.doc.lineAt(slashPos);

  let mathFences = 0;
  for (let n = line.number - 1; n >= 1 && n >= line.number - 500; n--) {
    if (state.doc.line(n).text.trim() === "$$") mathFences++;
  }
  if (mathFences % 2 === 1) return true;

  if (
    line.number > 1 &&
    line.number <= 200 &&
    state.doc.line(1).text.trim() === "---"
  ) {
    let closed = false;
    for (let n = 2; n < line.number; n++) {
      const text = state.doc.line(n).text.trim();
      if (text === "---" || text === "...") {
        closed = true;
        break;
      }
    }
    if (!closed) return true;
  }

  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (
      let node: SyntaxNode | null = tree.resolveInner(slashPos, side);
      node;
      node = node.parent
    ) {
      if (EXCLUDED_SLASH_NODES.has(node.name)) return true;
    }
  }
  return false;
}

export interface SlashCompletion extends Completion {
  slashItemId: string;
  slashActionId: string;
  slashIcon: SlashIconName;
  slashShortcut: string;
  slashMatchRanges: readonly number[];
}

function indicesToMatchRanges(indices: readonly number[]): number[] {
  if (indices.length === 0) return [];
  const ranges: number[] = [];
  let start = indices[0];
  let end = start + 1;
  for (let i = 1; i < indices.length; i++) {
    const idx = indices[i];
    if (idx === end) {
      end++;
    } else if (idx > end) {
      ranges.push(start, end);
      start = idx;
      end = idx + 1;
    }
  }
  ranges.push(start, end);
  return ranges;
}

function getSlashCompletionMatch(completion: Completion): readonly number[] {
  return (completion as Partial<SlashCompletion>).slashMatchRanges ?? [];
}

export function buildSlashCompletionResult(
  state: EditorState,
  match: { from: number; to: number; query: string },
  runAction: (
    view: EditorView,
    actionId: string,
    replaceRange: ReplaceRange,
  ) => void,
): CompletionResult | null {
  if (isExcludedSlashContext(state, match.from)) return null;
  const hits = searchSlashItems(match.query);
  if (hits.length === 0) return null;

  const options: SlashCompletion[] = hits.map((hit) => ({
    label: hit.label,
    detail: hit.description,
    type: "slash-command",
    slashItemId: hit.item.id,
    slashActionId: hit.item.actionId,
    slashIcon: hit.item.icon,
    slashShortcut: hit.shortcut,
    slashMatchRanges: indicesToMatchRanges(hit.labelMatches),
    apply: (view, _completion, from, to) => {
      closeCompletion(view);
      runAction(view, hit.item.actionId, { from, to });
    },
  }));

  return {
    from: match.from,
    to: match.to,
    options,
    filter: false,
    getMatch: getSlashCompletionMatch,
  };
}

/**
 * #226: runs an editor command as if `range` (e.g. `/query`) had already been
 * removed, then composes the deletion and the command's edit into a single
 * CodeMirror transaction (isolated in history so one undo restores the range).
 */
export function runEditorCommandReplacingRange<T>(
  view: EditorView,
  range: ReplaceRange,
  fn: (view: EditorView) => T,
): T {
  const docLen = view.state.doc.length;
  const from = Math.max(0, Math.min(range.from, docLen));
  const to = Math.max(from, Math.min(range.to, docLen));
  const deleteTr = view.state.update({
    changes: { from, to, insert: "" },
    selection: EditorSelection.cursor(from),
  });
  let dispatched = false;
  const proxyView = new Proxy(view, {
    get(target, prop, receiver) {
      if (prop === "state") {
        return dispatched ? target.state : deleteTr.state;
      }
      if (prop === "dispatch") {
        return (...specs: Parameters<EditorView["dispatch"]>) => {
          if (dispatched) {
            target.dispatch(...specs);
            return;
          }
          const cmdTr =
            specs.length === 1 && specs[0] instanceof Transaction
              ? specs[0]
              : deleteTr.state.update(
                  ...(specs as ReadonlyArray<TransactionSpec>),
                );
          dispatched = true;
          const composedChanges = deleteTr.changes.compose(cmdTr.changes);
          target.dispatch({
            changes: composedChanges,
            selection: cmdTr.selection,
            effects: cmdTr.effects.length > 0 ? cmdTr.effects : undefined,
            annotations: [isolateHistory.of("full")],
            scrollIntoView: cmdTr.scrollIntoView,
            userEvent: "input.complete",
          });
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return fn(proxyView);
}

/** #226: inserts `relativePaths` replacing `replaceRange` (and leading indent on a blank line) in one undoable transaction. */
export function replaceRangeWithImages(
  view: EditorView,
  replaceRange: ReplaceRange,
  insertAt: (view: EditorView, pos: number) => boolean,
): boolean {
  const docLen = view.state.doc.length;
  const rawFrom = Math.max(0, Math.min(replaceRange.from, docLen));
  const rawTo = Math.max(rawFrom, Math.min(replaceRange.to, docLen));
  const line = view.state.doc.lineAt(rawFrom);
  const effectiveFrom =
    view.state.sliceDoc(line.from, rawFrom).trim() === "" ? line.from : rawFrom;
  return runEditorCommandReplacingRange(
    view,
    { from: effectiveFrom, to: rawTo },
    (v) => insertAt(v, effectiveFrom),
  );
}

/** #226: inserts an empty Mermaid diagram code block with the cursor inside. */
export function insertMermaidBlock(view: EditorView): boolean {
  return insertFencedBlock(view, "```mermaid", "```");
}

/** #226: inserts a horizontal rule (`---`) safely separated from preceding text. */
export function insertHorizontalRule(view: EditorView): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  if (/^\s*\|/.test(line.text)) return false;
  const isBlank = (n: number) =>
    n < 1 || n > state.doc.lines || state.doc.line(n).text.trim() === "";
  const lineBlank = line.text.trim() === "";
  const from = lineBlank ? line.from : line.to;
  const to = line.to;
  // Separate from a preceding non-blank line so `---` never turns it into a Setext H2.
  const prefix = lineBlank ? (isBlank(line.number - 1) ? "" : "\n") : "\n\n";
  const hasNextBlank =
    line.number < state.doc.lines && isBlank(line.number + 1);
  const suffix = hasNextBlank ? "" : "\n";
  const insert = `${prefix}---${suffix}`;
  const cursor = from + prefix.length + 3 + 1;
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(cursor),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

function nextFootnoteNumber(docText: string): number {
  const used = new Set<number>();
  for (const m of docText.matchAll(/\[\^(\d+)\]/g)) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n > 0) used.add(n);
  }
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/** #226: inserts the next unused `[^n]` footnote reference and its `[^n]: ` definition. */
export function insertFootnote(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  if (/^\s*\|/.test(line.text)) return false;
  const n = nextFootnoteNumber(state.doc.toString());
  const ref = `[^${n}]`;
  const def = `[^${n}]: `;
  const docLen = state.doc.length;
  const lineBlank = line.text.trim() === "";
  const replaceFrom = lineBlank ? line.from : from;
  const replaceTo = lineBlank ? line.to : to;
  if (replaceTo === docLen) {
    const insert = `${ref}\n\n${def}`;
    view.dispatch({
      changes: { from: replaceFrom, to: replaceTo, insert },
      selection: EditorSelection.cursor(replaceFrom + insert.length),
      scrollIntoView: true,
      userEvent: "input",
    });
    return true;
  }
  const tail = state.sliceDoc(Math.max(0, docLen - 2), docLen);
  const sep = tail.endsWith("\n\n") ? "" : tail.endsWith("\n") ? "\n" : "\n\n";
  const defInsert = `${sep}${def}`;
  const changes = state.changes([
    { from: replaceFrom, to: replaceTo, insert: ref },
    { from: docLen, to: docLen, insert: defInsert },
  ]);
  view.dispatch({
    changes,
    selection: EditorSelection.cursor(changes.newLength),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}
