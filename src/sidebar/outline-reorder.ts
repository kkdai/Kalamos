import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { HeadingLevel, OutlineHeading } from "./outline";

export interface SectionRange {
  /** Index of the heading that starts this section. */
  headingIndex: number;
  /** Exclusive index of the first heading after this section (or headings.length). */
  endHeadingIndex: number;
  /** Start offset in the document (start of the heading's first line). */
  from: number;
  /** Exclusive end offset in the document (start of next section's line, or doc.length). */
  to: number;
  /** Heading level (1..6). */
  level: HeadingLevel;
}

export type DropGapStatus = "valid" | "noop" | "invalid";

export interface SectionMovePlan {
  /** Atomic non-overlapping CodeMirror changes sorted by `from`. */
  changes: Array<{ from: number; to: number; insert: string }>;
  /** Exact offset of the moved heading's start in the resulting document. */
  newHeadingPos: number;
  /** Expected index of the moved heading in the updated outline. */
  newHeadingIndex: number;
}

/**
 * Returns the exclusive heading index where the section starting at
 * `sourceIndex` ends (the first subsequent heading with level <= source level,
 * or `headings.length` if it extends to the end of the document).
 */
export function getSectionEndHeadingIndex(
  headings: readonly OutlineHeading[],
  sourceIndex: number,
): number {
  const source = headings[sourceIndex];
  if (!source) return sourceIndex;
  let endIdx = sourceIndex + 1;
  while (endIdx < headings.length && headings[endIdx].level > source.level) {
    endIdx++;
  }
  return endIdx;
}

/**
 * Returns the exclusive offset immediately after the closing line break of a
 * leading YAML `FrontMatter` block, or `0` if the document has none.
 */
export function getFrontMatterEnd(state: EditorState): number {
  const tree =
    ensureSyntaxTree(state, state.doc.length, 5000) ?? syntaxTree(state);
  const first = tree.topNode.firstChild;
  if (first?.name !== "FrontMatter") return 0;
  const endLine = state.doc.lineAt(first.to);
  return Math.min(state.doc.length, endLine.to + 1);
}

/**
 * Computes the document character range covered by the section starting at
 * `headings[sourceIndex]`, including all descendant sub-headings and content.
 */
export function getSectionRange(
  state: EditorState,
  headings: readonly OutlineHeading[],
  sourceIndex: number,
): SectionRange | null {
  if (sourceIndex < 0 || sourceIndex >= headings.length) return null;
  const source = headings[sourceIndex];
  const endHeadingIndex = getSectionEndHeadingIndex(headings, sourceIndex);
  const from = state.doc.lineAt(source.from).from;
  const to =
    endHeadingIndex < headings.length
      ? state.doc.lineAt(headings[endHeadingIndex].from).from
      : state.doc.length;
  const frontMatterEnd = getFrontMatterEnd(state);
  if (from < frontMatterEnd) return null;
  return {
    headingIndex: sourceIndex,
    endHeadingIndex,
    from,
    to,
    level: source.level,
  };
}

/**
 * Classifies dropping the section at `sourceIndex` into insertion gap
 * `targetGap` (0..headings.length, where `g` means before `headings[g]` and
 * `headings.length` means at the end of the document).
 *
 * - `"invalid"`: inside the section's own descendants (forbidden) or out of bounds
 * - `"noop"`: immediately before or after the section's current position
 * - `"valid"`: a legal reorder target
 */
export function classifyDropGap(
  headings: readonly OutlineHeading[],
  sourceIndex: number,
  targetGap: number,
): DropGapStatus {
  if (
    sourceIndex < 0 ||
    sourceIndex >= headings.length ||
    targetGap < 0 ||
    targetGap > headings.length
  ) {
    return "invalid";
  }
  const endHeadingIndex = getSectionEndHeadingIndex(headings, sourceIndex);
  if (targetGap > sourceIndex && targetGap < endHeadingIndex) {
    return "invalid";
  }
  if (targetGap === sourceIndex || targetGap === endHeadingIndex) {
    return "noop";
  }
  return "valid";
}

