/**
 * #232: an open autocomplete menu answers Enter, Tab, ↑ and ↓ at once.
 *
 * CodeMirror's `acceptCompletion` and `moveCompletionSelection` refuse for
 * `interactionDelay` (75 ms) after a tooltip opens, and the key then falls
 * through (Enter inserts a newline). A fast typist or a slow machine lands in
 * that window. Every autocomplete source in Kalamos registers its keys here
 * (`acceptCompletionOn`) instead of relying on CodeMirror's default keymap;
 * `npm run check:rules` (`autocomplete-accept`) fails a file that registers a
 * completion source without it. The global `interactionDelay` stays untouched.
 */

import {
  type Completion,
  completionStatus,
  currentCompletions,
  pickedCompletion,
  selectedCompletionIndex,
  setSelectedCompletion,
} from "@codemirror/autocomplete";
import { type EditorState, type Extension, Prec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isImeKey } from "../ime";

export interface AcceptableCompletionSource<C extends Completion> {
  /** True for options this source produced; other sources' options are left alone. */
  owns(option: Completion | undefined): option is C;
  /** What the option replaces right now, or null when the source no longer applies. */
  range(state: EditorState): { from: number; to: number } | null;
  /** Keys that accept the option. Default: Enter and Tab. */
  acceptKeys?: readonly string[];
}

function ownOption<C extends Completion>(
  view: EditorView,
  source: AcceptableCompletionSource<C>,
): { option: C; index: number | null } | null {
  const { state } = view;
  if (state.readOnly || view.composing || view.compositionStarted) return null;
  if (completionStatus(state) !== "active") return null;
  const options = currentCompletions(state);
  const index = selectedCompletionIndex(state);
  const option = options[index ?? 0];
  return source.owns(option) ? { option, index } : null;
}

/** Applies the selected option of `source` immediately; false when there is nothing to apply. */
export function acceptCompletionNow<C extends Completion>(
  view: EditorView,
  source: AcceptableCompletionSource<C>,
): boolean {
  const own = ownOption(view, source);
  if (!own || own.index === null) return false;
  const { option } = own;
  const range = source.range(view.state);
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

/** Moves the highlight of `source`'s menu by one, wrapping around, with no delay. */
export function moveCompletionNow<C extends Completion>(
  view: EditorView,
  source: AcceptableCompletionSource<C>,
  forward: boolean,
): boolean {
  const own = ownOption(view, source);
  if (!own) return false;
  const count = currentCompletions(view.state).length;
  const next =
    own.index === null
      ? forward
        ? 0
        : count - 1
      : (own.index + (forward ? 1 : -1) + count) % count;
  view.dispatch({ effects: setSelectedCompletion(next) });
  return true;
}

/**
 * Highest-precedence keydown handler: accept keys apply `source`'s selected
 * option, ↑ / ↓ move the highlight, both without the 75 ms wait. A keydown that
 * belongs to an IME composition is never handled (`isImeKey`).
 */
export function acceptCompletionOn<C extends Completion>(
  source: AcceptableCompletionSource<C>,
): Extension {
  const acceptKeys = source.acceptKeys ?? ["Enter", "Tab"];
  return Prec.highest(
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
          return false;
        }
        if (isImeKey(event, view.composing || view.compositionStarted)) {
          return false;
        }
        let handled = false;
        if (acceptKeys.includes(event.key)) {
          handled = acceptCompletionNow(view, source);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          handled = moveCompletionNow(view, source, event.key === "ArrowDown");
        }
        if (handled) event.preventDefault();
        return handled;
      },
    }),
  );
}
