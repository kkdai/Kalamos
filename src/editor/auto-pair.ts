/**
 * ED-09 / #209 auto-pairing.
 *
 * - Brackets / quotes (setting `autoPairBrackets`, default on): CodeMirror's
 *   `closeBrackets()` configured through language data for `( [ { " '` and
 *   the full-width pairs 「」 『』 （） 【】 《》 “” ‘’. Typing the closer over an
 *   auto-inserted closer skips it; Backspace inside an empty pair deletes
 *   both; `'` right after a letter is an apostrophe (`don't`) and is not paired.
 * - Markdown symbols (setting `autoPairMarkdown`, default off): `` ` ``, `*`,
 *   `**`, `_`, `~~` plus fenced-code ```` ``` ```` + Enter closing. Auto-inserted
 *   closers are dispatched in an isolated history transaction so one Cmd/Ctrl+Z
 *   removes only the auto-inserted closer while leaving the character the user
 *   typed; a second undo removes the typed character. Closers are tracked per
 *   pair in `markdownPairField` and dropped as soon as either delimiter is
 *   edited, deleted, or skipped, so pre-existing symbols in the document are
 *   never skipped or paired-deleted.
 *
 * Neither runs during IME composition: composed text (often how CJK users
 * type 「) is inserted exactly as committed, never duplicated.
 */

import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { t } from "../i18n";
import { mapPosClamped } from "./positions";

export const AUTO_PAIR_BRACKETS_MESSAGE = (on: boolean): string =>
  t("editor.autoPair.brackets", {
    state: t(on ? "editor.state.on" : "editor.state.off"),
  });
export const AUTO_PAIR_MARKDOWN_MESSAGE = (on: boolean): string =>
  t("editor.autoPair.markdown", {
    state: t(on ? "editor.state.on" : "editor.state.off"),
  });

/** Openers handed to `closeBrackets` (closers: next code point / ASCII table). */
export const AUTO_PAIR_BRACKETS = [
  "(",
  "[",
  "{",
  '"',
  "'",
  "「",
  "『",
  "（",
  "【",
  "《",
  "“",
  "‘",
];

/** Pair only when the next character is whitespace, end of line or one of these. */
const CLOSE_BEFORE = ")]}:;>,.!?」』）】》”’，。、！？：；";

const bracketsLanguageData = EditorState.languageData.of(() => [
  { closeBrackets: { brackets: AUTO_PAIR_BRACKETS, before: CLOSE_BEFORE } },
]);

/** Brackets / quotes pairing (setting `autoPairBrackets`). */
export const autoPairBracketsExtension: Extension = [
  Prec.highest(bracketsLanguageData),
  closeBrackets(),
  Prec.high(keymap.of(closeBracketsKeymap)),
];

// ---------------------------------------------------------------------------
// Markdown symbols (#209)
// ---------------------------------------------------------------------------

export const MARKDOWN_PAIR_SYMBOLS = ["*", "_", "`", "~"] as const;

export interface AutoPairEntry {
  readonly open: number;
  readonly close: number;
  readonly symbol: string;
}

/** Newly auto-inserted pairs (opener + closer positions). */
const addPairsEffect = StateEffect.define<readonly AutoPairEntry[]>();
/** Remove the pair whose closer was just skipped over. */
const consumeCloserEffect = StateEffect.define<number>();
/** Cursor position right inside an empty auto pair (`*|*`, `**|**`, `~~|~~`), else null. */
const setEmptyPairEffect = StateEffect.define<number | null>();

interface MarkdownPairState {
  readonly pairs: readonly AutoPairEntry[];
  readonly emptyPairAt: number | null;
}

