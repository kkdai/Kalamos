import {
  Compartment,
  type EditorState,
  type Extension,
  type StateEffect,
} from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";

/**
 * #224: the code block toolbar (and its language picker) loads after startup
 * so the main chunk stays small. The compartment starts empty; once the module
 * has loaded it is filled with the real extension, for every editor state
 * (tab) the view shows.
 */

const slot = new Compartment();
const EMPTY: Extension = [];

let loaded: Extension | null = null;
let loading: Promise<Extension> | null = null;

function loadToolbar(): Promise<Extension> {
  loading ??= import("./code-block-toolbar").then((m) => {
    loaded = m.codeToolbarExtension;
    return loaded;
  });
  return loading;
}

/**
 * Once the toolbar chunk has loaded, install it into a tab state before
 * `view.setState` mounts it so the toolbar and spacer are present immediately
 * without an extra microtask reconfigure (#239).
 */
export function syncCodeToolbarEffect(
  state: EditorState,
): StateEffect<unknown> | null {
  if (!loaded || slot.get(state) !== EMPTY) return null;
  return slot.reconfigure(loaded);
}

const installer = ViewPlugin.fromClass(
  class {
    private destroyed = false;

    constructor(private readonly view: EditorView) {
      this.install();
    }

    update(): void {
      if (slot.get(this.view.state) === EMPTY) this.install();
    }

    private install(): void {
      void loadToolbar().then((extension) => {
        if (this.destroyed || slot.get(this.view.state) !== EMPTY) return;
        this.view.dispatch({ effects: slot.reconfigure(extension) });
      });
    }

    destroy(): void {
      this.destroyed = true;
    }
  },
);

export const codeToolbarLazyExtension: Extension = [slot.of(EMPTY), installer];
