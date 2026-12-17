/**
 * #224: typing a space after the language of an opening fence lists the
 * options (`title=""`, `{}`), so nobody has to remember the syntax. Built on
 * the same autocompletion as link completion; it never opens while an IME is
 * composing.
 */

import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import { t } from "../i18n";
import { acceptCompletionOn } from "./autocomplete-accept";
import { findCodeBlock } from "./code-block-ops";

const FENCE_PREFIX_RE = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})/;

interface OptionSpec {
  label: string;
  insert: string;
  /** Characters back from the end of `insert` to put the cursor at. */
  cursorBack: number;
  /** Matches an option already present in the info string. */
  present: RegExp;
  detailKey:
    | "editor.codeBlock.optionTitle"
    | "editor.codeBlock.optionHighlight";
}

const OPTIONS: readonly OptionSpec[] = [
  {
    label: 'title=""',
    insert: 'title=""',
    cursorBack: 1,
    present: /(?:^|\s)title=/,
    detailKey: "editor.codeBlock.optionTitle",
  },
  {
    label: "{}",
    insert: "{}",
    cursorBack: 1,
    present: /(?:^|\s)\{[^}]*\}/,
    detailKey: "editor.codeBlock.optionHighlight",
  },
];

export function codeInfoCompletionSource(
  context: CompletionContext,
): CompletionResult | null {
  if (context.view?.composing || context.view?.compositionStarted) return null;
  const { state, pos } = context;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const fence = FENCE_PREFIX_RE.exec(before);
  if (!fence) return null;
  const afterFence = before.slice(fence[0].length);
  // Whitespace, then the word being typed (the first word is the language).
  const m = /\s(\S*)$/.exec(afterFence);
  if (!m) return null;
  const typed = afterFence.slice(0, m.index);
  // Not while typing inside a quoted title or between braces.
  if ((typed.match(/(?<!\\)"/g)?.length ?? 0) % 2 === 1) return null;
  if ((typed.match(/\{/g)?.length ?? 0) !== (typed.match(/\}/g)?.length ?? 0))
    return null;
  const partial = m[1];
  if (partial && !/^(?:t|ti|tit|titl|title|\{)$/.test(partial)) return null;

  const block = findCodeBlock(state, pos);
  if (!block || block.openLine !== line.number) return null;
  // The fence must be in front of the cursor, never the closing fence.
  if (pos < block.markTo) return null;

  const rest = line.text.slice(fence[0].length);
  const options: Completion[] = [];
  for (const spec of OPTIONS) {
    if (spec.present.test(rest)) continue;
    if (partial && !spec.label.startsWith(partial)) continue;
    options.push({
      label: spec.label,
      detail: t(spec.detailKey),
      type: "code-option",
      apply: (view, _completion, from, to) => {
        view.dispatch({
          changes: { from, to, insert: spec.insert },
          selection: { anchor: from + spec.insert.length - spec.cursorBack },
          userEvent: "input.complete",
        });
      },
    });
  }
  if (options.length === 0) return null;
  return {
    from: pos - partial.length,
    to: pos,
    options,
    filter: false,
  };
}

/** What accepting an option replaces: the word before the cursor. */
function codeOptionRange(state: EditorState): { from: number; to: number } {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const partial = /\S*$/.exec(line.text.slice(0, head - line.from))?.[0] ?? "";
  return { from: head - partial.length, to: head };
}

export const codeInfoAutocompleteExtension: Extension = [
  EditorState.languageData.of(() => [
    { autocomplete: codeInfoCompletionSource },
  ]),
  acceptCompletionOn({
    owns: (option): option is Completion => option?.type === "code-option",
    range: codeOptionRange,
  }),
];