export const markdownPairField = StateField.define<MarkdownPairState>({
  create: () => ({ pairs: [], emptyPairAt: null }),
  update(value, tr: Transaction) {
    let pairs = value.pairs;
    let emptyPairAt = value.emptyPairAt;

    if (tr.docChanged) {
      if (pairs.length > 0) {
        const nextPairs: AutoPairEntry[] = [];
        for (const pair of pairs) {
          let touched = false;
          tr.changes.iterChangedRanges((fromA, toA) => {
            if (
              (fromA <= pair.open && toA > pair.open) ||
              (fromA <= pair.close && toA > pair.close)
            ) {
              touched = true;
            }
          });
          if (touched) continue;
          const newOpen = mapPosClamped(tr.changes, pair.open, 1);
          const newClose = mapPosClamped(tr.changes, pair.close, 1);
          if (
            newOpen < newClose &&
            tr.state.sliceDoc(newOpen, newOpen + 1) === pair.symbol &&
            tr.state.sliceDoc(newClose, newClose + 1) === pair.symbol
          ) {
            nextPairs.push({
              open: newOpen,
              close: newClose,
              symbol: pair.symbol,
            });
          }
        }
        pairs = nextPairs;
      }
      emptyPairAt = null;
    } else if (tr.selection) {
      emptyPairAt = null;
    }

    // Forget pairs on other lines once the cursor moves away (like closeBrackets).
    if ((tr.selection || tr.docChanged) && pairs.length > 0) {
      const line = tr.state.doc.lineAt(tr.state.selection.main.head);
      const onLine = pairs.filter(
        (p) => p.close >= line.from && p.close <= line.to,
      );
      if (onLine.length !== pairs.length) pairs = onLine;
    }

    for (const e of tr.effects) {
      if (e.is(addPairsEffect)) {
        pairs = [...pairs, ...e.value];
      } else if (e.is(consumeCloserEffect)) {
        const target = e.value;
        pairs = pairs.filter((p) => p.close !== target);
      } else if (e.is(setEmptyPairEffect)) {
        emptyPairAt = e.value;
      }
    }

    if (pairs === value.pairs && emptyPairAt === value.emptyPairAt) {
      return value;
    }
    return { pairs, emptyPairAt };
  },
});

const PROTECTED_NODES = new Set([
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "CodeText",
  "InlineMath",
  "BlockMath",
  "HTMLBlock",
  "HTMLTag",
  "CommentBlock",
  "Comment",
  "URL",
  "Autolink",
  "FrontMatter",
]);

function isInsideLinkDestination(
  state: EditorState,
  linkNode: SyntaxNode,
  pos: number,
): boolean {
  let openParenTo = -1;
  let closeParenFrom = -1;
  for (const mark of linkNode.getChildren("LinkMark")) {
    const text = state.sliceDoc(mark.from, mark.to);
    if (text === "(" && openParenTo === -1) {
      openParenTo = mark.to;
    } else if (text === ")" && openParenTo !== -1) {
      closeParenFrom = mark.from;
    }
  }
  return (
    openParenTo !== -1 &&
    closeParenFrom !== -1 &&
    pos >= openParenTo &&
    pos <= closeParenFrom
  );
}

function insideProtectedContext(state: EditorState, pos: number): boolean {
  const tree =
    ensureSyntaxTree(state, Math.min(state.doc.length, pos + 100), 50) ??
    syntaxTree(state);
  for (
    let node: SyntaxNode | null = tree.resolveInner(pos, -1);
    node;
    node = node.parent
  ) {
    if (PROTECTED_NODES.has(node.name)) return true;
    if (
      (node.name === "Link" || node.name === "Image") &&
      isInsideLinkDestination(state, node, pos)
    ) {
      return true;
    }
  }
  return false;
}

const UNICODE_WORD_RE = /[\p{L}\p{N}]/u;

function isWordCharacter(ch: string): boolean {
  return ch !== "" && (ch === "_" || UNICODE_WORD_RE.test(ch));
}

function isWordChar(state: EditorState, pos: number, ch: string): boolean {
  return (
    ch !== "" &&
    (isWordCharacter(ch) ||
      state.charCategorizer(pos)(ch) === 0) /* CharCategory.Word */
  );
}

/** Full Unicode code point immediately before `pos` on the same line. */
function charBefore(state: EditorState, lineFrom: number, pos: number): string {
  if (pos <= lineFrom) return "";
  const ch = state.sliceDoc(pos - 1, pos);
  const code = ch.charCodeAt(0);
  if (code >= 0xdc00 && code <= 0xdfff && pos - 2 >= lineFrom) {
    return state.sliceDoc(pos - 2, pos);
  }
  return ch;
}

