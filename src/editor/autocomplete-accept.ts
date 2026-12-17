/**
 * #232: accept the highlighted autocomplete option the moment the menu is on
 * screen.
 *
 * CodeMirror's `acceptCompletion` refuses for `interactionDelay` (75 ms) after a
 * tooltip opens, and the key then falls through (Enter inserts a newline). A
 * fast typist or a slow machine lands in that window. Every autocomplete
 * source in Kalamos registers its accept keys here (`acceptCompletionOn`)
 * instead of relying on CodeMirror's default keymap; `npm run check:rules`
 * (`autocomplete-accept`) fails a file that calls `autocompletion(` without it.
 * The global `interactionDelay` stays untouched.
 */

import {
  type Completion,
  completionStatus,
  currentCompletions,
  pickedCompletion,
  selectedCompletionIndex,
} from "@codemirror/autocomplete";
import { type EditorState, type Extension, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";

export interface AcceptableCompletionSource<C extends Completion> {
  /** True for options this source produced; other sources' options are left alone. */
  owns(option: Completion | undefined): option is C;
  /** What the option replaces right now, or null when the source no longer applies. */
  range(state: EditorState): { from: number; to: number } | null;
  /** Keys that accept the option. Default: Enter. */
  keys?: readonly string[];
}

/** Applies the selected option of `source` immediately; false when there is nothing to apply. */
export function acceptCompletionNow<C extends Completion>(
  view: EditorView,
  source: AcceptableCompletionSource<C>,
): boolean {
  const { state } = view;
  if (state.readOnly || view.composing || view.compositionStarted) return false;
  if (completionStatus(state) !== "active") return false;
  const index = selectedCompletionIndex(state);
  const option = index === null ? undefined : currentCompletions(state)[index];
  if (!source.owns(option)) return false;
  const range = source.range(state);
  if (!range) return false;
  if (typeof option.apply === "function") {
    option.apply(view, option, range.from, range.to);
    return true;
  }
  const insert = option.apply ?? option.label;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: { anchor: range.from + insert.length },
    scrollIntoView: true,
    userEvent: "input.complete",
    annotations: pickedCompletion.of(option),
  });
  return true;
}

/** Keymap (highest precedence) that accepts `source`'s selected option without the 75 ms wait. */
export function acceptCompletionOn<C extends Completion>(
  source: AcceptableCompletionSource<C>,
): Extension {
  return Prec.highest(
    keymap.of(
      (source.keys ?? ["Enter"]).map((key) => ({
        key,
        run: (view: EditorView) => acceptCompletionNow(view, source),
      })),
    ),
  );
}