/**
 * Finds the target insertion gap to swap `headings[sourceIndex]` with its
 * previous or next sibling section (same heading level within the same parent
 * scope). Returns `null` when no sibling exists in that direction.
 */
export function findSiblingMoveGap(
  headings: readonly OutlineHeading[],
  sourceIndex: number,
  direction: "up" | "down",
): number | null {
  if (sourceIndex < 0 || sourceIndex >= headings.length) return null;
  const level = headings[sourceIndex].level;

  if (direction === "up") {
    for (let i = sourceIndex - 1; i >= 0; i--) {
      if (headings[i].level < level) return null;
      if (headings[i].level === level) return i;
    }
    return null;
  }

  const endHeadingIndex = getSectionEndHeadingIndex(headings, sourceIndex);
  if (endHeadingIndex >= headings.length) return null;
  if (headings[endHeadingIndex].level < level) return null;
  return getSectionEndHeadingIndex(headings, endHeadingIndex);
}

function trailingNewlineCount(text: string): number {
  let count = 0;
  for (let i = text.length - 1; i >= 0 && text.charCodeAt(i) === 10; i--) {
    count++;
  }
  return count;
}

function precedingNewlineCount(state: EditorState, pos: number): number {
  let count = 0;
  while (pos - count > 0) {
    const ch = state.sliceDoc(pos - count - 1, pos - count);
    if (ch !== "\n") break;
    count++;
  }
  return count;
}

/**
 * True if placing a Setext heading at `pos` could cause the immediately
 * preceding non-blank line to be absorbed into the Setext heading text.
 */
function needsBlankLineBeforeSetext(
  state: EditorState,
  pos: number,
  frontMatterEnd: number,
): boolean {
  if (pos <= 0 || pos <= frontMatterEnd) return false;
  const prev2 = state.sliceDoc(Math.max(0, pos - 2), pos);
  if (prev2 === "\n\n") return false;
  if (pos === 1 && prev2 === "\n") return false;
  return true;
}

/**
 * Computes an atomic single-transaction edit plan to move the section at
 * `sourceIndex` to insertion gap `targetGap`, preserving blank-line cadence,
 * handling EOF without trailing newline, protecting leading YAML front matter,
 * and preventing Setext heading absorption.
 */
