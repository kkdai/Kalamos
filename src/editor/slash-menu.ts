/**
 * #226: `/` insert menu CodeMirror extension (thin startup shell).
 *
 * The registry, context checks, fuzzy search, icons, CSS, and slash-only
 * insert commands live in `slash-menu-registry.ts` and are loaded lazily on
 * the first `/` trigger so startup bundle size stays minimal.
 */

import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  completionStatus,
  currentCompletions,
  selectedCompletionIndex,
  setSelectedCompletion,
} from "@codemirror/autocomplete";
import { EditorState, type Extension, Facet, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import type { ReplaceRange } from "./paragraph-commands";
import type { SlashCompletion } from "./slash-menu-registry";

export type SlashRegistryModule = typeof import("./slash-menu-registry");

let registryPromise: Promise<SlashRegistryModule> | null = null;
let loadedRegistry: SlashRegistryModule | null = null;

/** Loads the slash menu registry + CSS chunk lazily once. */
export function loadSlashMenuRegistry(): Promise<SlashRegistryModule> {
  if (loadedRegistry) return Promise.resolve(loadedRegistry);
  if (!registryPromise) {
    registryPromise = import("./slash-menu-registry").then((mod) => {
      loadedRegistry = mod;
      return mod;
    });
    registryPromise.catch(() => {
      registryPromise = null;
    });
  }
  return registryPromise;
}

/** Returns the loaded registry synchronously if already cached, else null. */
export function getLoadedSlashMenuRegistry(): SlashRegistryModule | null {
  return loadedRegistry;
}

/** True after the lazy slash-menu chunk has been loaded (for lazy-load tests). */
export function isSlashMenuRegistryLoaded(): boolean {
  return loadedRegistry !== null;
}

/** Controlled by the `slashMenu` preference (default true). */
export const slashMenuEnabledFacet = Facet.define<boolean, boolean>({
  combine: (values) => values[values.length - 1] ?? true,
});

export type SlashMenuActionRunner = (
  actionId: string,
  replaceRange: ReplaceRange,
) => unknown;

/** Wired by `src/main.ts` to dispatch through `menu.dispatch(...)`. */
export const slashMenuActionRunnerFacet = Facet.define<
  SlashMenuActionRunner,
  SlashMenuActionRunner | null
>({
  combine: (values) => values[values.length - 1] ?? null,
});

export interface SlashTriggerMatch {
  from: number;
  to: number;
  query: string;
}

const SLASH_LINE_BEFORE_RE = /^([ \t]*)\/([^/\s]*)$/;

export function matchSlashTrigger(
  state: EditorState,
  pos: number,
): SlashTriggerMatch | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const m = SLASH_LINE_BEFORE_RE.exec(before);
  if (!m) return null;
  if (state.sliceDoc(pos, line.to).trim().length > 0) return null;
  return { from: line.from + m[1].length, to: pos, query: m[2] };
}

function isSlashCompletion(
  completion: Completion | undefined,
): completion is SlashCompletion {
  return Boolean(
    completion &&
      typeof (completion as Partial<SlashCompletion>).slashItemId === "string",
  );
}

function dispatchSlashAction(
  view: EditorView,
  actionId: string,
  replaceRange: ReplaceRange,
): void {
  const runner = view.state.facet(slashMenuActionRunnerFacet);
  if (runner) runner(actionId, replaceRange);
}

export function slashCompletionSource(
  context: CompletionContext,
): CompletionResult | null | Promise<CompletionResult | null> {
  if (context.state.readOnly) return null;
  if (!context.state.facet(slashMenuEnabledFacet)) return null;
  if (context.view?.composing || context.view?.compositionStarted) return null;

  const match = matchSlashTrigger(context.state, context.pos);
  if (!match) return null;

  if (loadedRegistry) {
    return loadedRegistry.buildSlashCompletionResult(
      context.state,
      match,
      dispatchSlashAction,
    );
  }

  return loadSlashMenuRegistry().then((reg) => {
    if (context.aborted) return null;
    return reg.buildSlashCompletionResult(
      context.state,
      match,
      dispatchSlashAction,
    );
  });
}

/**
 * Enter picks the highlighted slash item. CodeMirror's own `acceptCompletion`
 * refuses for `interactionDelay` (75 ms) after the tooltip opens, and Enter then
 * falls through and inserts a newline. On a slow machine, typing `/code` and
 * Enter straight away lands in that window, so the menu closed with nothing
 * inserted. Once the menu is on screen, Enter always applies the selection.
 */
export function acceptSlashCompletion(view: EditorView): boolean {
  const { state } = view;
  if (state.readOnly || view.composing || view.compositionStarted) return false;
  if (completionStatus(state) === null) return false;
  const index = selectedCompletionIndex(state);
  const option = index === null ? undefined : currentCompletions(state)[index];
  if (!isSlashCompletion(option) || typeof option.apply !== "function") {
    return false;
  }
  const match = matchSlashTrigger(state, state.selection.main.head);
  if (!match) return false;
  option.apply(view, option, match.from, match.to);
  return true;
}

/** ↑ / ↓ have the same 75 ms refusal as Enter; here they always move the highlight. */
function moveSlashSelection(forward: boolean) {
  return (view: EditorView): boolean => {
    const { state } = view;
    if (state.readOnly || view.composing || view.compositionStarted) {
      return false;
    }
    if (completionStatus(state) === null) return false;
    const options = currentCompletions(state);
    if (!isSlashCompletion(options[0])) return false;
    const index = selectedCompletionIndex(state);
    const next =
      index === null
        ? forward
          ? 0
          : options.length - 1
        : (index + (forward ? 1 : -1) + options.length) % options.length;
    view.dispatch({ effects: setSelectedCompletion(next) });
    return true;
  };
}

const slashAcceptKeymap = Prec.highest(
  keymap.of([
    { key: "Enter", run: acceptSlashCompletion },
    { key: "ArrowDown", run: moveSlashSelection(true) },
    { key: "ArrowUp", run: moveSlashSelection(false) },
  ]),
);

const slashLanguageData = EditorState.languageData.of(() => [
  { autocomplete: slashCompletionSource },
]);

export const slashMenuExtension: Extension = [
  slashLanguageData,
  slashAcceptKeymap,
  autocompletion({
    icons: false,
    tooltipClass: (state) => {
      const completions = currentCompletions(state);
      return completions.length > 0 && isSlashCompletion(completions[0])
        ? "k-slash-tooltip"
        : "";
    },
    optionClass: (completion) =>
      isSlashCompletion(completion) ? "k-slash-option" : "",
    addToOptions: [
      {
        position: 20,
        render: (completion, _state, view) => {
          if (!isSlashCompletion(completion) || !loadedRegistry) return null;
          return loadedRegistry.renderSlashIcon(
            completion.slashIcon,
            completion.slashItemId,
            view.dom.ownerDocument,
          );
        },
      },
      {
        position: 90,
        render: (completion, _state, view) => {
          if (!isSlashCompletion(completion) || !loadedRegistry) return null;
          return loadedRegistry.renderSlashShortcut(
            completion.slashShortcut,
            view.dom.ownerDocument,
          );
        },
      },
    ],
  }),
];
