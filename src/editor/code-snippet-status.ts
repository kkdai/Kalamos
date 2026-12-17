/**
 * #225: is a snippet's copy still the source file's text?
 *
 * Built like the broken link check (#186): a stale-while-revalidate cache
 * outside the editor, a debounced ViewPlugin that fills it for the visible
 * blocks, and synchronous lookups for decorations and the toolbar. Typing
 * never reads a file: only a block whose `file` has no cache entry (or whose
 * entry went stale on window focus, a save or a folder change) causes a read.
 * Nothing is ever written to the document from here.
 */

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { type Extension, Facet, StateEffect } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { t } from "../i18n";
import type { SourceFileResult } from "../ipc";
import { type CodeBlock, describeBlock } from "./code-block-ops";
import {
  compareSnippet,
  resolveSnippetPath,
  type SnippetStatus,
  snippetCopy,
} from "./code-snippet";
import { imageDocPathField } from "./images";
import { normalizeSlashPath } from "./link-autocomplete";

const CACHE_LIMIT = 200;
// The same pacing as the broken link check (#186).
const BROKEN_LINK_TYPING_DEBOUNCE_MS = 280;
const BROKEN_LINK_VIEW_DEBOUNCE_MS = 60;

export interface SnippetSourceProvider {
  /** Cached read of `path`, or undefined when never read. */
  getCached: (path: string) => SourceFileResult | undefined;
  /** True when `path` has no entry or a stale one and is not being read. */
  needsLoad: (path: string) => boolean;
  /** Read the stale / missing paths; resolves true when something changed. */
  load: (paths: readonly string[]) => Promise<boolean>;
  /** Read `path` now (ignoring the cache) and keep the result in it. */
  readFresh: (path: string) => Promise<SourceFileResult>;
  subscribe: (listener: () => void) => () => void;
  /** Mark every entry stale (window focus, saves, folder changes) and tell subscribers. */
  invalidate: () => void;
}

export interface SnippetSourceDeps {
  readSource: (path: string) => Promise<SourceFileResult>;
}

function sameResult(a: SourceFileResult, b: SourceFileResult): boolean {
  return a.status === b.status && a.content === b.content;
}