export function computeSectionMove(
  state: EditorState,
  headings: readonly OutlineHeading[],
  sourceIndex: number,
  targetGap: number,
): SectionMovePlan | null {
  if (classifyDropGap(headings, sourceIndex, targetGap) !== "valid") {
    return null;
  }

  const section = getSectionRange(state, headings, sourceIndex);
  if (!section) return null;

  const docLen = state.doc.length;
  const frontMatterEnd = getFrontMatterEnd(state);
  const { from: secFrom, to: secTo, endHeadingIndex } = section;
  const insertPos =
    targetGap < headings.length
      ? state.doc.lineAt(headings[targetGap].from).from
      : docLen;

  if (insertPos < frontMatterEnd) return null;

  const sectionHeadingCount = endHeadingIndex - sourceIndex;
  const newHeadingIndex =
    targetGap < sourceIndex ? targetGap : targetGap - sectionHeadingCount;

  const movingSetext = Boolean(headings[sourceIndex].isSetext);
  const targetIsSetext =
    targetGap < headings.length && Boolean(headings[targetGap].isSetext);
  const afterSourceIsSetext =
    endHeadingIndex < headings.length &&
    Boolean(headings[endHeadingIndex].isSetext);

  const rawMoved = state.sliceDoc(secFrom, secTo);

  // Case 1: Moving the last section earlier in the document.
  // Swap the EOF trailing newlines with the inter-section separator before it
  // so no lines get glued together and no extra trailing blank lines appear.
  if (secTo === docLen) {
    const eofNl = trailingNewlineCount(rawMoved);
    const eofTrail = "\n".repeat(eofNl);
    const movedBody = rawMoved.slice(0, rawMoved.length - eofNl);

    const sepBeforeLen = precedingNewlineCount(state, secFrom);
    let sepAfterMoved = "\n".repeat(Math.max(1, sepBeforeLen));
    if (targetIsSetext && sepAfterMoved.length < 2) {
      sepAfterMoved = "\n\n";
    }

    const leadingBeforeInsert =
      movingSetext &&
      needsBlankLineBeforeSetext(state, insertPos, frontMatterEnd)
        ? "\n"
        : "";

    const deleteFrom = secFrom - sepBeforeLen;
    return {
      changes: [
        {
          from: insertPos,
          to: insertPos,
          insert: leadingBeforeInsert + movedBody + sepAfterMoved,
        },
        {
          from: deleteFrom,
          to: secTo,
          insert: eofTrail,
        },
      ],
      newHeadingPos: insertPos + leadingBeforeInsert.length,
      newHeadingIndex,
    };
  }

  // Case 2: Moving an earlier section to the end of the document.
  // Symmetric inverse of Case 1: preserve the document's EOF newline style.
  if (insertPos === docLen) {
    const movedNl = trailingNewlineCount(rawMoved);
    const movedBody = rawMoved.slice(0, rawMoved.length - movedNl);
    let sepBeforeMoved = "\n".repeat(Math.max(1, movedNl));
    if (movingSetext && sepBeforeMoved.length < 2) {
      sepBeforeMoved = "\n\n";
    }

    const eofNl = precedingNewlineCount(state, docLen);
    const eofTrail = "\n".repeat(eofNl);
    const eofBodyEnd = docLen - eofNl;

    const deleteReplacement =
      afterSourceIsSetext &&
      needsBlankLineBeforeSetext(state, secFrom, frontMatterEnd)
        ? "\n"
        : "";
    const delta = deleteReplacement.length - (secTo - secFrom);

    return {
      changes: [
        {
          from: secFrom,
          to: secTo,
          insert: deleteReplacement,
        },
        {
          from: eofBodyEnd,
          to: docLen,
          insert: sepBeforeMoved + movedBody + eofTrail,
        },
      ],
      newHeadingPos: eofBodyEnd + delta + sepBeforeMoved.length,
      newHeadingIndex,
    };
  }

  // Case 3: Internal move (neither source nor destination touches EOF).
  let movedInsert = rawMoved;
  if (targetIsSetext && trailingNewlineCount(movedInsert) < 2) {
    movedInsert += "\n";
  }

  const leadingBeforeInsert =
    movingSetext && needsBlankLineBeforeSetext(state, insertPos, frontMatterEnd)
      ? "\n"
      : "";
  const deleteReplacement =
    afterSourceIsSetext &&
    needsBlankLineBeforeSetext(state, secFrom, frontMatterEnd)
      ? "\n"
      : "";

  if (insertPos < secFrom) {
    return {
      changes: [
        {
          from: insertPos,
          to: insertPos,
          insert: leadingBeforeInsert + movedInsert,
        },
        {
          from: secFrom,
          to: secTo,
          insert: deleteReplacement,
        },
      ],
      newHeadingPos: insertPos + leadingBeforeInsert.length,
      newHeadingIndex,
    };
  }

  const delta = deleteReplacement.length - (secTo - secFrom);
  return {
    changes: [
      {
        from: secFrom,
        to: secTo,
        insert: deleteReplacement,
      },
      {
        from: insertPos,
        to: insertPos,
        insert: leadingBeforeInsert + movedInsert,
      },
    ],
    newHeadingPos: insertPos + delta + leadingBeforeInsert.length,
    newHeadingIndex,
  };
}