/** Full Unicode code point starting at `pos` on the same line. */
function charAfter(state: EditorState, lineTo: number, pos: number): string {
  if (pos >= lineTo) return "";
  const ch = state.sliceDoc(pos, pos + 1);
  const code = ch.charCodeAt(0);
  if (code >= 0xd800 && code <= 0xdbff && pos + 2 <= lineTo) {
    return state.sliceDoc(pos, pos + 2);
  }
  return ch;
}

function canPairBeforeNext(
  state: EditorState,
  pos: number,
  next: string,
): boolean {
  if (isWordChar(state, pos, next)) return false;
  return next === "" || /\s/.test(next) || CLOSE_BEFORE.includes(next);
}

/**
 * Returns true when `lineText.slice(0, col)` already contains an unclosed
 * delimiter matching `symbol`, meaning the user is likely closing an existing
 * span rather than opening a new pair.
 *
 * Skips backslash escapes, closed inline code spans (for non-backtick symbols),
 * leading blockquote/bullet-list markers (`> `, `* `), intraword `_`
 * (`snake_case`), and whitespace-flanked `*` (`2 * 3`).
 */
export function hasUnclosedSymbolBefore(
  lineText: string,
  col: number,
  symbol: string,
): boolean {
  const prefix = lineText.slice(0, col);
  if (!prefix.includes(symbol)) return false;

  let start = 0;
  const quoteMatch = /^[ \t]{0,3}(?:>[ \t]?)+/.exec(prefix);
  if (quoteMatch) start = quoteMatch[0].length;
  if (symbol === "*") {
    const listMatch = /^[ \t]*\*(?=[ \t])/.exec(prefix.slice(start));
    if (listMatch) start += listMatch[0].length;
  }

  let i = start;
  let pending = 0;
  let openStrike = false;

  while (i < prefix.length) {
    const ch = prefix[i];

    // Escaped symbol outside inline code.
    if (ch === "\\" && i + 1 < prefix.length) {
      i += 2;
      continue;
    }

    // Inline code span: N backticks closed by the next run of exactly N backticks.
    if (ch === "`") {
      let runEnd = i;
      while (runEnd < prefix.length && prefix[runEnd] === "`") runEnd++;
      const runLen = runEnd - i;
      let search = runEnd;
      let closedAt = -1;
      while (search < prefix.length) {
        if (prefix[search] === "`") {
          let closeEnd = search;
          while (closeEnd < prefix.length && prefix[closeEnd] === "`")
            closeEnd++;
          if (closeEnd - search === runLen) {
            closedAt = closeEnd;
            break;
          }
          search = closeEnd;
        } else {
          search++;
        }
      }
      if (closedAt !== -1) {
        i = closedAt;
        continue;
      }
      if (symbol === "`") return true;
      i = runEnd;
      continue;
    }

    if (symbol === "~" && ch === "~") {
      let runEnd = i;
      while (runEnd < prefix.length && prefix[runEnd] === "~") runEnd++;
      if (runEnd - i === 2) {
        openStrike = !openStrike;
      }
      i = runEnd;
      continue;
    }

    if ((symbol === "*" || symbol === "_") && ch === symbol) {
      let runEnd = i;
      while (runEnd < prefix.length && prefix[runEnd] === symbol) runEnd++;
      const runLen = runEnd - i;
      const before = i > start ? prefix[i - 1] : "";
      const after = runEnd < prefix.length ? prefix[runEnd] : "";
      const beforeWs = before === "" || /\s/.test(before);
      const afterWs = after === "" || /\s/.test(after);

      // Ignore intraword `_` (e.g. `snake_case`, `a__b`).
      if (symbol === "_" && isWordCharacter(before) && isWordCharacter(after)) {
        i = runEnd;
        continue;
      }
      // Ignore standalone operator `*` surrounded by whitespace (`2 * 3`).
      if (beforeWs && runEnd < prefix.length && afterWs) {
        i = runEnd;
        continue;
      }

      if (runLen <= 3) {
        if (pending === 0) {
          pending = runLen;
        } else if (beforeWs && !afterWs && runEnd < prefix.length) {
          pending += runLen;
        } else if (runLen <= pending) {
          pending -= runLen;
        } else {
          pending = runLen - pending;
        }
      }
      i = runEnd;
      continue;
    }

    i++;
  }

  if (symbol === "~") return openStrike;
  if (symbol === "*" || symbol === "_") return pending > 0;
  return false;
}