export function createSnippetSourceProvider(
  deps: SnippetSourceDeps,
): SnippetSourceProvider {
  interface Entry {
    result: SourceFileResult;
    generation: number;
  }
  const cache = new Map<string, Entry>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  let generation = 1;

  const keyOf = (path: string) => normalizeSlashPath(path);

  function store(key: string, result: SourceFileResult, gen: number): boolean {
    const prev = cache.get(key);
    cache.delete(key);
    cache.set(key, { result, generation: gen });
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return !prev || !sameResult(prev.result, result);
  }

  async function readInto(path: string): Promise<boolean> {
    const key = keyOf(path);
    const gen = generation;
    inFlight.add(key);
    try {
      const result = await deps.readSource(path);
      return store(key, result, gen);
    } catch {
      return false; // transient: keep what we have
    } finally {
      inFlight.delete(key);
    }
  }

  return {
    getCached: (path) => cache.get(keyOf(path))?.result,
    needsLoad: (path) => {
      const key = keyOf(path);
      if (!key || inFlight.has(key)) return false;
      const entry = cache.get(key);
      return !entry || entry.generation < generation;
    },
    async load(paths) {
      const todo = [...new Set(paths.map(keyOf))].filter((key) => {
        if (!key || inFlight.has(key)) return false;
        const entry = cache.get(key);
        return !entry || entry.generation < generation;
      });
      if (todo.length === 0) return false;
      const changed = await Promise.all(todo.map((p) => readInto(p)));
      return changed.some(Boolean);
    },
    async readFresh(path) {
      const key = keyOf(path);
      const gen = generation;
      const result = await deps.readSource(path);
      store(key, result, gen);
      return result;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    invalidate() {
      generation++;
      for (const l of listeners) {
        try {
          l();
        } catch {
          // Isolate subscriber failures.
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Editor wiring
// ---------------------------------------------------------------------------

/** What the app gives the editor: the source cache and the dialog that picks lines. */
export interface CodeSnippetHost {
  provider: SnippetSourceProvider;
  /** Open the "pick lines" dialog for the block at `blockFrom` (the toolbar's 重新選取範圍). */
  reselect: (view: EditorView, blockFrom: number) => void | Promise<void>;
}

export const codeSnippetHostFacet = Facet.define<
  CodeSnippetHost,
  CodeSnippetHost | null
>({ combine: (values) => values[values.length - 1] ?? null });

/** Fired after the cache changed so decorations and the toolbar read it again. */
export const snippetRefreshEffect = StateEffect.define<null>();

export function snippetStatusText(status: SnippetStatus): string {
  switch (status) {
    case "changed":
      return t("editor.codeSnippet.changed");
    case "missing":
      return t("editor.codeSnippet.missing");
    case "out-of-range":
      return t("editor.codeSnippet.outOfRange");
    case "unreadable":
      return t("editor.codeSnippet.unreadable");
    case "ok":
      return "";
  }
}

export interface SnippetState {
  status: SnippetStatus;
  /** The resolved source path (null when a relative path cannot be resolved). */
  path: string | null;
}

/**
 * The status of the snippet in `block` from the cache: null when the block is
 * not a snippet, or nothing is known yet (never reports a state it has not seen).
 */
export function snippetStateOf(
  state: EditorState,
  block: CodeBlock,
): SnippetState | null {
  const file = block.info.file;
  if (file === null) return null;
  const host = state.facet(codeSnippetHostFacet);
  const docPath = state.field(imageDocPathField, false) ?? null;
  const path = resolveSnippetPath(docPath, file);
  if (path === null) return { status: "missing", path: null };
  if (!host) return null;
  const source = host.provider.getCached(path);
  if (!source) return null;
  return {
    status: compareSnippet(snippetCopy(state, block), source, block.info.lines),
    path,
  };
}

/** The snippet blocks (fenced blocks with `file="…"`) in `ranges`. */
export function collectSnippetBlocks(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
): CodeBlock[] {
  const out: CodeBlock[] = [];
  const tree = syntaxTree(state);
  for (const range of ranges) {
    tree.iterate({
      from: range.from,
      to: range.to,
      enter: (ref) => {
        if (ref.name !== "FencedCode") return undefined;
        const block = describeBlock(state, ref.node);
        if (block.info.file !== null) out.push(block);
        return false;
      },
    });
  }
  return out;
}

function wantedPaths(view: EditorView): string[] {
  const docPath = view.state.field(imageDocPathField, false) ?? null;
  const out: string[] = [];
  for (const block of collectSnippetBlocks(view.state, view.visibleRanges)) {
    const path = resolveSnippetPath(docPath, block.info.file ?? "");
    if (path !== null) out.push(path);
  }
  return out;
}

const codeSnippetStatusPlugin = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private destroyed = false;
    private unsubscribe: (() => void) | null = null;
    private provider: SnippetSourceProvider | null = null;

    constructor(private view: EditorView) {
      this.sync();
      this.schedule(BROKEN_LINK_VIEW_DEBOUNCE_MS);
    }

    private sync(): void {
      const next =
        this.view.state.facet(codeSnippetHostFacet)?.provider ?? null;
      if (next === this.provider) return;
      this.unsubscribe?.();
      this.provider = next;
      this.unsubscribe =
        next?.subscribe(() => {
          if (this.destroyed) return;
          this.schedule(BROKEN_LINK_VIEW_DEBOUNCE_MS);
        }) ?? null;
    }

    private schedule(delay: number): void {
      if (this.destroyed || !this.provider) return;
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.run();
      }, delay);
    }

    private async run(): Promise<void> {
      const provider = this.provider;
      if (this.destroyed || !provider) return;
      if (this.view.composing) {
        this.schedule(BROKEN_LINK_TYPING_DEBOUNCE_MS);
        return;
      }
      const stale = wantedPaths(this.view).filter((p) => provider.needsLoad(p));
      if (stale.length === 0) return;
      const changed = await provider.load(stale);
      if (this.destroyed || !changed) return;
      try {
        this.view.dispatch({ effects: snippetRefreshEffect.of(null) });
      } catch {
        // The view was destroyed meanwhile.
      }
    }

    update(update: ViewUpdate): void {
      this.sync();
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.transactions.some((tr) => tr.reconfigured)
      ) {
        // Typing waits for a quiet moment; it only reads when a `file` has no cache entry.
        this.schedule(
          update.docChanged
            ? BROKEN_LINK_TYPING_DEBOUNCE_MS
            : BROKEN_LINK_VIEW_DEBOUNCE_MS,
        );
      }
    }

    destroy(): void {
      this.destroyed = true;
      if (this.timer !== null) clearTimeout(this.timer);
      this.unsubscribe?.();
    }
  },
);

export const codeSnippetStatusExtension: Extension = [codeSnippetStatusPlugin];
