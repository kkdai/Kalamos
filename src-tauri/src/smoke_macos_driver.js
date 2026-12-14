// Self-driving real-app smoke test script for macOS.
// Compiled into the binary ONLY when the `smoke-test` Cargo feature is enabled
// (never in release builds) and executed ONLY when `KALAMOS_SMOKE_MODE=macos`.
(() => {
  const invoke = (cmd, args = {}) =>
    window.__TAURI_INTERNALS__.invoke(cmd, args);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitFor(label, predicate, timeoutMs = 20000, intervalMs = 80) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        const result = await predicate();
        if (result) return result;
      } catch (err) {
        if (err?.__smokeFatal) {
          throw err;
        }
        lastError = err;
      }
      await sleep(intervalMs);
    }
    const detail = lastError ? ` (last error: ${String(lastError)})` : "";
    throw new Error(`Timed out waiting for: ${label}${detail}`);
  }

  function fatalError(message) {
    const err = new Error(message);
    err.__smokeFatal = true;
    return err;
  }

  function getEditorText() {
    const el = document.querySelector("#editor-container .cm-content");
    return el ? (el.textContent ?? "") : "";
  }

  function getStatusInfo() {
    const status = document.querySelector("#status");
    const statusArea = document.querySelector("#status-area");
    const actionBtn = document.querySelector(".k-status-action");
    return {
      text: status?.textContent?.trim() ?? "",
      isError:
        status?.getAttribute("data-error") === "true" ||
        statusArea?.getAttribute("data-error") === "true",
      actionVisible: Boolean(actionBtn && !actionBtn.hasAttribute("hidden")),
    };
  }

  function getTabsInfo() {
    const bar = document.querySelector(".k-tabbar");
    const visible = bar?.getAttribute("data-visible") === "true";
    const tabs = Array.from(document.querySelectorAll(".k-tab")).map((el) => ({
      label: el.querySelector(".k-tab-label")?.textContent?.trim() ?? "",
      title: el.getAttribute("title") ?? "",
      active: el.getAttribute("data-active") === "true",
      dirty: el.getAttribute("data-dirty") === "true",
    }));
    return { visible, tabs };
  }

  function computeTargetWindowRect(initial) {
    const scale =
      Number.isFinite(initial.scaleFactor) && initial.scaleFactor > 0
        ? initial.scaleFactor
        : 1;
    const work = initial.monitor?.workArea ?? {
      x: 0,
      y: Math.round(40 * scale),
      width: Math.round(1440 * scale),
      height: Math.round(900 * scale),
    };
    const marginX = Math.round(60 * scale);
    const marginY = Math.round(50 * scale);
    const maxW = Math.max(
      Math.round(520 * scale),
      work.width - Math.round(120 * scale),
    );
    const maxH = Math.max(
      Math.round(420 * scale),
      work.height - Math.round(120 * scale),
    );
    let width = Math.min(Math.round(820 * scale), maxW);
    let height = Math.min(Math.round(600 * scale), maxH);
    if (
      Math.abs(width - initial.width) < Math.round(30 * scale) &&
      Math.abs(height - initial.height) < Math.round(30 * scale)
    ) {
      width = Math.max(Math.round(640 * scale), width - Math.round(80 * scale));
      height = Math.max(
        Math.round(480 * scale),
        height - Math.round(60 * scale),
      );
    }
    let x = work.x + marginX;
    let y = work.y + marginY;
    if (
      Math.abs(x - initial.x) < Math.round(30 * scale) &&
      Math.abs(y - initial.y) < Math.round(30 * scale)
    ) {
      x = Math.min(
        work.x + Math.max(0, work.width - width - Math.round(20 * scale)),
        x + Math.round(70 * scale),
      );
      y = Math.min(
        work.y + Math.max(0, work.height - height - Math.round(20 * scale)),
        y + Math.round(50 * scale),
      );
    }
    return { x, y, width, height };
  }

  function insertTextAtEndOfEditor(text) {
    const content = document.querySelector("#editor-container .cm-content");
    if (!content) {
      throw fatalError("Missing #editor-container .cm-content element");
    }
    content.focus();
    const lines = content.querySelectorAll(".cm-line");
    const target = lines.length > 0 ? lines[lines.length - 1] : content;
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const inserted = document.execCommand("insertText", false, text);
    if (!inserted) {
      // Fallback for WebViews that ignore execCommand: fire real InputEvent.
      const ev = new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: text,
      });
      content.dispatchEvent(ev);
    }
  }

  function dispatchHtmlPasteAtEndOfEditor(html, plain) {
    const content = document.querySelector("#editor-container .cm-content");
    if (!content) {
      throw fatalError("Missing #editor-container .cm-content element");
    }
    insertTextAtEndOfEditor("\n\n");
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    dt.setData("text/plain", plain);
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

  async function waitUntilAppReady() {
    await waitFor(
      "app frontend initialization",
      async () => {
        const ready = await invoke("smoke_is_frontend_ready");
        if (!ready) return false;
        const editor = document.querySelector("#editor-container .cm-content");
        return Boolean(editor);
      },
      30000,
    );
  }

  function assertNoJsErrors(stage) {
    const errs = window.__kalamosSmokeErrors ?? [];
    if (errs.length > 0) {
      throw fatalError(
        `Unexpected JS error(s) at ${stage}: ${JSON.stringify(errs)}`,
      );
    }
  }

  async function runPhase1(config) {
    const steps = [];

    // Step 1: App launch, main window visible, no JS errors.
    await waitUntilAppReady();
    const initialRect = await invoke("smoke_get_window_rect");
    if (!(initialRect.width > 0 && initialRect.height > 0)) {
      throw fatalError(
        `Main window has non-positive size: ${JSON.stringify(initialRect)}`,
      );
    }
    assertNoJsErrors("step-1-launch");
    steps.push({ name: "launch", ok: true });

    // Step 2: Open test .md file via real open_with pipeline & verify display.
    await invoke("smoke_open_files", { paths: [config.primaryFile] });
    await waitFor(
      "primary markdown content displayed in editor",
      () => {
        const text = getEditorText();
        return (
          text.includes(config.primaryExpectedText) &&
          text.includes("粗體中文") &&
          text.includes("Hello Kalamos")
        );
      },
      20000,
    );
    assertNoJsErrors("step-2-open");
    steps.push({ name: "open-markdown", ok: true });

    // Step 3: Edit in editor and save via real file.save menu action -> IPC.
    insertTextAtEndOfEditor(`\n\n${config.editMarker}`);
    await waitFor(
      "edited text reflected in editor",
      () => getEditorText().includes(config.editMarker),
      10000,
    );

    await invoke("smoke_emit_menu_action", { action: "file.save", arg: null });
    await waitFor(
      "edited content saved to disk via IPC",
      async () => {
        const status = getStatusInfo();
        if (status.isError) {
          throw fatalError(`Save failed with status error: ${status.text}`);
        }
        const disk = await invoke("smoke_read_file_text", {
          path: config.primaryFile,
        });
        return disk.includes(config.editMarker);
      },
      15000,
    );
    assertNoJsErrors("step-3-edit-save");
    steps.push({ name: "edit-and-save", ok: true });

    // Step 3b: Smart Paste HTML (colspan table + <br> + list) in real app (#194),
    // exercising lazy chunk loading in the bundled production dist/.
    dispatchHtmlPasteAtEndOfEditor(config.pasteHtml, config.pastePlain);
    await waitFor(
      "smart-pasted HTML converted and reflected in editor",
      () => {
        assertNoJsErrors("step-3b-smart-paste-wait");
        const text = getEditorText();
        return text.includes("煙霧清單二") && text.includes("第二行");
      },
      20000,
    );

    await invoke("smoke_emit_menu_action", { action: "file.save", arg: null });
    await waitFor(
      "smart-pasted Markdown saved cleanly to disk via IPC",
      async () => {
        const status = getStatusInfo();
        if (status.isError) {
          throw fatalError(
            `Save after smart paste failed with status error: ${status.text}`,
          );
        }
        const disk = (
          await invoke("smoke_read_file_text", {
            path: config.primaryFile,
          })
        ).replace(/\r\n/g, "\n");
        return (
          disk.includes("| 合併欄 |  | 數值 |") &&
          disk.includes("| 第一行<br>第二行 | 項目甲 | 100 |") &&
          disk.includes("- 煙霧清單一\n- 煙霧清單二")
        );
      },
      15000,
    );
    assertNoJsErrors("step-3b-smart-paste");
    steps.push({ name: "smart-paste-html", ok: true });

    // Step 4: Export PDF via real file.exportPdf pipeline (with built-in fonts).
    await invoke("smoke_set_next_save_path", { path: config.pdfOut });
    await invoke("smoke_emit_menu_action", {
      action: "file.exportPdf",
      arg: null,
    });
    await waitFor(
      "PDF export completion",
      () => {
        const status = getStatusInfo();
        if (status.isError) {
          throw fatalError(
            `PDF export failed with status error: ${status.text}`,
          );
        }
        return status.actionVisible;
      },
      60000,
      150,
    );
    assertNoJsErrors("step-4-export-pdf");
    steps.push({ name: "export-pdf", ok: true });

    // Step 5a: Open second tab and move/resize window before clean close.
    await invoke("smoke_open_files", { paths: [config.secondaryFile] });
    await waitFor(
      "two tabs open with secondary tab active",
      () => {
        const { visible, tabs } = getTabsInfo();
        if (!visible || tabs.length !== 2) return false;
        const active = tabs.find((t) => t.active);
        return (
          active?.label === "smoke-secondary.md" &&
          getEditorText().includes(config.secondaryExpectedText)
        );
      },
      20000,
    );

    const beforeMoveRect = await invoke("smoke_get_window_rect");
    const targetRect = computeTargetWindowRect(beforeMoveRect);
    await invoke("smoke_set_window_rect", targetRect);

    let lastRect = null;
    let stableCount = 0;
    const settledRect = await waitFor(
      "window move and resize to settle",
      async () => {
        const current = await invoke("smoke_get_window_rect");
        const movedFromInitial =
          Math.abs(current.x - beforeMoveRect.x) >= 10 ||
          Math.abs(current.y - beforeMoveRect.y) >= 10 ||
          Math.abs(current.width - beforeMoveRect.width) >= 10 ||
          Math.abs(current.height - beforeMoveRect.height) >= 10;
        if (!movedFromInitial) return null;
        if (
          lastRect &&
          Math.abs(current.x - lastRect.x) <= 2 &&
          Math.abs(current.y - lastRect.y) <= 2 &&
          Math.abs(current.width - lastRect.width) <= 2 &&
          Math.abs(current.height - lastRect.height) <= 2
        ) {
          stableCount += 1;
        } else {
          stableCount = 0;
        }
        lastRect = current;
        return stableCount >= 2 ? current : null;
      },
      15000,
      100,
    );

    assertNoJsErrors("step-5a-prepare-restore");
    steps.push({ name: "prepare-restore", ok: true });

    return {
      ok: true,
      phase: 1,
      pid: config.pid,
      steps,
      initialRect: beforeMoveRect,
      targetRect,
      settledRect,
      tabs: getTabsInfo().tabs,
      errors: window.__kalamosSmokeErrors ?? [],
    };
  }

  async function runPhase2(config) {
    const steps = [];

    await waitUntilAppReady();
    assertNoJsErrors("phase-2-launch");

    // Verify restored tabs (#169).
    await waitFor(
      "restored two tabs with secondary tab active",
      () => {
        const { visible, tabs } = getTabsInfo();
        if (!visible || tabs.length !== 2) return false;
        const active = tabs.find((t) => t.active);
        return (
          tabs[0]?.label === "smoke-primary.md" &&
          tabs[1]?.label === "smoke-secondary.md" &&
          active?.label === "smoke-secondary.md" &&
          getEditorText().includes(config.secondaryExpectedText)
        );
      },
      20000,
    );
    steps.push({ name: "restore-tabs", ok: true });

    // Switch to deferred primary tab and verify its saved edited content loads.
    const firstTab = document.querySelectorAll(".k-tab")[0];
    if (!firstTab) {
      throw fatalError("Missing first restored .k-tab element");
    }
    firstTab.click();
    await waitFor(
      "deferred primary tab hydrated with edited content",
      () => {
        const { tabs } = getTabsInfo();
        return (
          tabs[0]?.active === true &&
          getEditorText().includes(config.editMarker)
        );
      },
      20000,
    );
    steps.push({ name: "hydrate-deferred-tab", ok: true });

    // Record restored window rect (#163) for Node runner assertion against Phase 1.
    const restoredRect = await invoke("smoke_get_window_rect");
    assertNoJsErrors("phase-2-complete");
    steps.push({ name: "restore-window-rect", ok: true });

    return {
      ok: true,
      phase: 2,
      pid: config.pid,
      steps,
      restoredRect,
      tabs: getTabsInfo().tabs,
      errors: window.__kalamosSmokeErrors ?? [],
    };
  }

  async function main() {
    let report = null;
    let config = null;
    try {
      config = await invoke("smoke_get_config");
      if (config.phase === 1) {
        report = await runPhase1(config);
      } else if (config.phase === 2) {
        report = await runPhase2(config);
      } else {
        throw fatalError(`Unsupported KALAMOS_SMOKE_PHASE: ${config.phase}`);
      }
    } catch (err) {
      const errorText =
        err instanceof Error
          ? err.stack?.includes(err.message)
            ? err.stack
            : `${err.message}\n${err.stack ?? ""}`.trim()
          : String(err);
      report = {
        ok: false,
        error: errorText,
        status: getStatusInfo(),
        tabs: getTabsInfo(),
        editorPreview: getEditorText().slice(0, 500),
        errors: window.__kalamosSmokeErrors ?? [],
      };
      // WebView-only snapshot (never the screen): see smoke_snapshot.rs (#219).
      if (config?.artifactsDir) {
        try {
          const shot = await invoke("smoke_capture_webview", {
            path: `${config.artifactsDir}/failure-phase${config.phase}.png`,
          });
          report.screenshot = shot.path;
        } catch (shotErr) {
          report.screenshotError = String(shotErr?.message ?? shotErr);
        }
      }
    } finally {
      try {
        await invoke("smoke_write_report", {
          reportJson: JSON.stringify(report, null, 2),
        });
      } catch (writeErr) {
        console.error("Failed to write smoke report:", writeErr);
      }
      try {
        if (report?.ok) {
          await invoke("smoke_request_close");
        } else {
          await invoke("smoke_exit", { code: 1 });
        }
      } catch (closeErr) {
        console.error("Failed to exit smoke app:", closeErr);
      }
    }
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", () => {
      void main();
    });
  } else {
    void main();
  }
})();