/**
 * Builds two history-isolated transactions:
 * 1. User's typed character (`isolateHistory: "before"`),
 * 2. Auto-inserted closing delimiter (`isolateHistory: "full"`).
 *
 * One Cmd/Ctrl+Z removes only the auto-inserted closer; a second Cmd/Ctrl+Z
 * removes the character the user typed.
 */
function buildSplitPairTransactions(
  state: EditorState,
  pos: number,
  typed: string,
  closer: string,
  newPairs: readonly AutoPairEntry[],
): Transaction[] {
  const tx1 = state.update({
    changes: { from: pos, insert: typed },
    selection: EditorSelection.cursor(pos + typed.length),
    annotations: isolateHistory.of("before"),
    userEvent: "input.type",
  });
  const cursorPos = pos + typed.length;
  const tx2 = tx1.state.update({
    changes: { from: cursorPos, insert: closer },
    selection: EditorSelection.cursor(cursorPos),
    effects: [addPairsEffect.of(newPairs), setEmptyPairEffect.of(cursorPos)],
    annotations: isolateHistory.of("full"),
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return [tx1, tx2];
}

/**
 * Transactions for typing a Markdown pair symbol, or null to let the default
 * single-character input happen. Exported for tests.
 */
export function markdownPairTransactions(
  state: EditorState,
  symbol: string,
): Transaction[] | null {
  if (!(MARKDOWN_PAIR_SYMBOLS as readonly string[]).includes(symbol)) {
    return null;
  }
  const sel = state.selection;
  if (sel.ranges.length !== 1) return null;
  const range = sel.main;
  const field = state.field(markdownPairField, false);
  if (!field) return null;

  // Wrap a single-line selection: *selected*.
  if (!range.empty) {
    if (
      state.doc.lineAt(range.from).number !== state.doc.lineAt(range.to).number
    ) {
      return null;
    }
    if (insideProtectedContext(state, range.from) && symbol !== "`") {
      return null;
    }
    return [
      state.update({
        changes: [
          { from: range.from, insert: symbol },
          { from: range.to, insert: symbol },
        ],
        selection: EditorSelection.range(range.anchor + 1, range.head + 1),
        userEvent: "input.type",
        scrollIntoView: true,
      }),
    ];
  }

  const pos = range.head;
  const line = state.doc.lineAt(pos);
  const lineBefore = state.sliceDoc(line.from, pos);
  const prev = charBefore(state, line.from, pos);
  const next = charAfter(state, line.to, pos);
  const closerAtPos = field.pairs.find(
    (p) => p.close === pos && p.symbol === symbol,
  );

  // At line start inside an empty double pair (`**|**` or `~~|~~`), typing a
  // third `*` or `~` turns it into a clean horizontal rule (`***|`) or tilde
  // code fence (`~~~|`) with no leftover closers.
  if (
    (symbol === "*" || symbol === "~") &&
    field.emptyPairAt === pos &&
    closerAtPos &&
    field.pairs.some((p) => p.close === pos + 1 && p.symbol === symbol) &&
    state.sliceDoc(pos, pos + 2) === symbol + symbol &&
    new RegExp(`^[ \\t]{0,3}\\${symbol}{2}$`).test(lineBefore)
  ) {
    return [
      state.update({
        changes: { from: pos, to: pos + 2, insert: symbol },
        selection: EditorSelection.cursor(pos + 1),
        userEvent: "input.type",
        scrollIntoView: true,
      }),
    ];
  }

  // `*|*` + `*` -> `**|**` (only single `*` upgrades to bold; `` ` `` does NOT
  // upgrade so typing ```` ``` ```` never produces 4+ or unbalanced backticks).
  if (
    symbol === "*" &&
    field.emptyPairAt === pos &&
    prev === "*" &&
    next === "*" &&
    closerAtPos &&
    !field.pairs.some((p) => p.close === pos + 1 && p.symbol === "*")
  ) {
    return buildSplitPairTransactions(state, pos, "*", "*", [
      { open: pos, close: pos + 1, symbol: "*" },
    ]);
  }

  // Typing the closer over our own unedited auto-inserted closer skips it
  // and consumes that tracked closer so it is never skipped again.
  if (next === symbol && closerAtPos) {
    return [
      state.update({
        selection: EditorSelection.cursor(pos + 1),
        effects: consumeCloserEffect.of(pos),
        userEvent: "input.type",
        scrollIntoView: true,
      }),
    ];
  }

  if (insideProtectedContext(state, pos)) return null;

  // Line-start `*|` + `*` -> `**|**` (single `*` at line start stayed unpaired
  // so `* item` list markers work; a second `*` upgrades to bold).
  if (
    symbol === "*" &&
    /^[ \t]{0,3}\*$/.test(lineBefore) &&
    canPairBeforeNext(state, pos, next)
  ) {
    return buildSplitPairTransactions(state, pos, "*", "**", [
      { open: pos - 1, close: pos + 2, symbol: "*" },
      { open: pos, close: pos + 1, symbol: "*" },
    ]);
  }

  // GFM strikethrough is `~~`: single `~` stays single (safe for "10 ~ 20");
  // typing a second `~` right after a standalone `~` pairs into `~~|~~`.
  if (symbol === "~") {
    if (prev !== "~") return null;
    if (pos - 2 >= line.from && state.sliceDoc(pos - 2, pos - 1) === "~") {
      return null;
    }
    const beforeFirst = charBefore(state, line.from, pos - 1);
    if (isWordChar(state, pos - 1, beforeFirst)) return null;
    if (!canPairBeforeNext(state, pos, next)) return null;
    if (hasUnclosedSymbolBefore(line.text, pos - line.from, "~")) return null;
    return buildSplitPairTransactions(state, pos, "~", "~~", [
      { open: pos - 1, close: pos + 2, symbol: "~" },
      { open: pos, close: pos + 1, symbol: "~" },
    ]);
  }

  // Never pair a symbol immediately after the same symbol (keeps ```` ``` ````
  // clean and prevents `**bold**|` + `*` or `_italic_|` + `_` from auto-pairing).
  if (prev === symbol) return null;

  // Bullet list marker at start of line (`* item`): leave single `*` unpaired.
  if (symbol === "*" && lineBefore.trim() === "") return null;

  // Do not pair immediately after or before a word / digit / CJK character.
  if (isWordChar(state, pos, prev) || !canPairBeforeNext(state, pos, next)) {
    return null;
  }

  // Do not pair when an unclosed matching delimiter already sits earlier on
  // the same line (the user is closing an existing span).
  if (hasUnclosedSymbolBefore(line.text, pos - line.from, symbol)) {
    return null;
  }

  return buildSplitPairTransactions(state, pos, symbol, symbol, [
    { open: pos, close: pos + 1, symbol },
  ]);
}

/**
 * Backspace inside an empty auto pair (`|`, *|*, _|_, **|**, ~~|~~) deletes
 * the whole empty pair in one press. Never touches pre-existing symbols.
 */
export function deleteMarkdownPair(view: EditorView): boolean {
  const state = view.state;
  const field = state.field(markdownPairField, false);
  if (!field || state.selection.ranges.length !== 1) return false;
  const range = state.selection.main;
  if (!range.empty) return false;
  const pos = range.head;
  if (pos === 0 || pos >= state.doc.length) return false;

  const inner = field.pairs.find((p) => p.open === pos - 1 && p.close === pos);
  if (!inner) return false;
  if (
    state.sliceDoc(pos - 1, pos) !== inner.symbol ||
    state.sliceDoc(pos, pos + 1) !== inner.symbol
  ) {
    return false;
  }

  // Empty double pair (`**|**` or `~~|~~`): delete all 4 delimiters at once.
  if (
    (inner.symbol === "*" || inner.symbol === "~") &&
    pos >= 2 &&
    pos + 2 <= state.doc.length &&
    field.pairs.some(
      (p) =>
        p.open === pos - 2 && p.close === pos + 1 && p.symbol === inner.symbol,
    ) &&
    state.sliceDoc(pos - 2, pos) === inner.symbol + inner.symbol &&
    state.sliceDoc(pos, pos + 2) === inner.symbol + inner.symbol
  ) {
    view.dispatch({
      changes: { from: pos - 2, to: pos + 2 },
      selection: EditorSelection.cursor(pos - 2),
      userEvent: "delete.backward",
      scrollIntoView: true,
    });
    return true;
  }

  view.dispatch({
    changes: { from: pos - 1, to: pos + 1 },
    selection: EditorSelection.cursor(pos - 1),
    userEvent: "delete.backward",
    scrollIntoView: true,
  });
  return true;
}

const FENCE_OPEN_RE = /^([ \t]{0,3})(?:(`{3,})[^`]*|(~{3,}).*)$/;

/**
 * Enter at the end of an unclosed fenced-code opening line (```` ``` ```` or
 * ```` ```ts ````) inserts a newline and a matching closing fence below, with
 * the closing fence in an isolated history step so one Cmd/Ctrl+Z removes only
 * the closing fence.
 */
export function handleFencedCodeEnter(view: EditorView): boolean {
  if (view.composing || view.compositionStarted || view.state.readOnly) {
    return false;
  }
  const { state } = view;
  if (state.selection.ranges.length !== 1) return false;
  const range = state.selection.main;
  if (!range.empty) return false;

  const pos = range.head;
  const line = state.doc.lineAt(pos);
  if (pos !== line.to) return false;

  const match = FENCE_OPEN_RE.exec(line.text);
  if (!match) return false;
  const indent = match[1];
  const fence = match[2] ?? match[3];

  const tree =
    ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
  for (
    let node: SyntaxNode | null = tree.resolveInner(pos, -1);
    node;
    node = node.parent
  ) {
    if (
      node.name === "FrontMatter" ||
      node.name === "BlockMath" ||
      node.name === "HTMLBlock"
    ) {
      return false;
    }
    if (node.name === "FencedCode") {
      // Must be the opening line of this FencedCode, not content or closing fence.
      if (state.doc.lineAt(node.from).number !== line.number) return false;
      const marks = node.getChildren("CodeMark");
      if (
        marks.length >= 2 &&
        state.doc.lineAt(marks[marks.length - 1].from).number > line.number
      ) {
        return false;
      }
    }
  }

  const tx1 = state.update({
    changes: { from: pos, insert: "\n" },
    selection: EditorSelection.cursor(pos + 1),
    annotations: isolateHistory.of("before"),
    userEvent: "input",
  });
  const tx2 = tx1.state.update({
    changes: { from: pos + 1, insert: `\n${indent}${fence}` },
    selection: EditorSelection.cursor(pos + 1),
    annotations: isolateHistory.of("full"),
    userEvent: "input",
    scrollIntoView: true,
  });
  view.dispatch(tx1);
  view.dispatch(tx2);
  return true;
}

const markdownPairInputHandler = EditorView.inputHandler.of(
  (view, from, to, text) => {
    if (view.composing || view.compositionStarted || view.state.readOnly) {
      return false;
    }
    if (text.length !== 1) return false;
    const sel = view.state.selection.main;
    if (from !== sel.from || to !== sel.to) return false;
    const trs = markdownPairTransactions(view.state, text);
    if (!trs) return false;
    for (const tr of trs) {
      view.dispatch(tr);
    }
    return true;
  },
);

/** Markdown `* _ \` ~` pairing (setting `autoPairMarkdown`). */
export const autoPairMarkdownExtension: Extension = [
  markdownPairField,
  markdownPairInputHandler,
  Prec.high(
    keymap.of([
      { key: "Backspace", run: deleteMarkdownPair },
      { key: "Enter", run: handleFencedCodeEnter },
    ]),
  ),
];
