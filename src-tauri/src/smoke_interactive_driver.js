// Interactive verification driver (#199).
// Compiled into the binary ONLY when the `smoke-test` Cargo feature is enabled
// (never in release builds) and executed ONLY when `KALAMOS_SMOKE_MODE=interactive`.
// It polls `<KALAMOS_SMOKE_CTL_DIR>/cmd.json` (written by
// `.claude/skills/verify/verify.mjs`) and answers each command in `reply.json`.
(() => {
  const invoke = (cmd, args = {}) =>
    window.__TAURI_INTERNALS__.invoke(cmd, args);
  // Use host-side Rust sleep so `waitFor` and backoff stay responsive even when
  // WKWebView throttles or suspends `DOMTimer` (`setTimeout`) while occluded (#228).
  const sleep = (ms) =>
    invoke("smoke_ctl_sleep", { ms }).catch(
      () => new Promise((resolve) => setTimeout(resolve, ms)),
    );

  const editorEl = () =>
    document.querySelector("#editor-container .cm-content");

  function findEditorView(el) {
    if (!el) return null;
    // CodeMirror >= 6.40 stores the DocTile on `.cm-content` as `cmTile`
    // (`EditorView.findFromDOM` reads `cmTile.root.view`); earlier 6.x used
    // `cmView` (#237).
    return (
      el.cmTile?.root?.view ??
      el.cmTile?.view ??
      el.cmView?.view ??
      el.cmView?.rootView?.view ??
      null
    );
  }

  function readEditorDoc() {
    const el = editorEl();
    if (!el) {
      throw new Error(
        "read-doc: editor not mounted (#editor-container .cm-content not found)",
      );
    }
    const view = findEditorView(el);
    const doc = view?.state?.doc;
    if (!doc || typeof doc.toString !== "function") {
      throw new Error(
        "read-doc: cannot access CodeMirror EditorView state.doc (refusing to fall back to DOM text)",
      );
    }
    return doc.toString();
  }

  function textOf(el) {
    return (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  }

  function appState() {
    const status = document.querySelector("#status");
    const statusArea = document.querySelector("#status-area");
    const banner = document.querySelector(
      '[data-testid="external-change-banner"]',
    );
    const history = document.querySelector('[data-testid="history-modal"]');
    const tabs = Array.from(document.querySelectorAll(".k-tab")).map((el) => ({
      label: textOf(el.querySelector(".k-tab-label")),
      title: el.getAttribute("title") ?? "",
      active: el.getAttribute("data-active") === "true",
      dirty: el.getAttribute("data-dirty") === "true",
    }));
    return {
      status: {
        text: textOf(status),
        isError:
          status?.getAttribute("data-error") === "true" ||
          statusArea?.getAttribute("data-error") === "true",
      },
      tabs,
      banner: banner
        ? {
            visible: banner.dataset.visible === "true",
            kind: banner.dataset.kind ?? "",
            message: textOf(
              banner.querySelector('[data-testid="external-change-message"]'),
            ),
          }
        : null,
      historyModalOpen: Boolean(history),
      autocompleteOptions: Array.from(
        document.querySelectorAll(".cm-tooltip-autocomplete [role=option]"),
      ).map((o) => textOf(o)),
      brokenLinks: Array.from(
        document.querySelectorAll("[data-broken-link]"),
      ).map((o) => ({
        kind: o.getAttribute("data-broken-link"),
        reason: o.getAttribute("data-broken-reason"),
        text: textOf(o),
      })),
      jsErrors: window.__kalamosSmokeErrors ?? [],
    };
  }

  function insertText(text, at) {
    // A focused text field (code block toolbar, dialogs) takes the text, not the editor (#224).
    const field = document.activeElement;
    if (
      field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement
    ) {
      if (!document.execCommand("insertText", false, text)) {
        field.value += text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
    const content = editorEl();
    if (!content) throw new Error("editor not mounted");
    content.focus();
    if (at === "end") {
      const lines = content.querySelectorAll(".cm-line");
      const target = lines.length > 0 ? lines[lines.length - 1] : content;
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (!document.execCommand("insertText", false, text)) {
      content.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: text,
        }),
      );
    }
  }

  function pasteHtml(html, plain) {
    const content = editorEl();
    if (!content) throw new Error("editor not mounted");
    content.focus();
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    dt.setData("text/plain", plain ?? "");
    let ev = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    if (!ev.clipboardData?.getData("text/html")) {
      ev = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "clipboardData", { value: dt });
    }
    content.dispatchEvent(ev);
  }

  function pasteImage(base64, mime, name) {
    const content = editorEl();
    if (!content) throw new Error("editor not mounted");
    content.focus();
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], name || "clip.png", {
      type: mime || "image/png",
    });
    const dt = new DataTransfer();
    dt.items.add(file);
    let ev = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    if (!ev.clipboardData?.files?.length) {
      ev = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "clipboardData", { value: dt });
    }
    content.dispatchEvent(ev);
  }

  function pressKey(spec) {
    const target = document.activeElement ?? document.body;
    const init = {
      key: spec.key,
      code: spec.code ?? "",
      metaKey: Boolean(spec.meta),
      ctrlKey: Boolean(spec.ctrl),
      shiftKey: Boolean(spec.shift),
      altKey: Boolean(spec.alt),
      bubbles: true,
      cancelable: true,
    };
    target.dispatchEvent(new KeyboardEvent("keydown", init));
    target.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  function findClickable(args) {
    if (args.selector) {
      const all = Array.from(document.querySelectorAll(args.selector));
      const el = args.text
        ? all.find((e) => textOf(e).includes(args.text))
        : all[0];
      if (!el) throw new Error(`no element for ${JSON.stringify(args)}`);
      return el;
    }
    if (args.text) {
      const all = Array.from(
        document.querySelectorAll(
          "button, [role=button], [role=option], a, .k-tab",
        ),
      );
      const el = all.find((e) => textOf(e).includes(args.text));
      if (!el) throw new Error(`no clickable with text ${args.text}`);
      return el;
    }
    throw new Error("click needs selector and/or text");
  }

  async function waitFor(args) {
    const timeout = args.timeoutMs ?? 10000;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      let ok = false;
      if (args.selector) {
        const all = Array.from(document.querySelectorAll(args.selector));
        ok = args.text
          ? all.some((e) => textOf(e).includes(args.text))
          : all.length > 0;
      } else if (args.docIncludes != null) {
        const el = editorEl();
        ok = el ? readEditorDoc().includes(args.docIncludes) : false;
      } else if (args.statusIncludes != null) {
        ok = appState().status.text.includes(args.statusIncludes);
      } else {
        throw new Error("wait needs selector, docIncludes or statusIncludes");
      }
      if (args.gone ? !ok : ok)
        return { waitedMs: timeout - (deadline - Date.now()) };
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${JSON.stringify(args)}`);
  }

  async function handle(cmd) {
    const a = cmd.args ?? {};
    switch (cmd.op) {
      case "ping":
        return { pong: true };
      case "doctor": {
        const config = await invoke("smoke_get_config");
        const ready = await invoke("smoke_is_frontend_ready");
        const rect = await invoke("smoke_get_window_rect");
        return {
          mode: config.mode,
          pid: config.pid,
          appNapDisabled: Boolean(config.appNapDisabled),
          runId: config.runId,
          frontendReady: ready,
          editorMounted: Boolean(editorEl()),
          title: rect.title,
          windowRect: rect,
          state: appState(),
        };
      }
      case "state":
        return appState();
      case "open":
        await invoke("smoke_open_files", { paths: a.paths });
        return {};
      case "type":
        insertText(a.text, a.at ?? "cursor");
        return {};
      case "paste-html":
        pasteHtml(a.html, a.plain);
        return {};
      case "paste-image":
        pasteImage(a.base64, a.mime, a.name);
        return {};
      case "menu":
        await invoke("smoke_emit_menu_action", {
          action: a.action,
          arg: a.arg ?? null,
        });
        return {};
      case "key":
        pressKey(a);
        return {};
      case "read-doc":
        return { text: readEditorDoc() };
      case "focus": {
        // Dispatch synthetic window/document events inside the WebView so
        // focus-driven checks (snippet sync, external changes, broken links)
        // run without activating the macOS app or stealing OS focus (#244).
        const focusEvent =
          typeof FocusEvent === "function"
            ? new FocusEvent("focus")
            : new Event("focus");
        window.dispatchEvent(focusEvent);
        document.dispatchEvent(
          new Event("visibilitychange", { bubbles: true }),
        );
        return {
          dispatched: ["window:focus", "document:visibilitychange"],
          hidden: document.hidden,
        };
      }
      case "blur": {
        const blurEvent =
          typeof FocusEvent === "function"
            ? new FocusEvent("blur")
            : new Event("blur");
        window.dispatchEvent(blurEvent);
        return {
          dispatched: ["window:blur"],
          hidden: document.hidden,
        };
      }
      case "click":
        if (a.meta) {
          // Cmd+click (follow a link in the editor): a click event carrying the modifier.
          findClickable(a).dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              metaKey: true,
            }),
          );
        } else {
          const target = findClickable(a);
          if (
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement
          ) {
            target.focus();
          }
          target.click();
        }
        return {};
      case "rename": {
        // Same path as a user: right-click the sidebar row, "Rename", type, Enter (#216).
        const row = Array.from(
          document.querySelectorAll(
            '[data-testid="file-item"], [data-testid="folder-item"]',
          ),
        ).find((e) => e.dataset.path === a.path);
        if (!row) throw new Error(`no sidebar row for ${a.path}`);
        row.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
        const item = document.querySelector(
          '[data-testid="context-menu-rename"]',
        );
        if (!item) throw new Error("rename context menu item not found");
        item.click();
        await waitFor({
          selector: '[data-testid="sidebar-inline-input"]',
          timeoutMs: 3000,
        });
        const input = document.querySelector(
          '[data-testid="sidebar-inline-input"]',
        );
        input.value = a.name;
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        );
        return {};
      }
      case "query": {
        const els = Array.from(document.querySelectorAll(a.selector));
        return {
          count: els.length,
          items: els.slice(0, a.limit ?? 50).map((e) => ({
            text: textOf(e),
            attrs: Object.fromEntries(
              Array.from(e.attributes).map((x) => [x.name, x.value]),
            ),
          })),
        };
      }
      case "wait":
        return await waitFor(a);
      case "set-save-path":
        await invoke("smoke_set_next_save_path", { path: a.path });
        return {};
      case "screenshot":
        // WebKit renders the page itself; the screen is never captured (#219).
        return await invoke("smoke_capture_webview", { path: a.path });
      case "window-rect":
        return await invoke("smoke_get_window_rect");
      default:
        throw new Error(`unknown op: ${cmd.op}`);
    }
  }

  async function loop() {
    let expectedRunId = null;
    for (;;) {
      try {
        if (!expectedRunId) {
          const cfg = await invoke("smoke_get_config");
          expectedRunId = cfg?.runId || null;
        }
        // `smoke_ctl_poll` long-polls on a Rust thread (up to 25 s) and
        // validates `runId` so we do not rely on WebKit's `setTimeout` while
        // idle (#228, #230).
        const raw = await invoke("smoke_ctl_poll");
        if (!raw) continue;
        const cmd = JSON.parse(raw);
        let reply;
        if (!expectedRunId || cmd.runId !== expectedRunId) {
          reply = {
            id: cmd.id,
            runId: expectedRunId ?? "",
            ok: false,
            error: `runId mismatch: driver expects '${expectedRunId ?? "<unset>"}', command carried '${cmd.runId ?? "<missing>"}'`,
          };
        } else {
          try {
            reply = {
              id: cmd.id,
              runId: expectedRunId,
              ok: true,
              result: await handle(cmd),
            };
          } catch (err) {
            reply = {
              id: cmd.id,
              runId: expectedRunId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }
        await invoke("smoke_ctl_reply", { replyJson: JSON.stringify(reply) });
      } catch (err) {
        console.error("interactive driver poll failed", err);
        await sleep(500);
      }
    }
  }

  const start = () => void loop();
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
