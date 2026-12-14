#!/usr/bin/env node
/**
 * Real-app smoke test runner for Windows using official `tauri-driver` +
 * `msedgedriver` over the W3C WebDriver protocol (#175).
 *
 * Uses zero external npm dependencies (built-in Node 22 `fetch`), isolated
 * `KALAMOS_SMOKE_DATA_DIR`, and explicit state polling (no timing-dependent
 * sleeps).
 *
 * Usage:
 *   node scripts/smoke-windows.mjs [--binary <path>] [--native-driver <path>] [--keep-artifacts]
 */

import { spawn, spawnSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { checkBinaryForSmokeMarkers } from "./check-no-smoke-in-binary.mjs";
import {
  cleanupSmokeWorkspace,
  computeTargetWindowRect,
  copyFailureArtifacts,
  dumpFailureLogsToConsole,
  inspectPdfFile,
  isExactVersionMatch,
  isMajorVersionMatch,
  parseEdgeDriverVersionOutput,
  prepareSmokeWorkspace,
  resolveSmokeBaseDir,
  SMOKE_EDIT_MARKER,
  SMOKE_PASTE_HTML,
  SMOKE_PASTE_PLAIN,
  SMOKE_PRIMARY_EXPECTED_TEXT,
  SMOKE_SECONDARY_EXPECTED_TEXT,
  verifyPersistedTabs,
  verifyPersistedWindowState,
  verifySavedMarkdown,
  verifySmartPasteMarkdown,
  verifyWindowRectRestored,
} from "./smoke-shared.mjs";

const ELEMENT_KEY = "element-6066-11e4-a52e-4f735466cecf";
const sleep = (ms) =>
  new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function parseArgs(argv) {
  let binary = process.env.KALAMOS_SMOKE_BINARY || null;
  let nativeDriver = process.env.KALAMOS_SMOKE_EDGE_DRIVER || null;
  let keepArtifacts = process.env.KALAMOS_SMOKE_KEEP_ARTIFACTS === "1";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--binary") {
      binary = argv[++i];
    } else if (arg === "--native-driver") {
      nativeDriver = argv[++i];
    } else if (arg === "--keep-artifacts") {
      keepArtifacts = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { binary, nativeDriver, keepArtifacts };
}

function resolveBinaryPath(explicitPath) {
  if (explicitPath) return resolve(explicitPath);
  if (process.env.CARGO_TARGET_DIR) {
    return resolve(process.env.CARGO_TARGET_DIR, "debug", "kalamos.exe");
  }
  return resolve("src-tauri", "target", "debug", "kalamos.exe");
}

async function allocateFreePort() {
  return await new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

function isProcessAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

async function waitFor(label, predicate, timeoutMs = 30_000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const result = await predicate();
      if (result) return result;
    } catch (err) {
      if (err?.smokeFatal) throw err;
      lastError = err;
    }
    await sleep(intervalMs);
  }
  const detail = lastError ? ` (last error: ${String(lastError)})` : "";
  throw new Error(`Timed out waiting for: ${label}${detail}`);
}

function fatalError(message) {
  const err = new Error(message);
  err.smokeFatal = true;
  return err;
}

class WebDriverClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.sessionId = null;
  }

  async request(method, path, body = undefined, timeoutMs = 60_000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers:
          body !== undefined
            ? { "content-type": "application/json; charset=utf-8" }
            : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let payload = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = { raw: text };
      }
      if (!response.ok || payload?.value?.error) {
        const errCode = payload?.value?.error ?? `HTTP ${response.status}`;
        const errMsg = payload?.value?.message ?? text;
        throw new Error(
          `WebDriver ${method} ${path} failed (${errCode}): ${errMsg}`,
        );
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  async createSession(applicationPath) {
    const payload = await this.request(
      "POST",
      "/session",
      {
        capabilities: {
          alwaysMatch: {
            browserName: "wry",
            "tauri:options": {
              application: applicationPath,
            },
          },
          firstMatch: [{}],
        },
      },
      90_000,
    );
    const sessionId = payload?.value?.sessionId ?? payload?.sessionId;
    if (!sessionId) {
      throw new Error(
        `WebDriver did not return a sessionId: ${JSON.stringify(payload)}`,
      );
    }
    this.sessionId = sessionId;
    await this.request("POST", `/session/${sessionId}/timeouts`, {
      script: 90_000,
      implicit: 0,
    });
    return sessionId;
  }

  async executeSync(script, args = []) {
    const payload = await this.request(
      "POST",
      `/session/${this.sessionId}/execute/sync`,
      { script, args },
      60_000,
    );
    return payload?.value;
  }

  async executeAsync(script, args = [], timeoutMs = 90_000) {
    const payload = await this.request(
      "POST",
      `/session/${this.sessionId}/execute/async`,
      { script, args },
      timeoutMs,
    );
    return payload?.value;
  }

  async invokeTauri(cmd, invokeArgs = {}) {
    const result = await this.executeAsync(
      `const [cmd, args, done] = arguments;
       Promise.resolve()
         .then(() => window.__TAURI_INTERNALS__.invoke(cmd, args))
         .then((value) => done({ ok: true, value }))
         .catch((err) => done({ ok: false, error: err instanceof Error ? (err.stack || err.message) : String(err) }));`,
      [cmd, invokeArgs],
    );
    if (!result?.ok) {
      throw new Error(
        `Tauri invoke("${cmd}") failed: ${result?.error ?? "no response"}`,
      );
    }
    return result.value;
  }

  async findElements(cssSelector) {
    const payload = await this.request(
      "POST",
      `/session/${this.sessionId}/elements`,
      { using: "css selector", value: cssSelector },
    );
    return (payload?.value ?? [])
      .map((el) => el[ELEMENT_KEY] ?? el.ELEMENT)
      .filter(Boolean);
  }

  async clickElement(elementId) {
    await this.request(
      "POST",
      `/session/${this.sessionId}/element/${elementId}/click`,
      {},
    );
  }

  // W3C "Take Screenshot": msedgedriver renders the WebView2 page itself, so
  // only Kalamos content is captured, never the desktop or other windows (#219).
  async captureScreenshot(outPath) {
    if (!this.sessionId) return;
    try {
      const payload = await this.request(
        "GET",
        `/session/${this.sessionId}/screenshot`,
        undefined,
        15_000,
      );
      if (typeof payload?.value === "string" && payload.value.length > 0) {
        writeFileSync(outPath, Buffer.from(payload.value, "base64"));
      }
    } catch {
      // Best-effort capture during failure handling.
    }
  }

  async deleteSession() {
    if (!this.sessionId) return;
    const id = this.sessionId;
    this.sessionId = null;
    try {
      await this.request("DELETE", `/session/${id}`, undefined, 15_000);
    } catch {
      // Expected when the app already exited cleanly via `smoke_request_close`.
    }
  }
}

async function getAppSnapshot(driver) {
  return await driver.executeSync(`
    const editor = document.querySelector("#editor-container .cm-content");
    const status = document.querySelector("#status");
    const statusArea = document.querySelector("#status-area");
    const actionBtn = document.querySelector(".k-status-action");
    const bar = document.querySelector(".k-tabbar");
    const tabs = Array.from(document.querySelectorAll(".k-tab")).map((el) => ({
      label: el.querySelector(".k-tab-label")?.textContent?.trim() ?? "",
      title: el.getAttribute("title") ?? "",
      active: el.getAttribute("data-active") === "true",
      dirty: el.getAttribute("data-dirty") === "true",
    }));
    return {
      hasEditor: Boolean(editor),
      editorText: editor ? (editor.textContent ?? "") : "",
      statusText: status?.textContent?.trim() ?? "",
      statusIsError:
        status?.getAttribute("data-error") === "true" ||
        statusArea?.getAttribute("data-error") === "true",
      actionVisible: Boolean(actionBtn && !actionBtn.hasAttribute("hidden")),
      tabBarVisible: bar?.getAttribute("data-visible") === "true",
      tabs,
      jsErrors: Array.isArray(window.__kalamosSmokeErrors)
        ? window.__kalamosSmokeErrors
        : [],
    };
  `);
}

async function assertNoJsErrors(driver, stage) {
  const snap = await getAppSnapshot(driver);
  if (snap.jsErrors.length > 0) {
    throw fatalError(
      `Unexpected JS error(s) at ${stage}: ${JSON.stringify(snap.jsErrors)}`,
    );
  }
  return snap;
}

async function waitUntilAppReady(driver) {
  await waitFor(
    "app frontend initialization",
    async () => {
      const ready = await driver.invokeTauri("smoke_is_frontend_ready");
      if (!ready) return false;
      const snap = await getAppSnapshot(driver);
      return snap.hasEditor;
    },
    60_000,
    200,
  );
}

async function requestCleanCloseAndWait(driver, pid, waitBeforeDeleteSession) {
  await driver.executeSync(`
    setTimeout(() => {
      void window.__TAURI_INTERNALS__.invoke("smoke_request_close");
    }, 50);
    return true;
  `);
  if (waitBeforeDeleteSession) {
    await waitBeforeDeleteSession();
  }
  // Delete the WebDriver session so tauri-driver releases its Windows child
  // process handle (otherwise OpenProcess / process.kill(pid, 0) can keep
  // reporting the exited PID as alive on Windows).
  await driver.deleteSession();
  await waitFor(
    `app process (pid ${pid}) to exit cleanly`,
    () => !isProcessAlive(pid),
    30_000,
    150,
  );
}

function logWindowsEnvironmentDiagnostics(
  binaryPath,
  nativeDriverPath,
  workspace,
) {
  const binStats = statSync(binaryPath);
  console.log(`[smoke:windows] Binary: ${binaryPath} (${binStats.size} bytes)`);

  // Confirm isolated app data dir is writable before spawning the app.
  const probePath = join(workspace.appDataDir, ".write-probe");
  writeFileSync(probePath, "ok", "utf8");
  rmSync(probePath, { force: true });
  console.log(
    `[smoke:windows] Verified writable app data dir: ${workspace.appDataDir}`,
  );

  // Log process integrity level (WebView2 >= 150 drops WEBVIEW2_* env vars when High/Elevated).
  const whoami = spawnSync("whoami", ["/groups"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const integrityLine = (whoami.stdout ?? "")
    .split(/\r?\n/)
    .find((line) => /Mandatory Label/i.test(line));
  if (integrityLine) {
    console.log(`[smoke:windows] Integrity: ${integrityLine.trim()}`);
  }

  // Log & verify msedgedriver version against WebView2 Runtime version if provided.
  const driverExe = nativeDriverPath || "msedgedriver";
  const drv = spawnSync(driverExe, ["--version"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const versionLine = `${drv.stdout ?? ""}${drv.stderr ?? ""}`.trim();
  console.log(
    `[smoke:windows] msedgedriver (${driverExe}): ${versionLine || "(no output)"}`,
  );
  const parsedDrv = parseEdgeDriverVersionOutput(versionLine);
  const expectedWv2 = process.env.KALAMOS_SMOKE_WEBVIEW2_VERSION?.trim();
  if (expectedWv2 && parsedDrv) {
    if (isExactVersionMatch(expectedWv2, parsedDrv.full)) {
      console.log(
        `[smoke:windows] msedgedriver matches WebView2 Runtime exactly (${parsedDrv.full}).`,
      );
    } else if (isMajorVersionMatch(expectedWv2, parsedDrv.full)) {
      console.log(
        `[smoke:windows] msedgedriver (${parsedDrv.full}) matches WebView2 Runtime major (${expectedWv2}).`,
      );
    } else {
      throw fatalError(
        `msedgedriver version (${parsedDrv.full}) does not match WebView2 Runtime version (${expectedWv2})`,
      );
    }
  }
}

async function startTauriDriver(workspace, nativeDriverPath) {
  const port = await allocateFreePort();
  const nativePort = await allocateFreePort();
  const driverBin = process.env.KALAMOS_SMOKE_TAURI_DRIVER || "tauri-driver";
  const args = ["--port", String(port), "--native-port", String(nativePort)];
  if (nativeDriverPath) {
    args.push("--native-driver", resolve(nativeDriverPath));
  }

  const logPath = join(workspace.artifactsDir, "tauri-driver.log");
  const appLogPath = join(workspace.artifactsDir, "app.log");
  writeFileSync(appLogPath, "", "utf8");
  const logStream = createWriteStream(logPath, { flags: "w" });
  console.log(
    `[smoke:windows] Spawning ${driverBin} ${args.join(" ")} (log: ${logPath}, appLog: ${appLogPath})...`,
  );

  const child = spawn(driverBin, args, {
    env: {
      ...process.env,
      KALAMOS_SMOKE_MODE: "webdriver",
      KALAMOS_SMOKE_DATA_DIR: workspace.appDataDir,
      KALAMOS_SMOKE_WORK_DIR: workspace.rootDir,
      KALAMOS_SMOKE_PDF_OUT: workspace.pdfOut,
      KALAMOS_SMOKE_APP_LOG: appLogPath,
      RUST_BACKTRACE: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.pipe(logStream);
  child.stderr?.pipe(logStream);

  let exitedEarly = null;
  child.on("close", (code, signal) => {
    exitedEarly = { code, signal };
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  await waitFor(
    `tauri-driver HTTP server at ${baseUrl}/status`,
    async () => {
      if (exitedEarly) {
        const logText = existsSync(logPath)
          ? readFileSync(logPath, "utf8")
          : "";
        throw fatalError(
          `tauri-driver exited early (code=${exitedEarly.code}, signal=${exitedEarly.signal}):\n${logText}`,
        );
      }
      const res = await fetch(`${baseUrl}/status`);
      return res.ok;
    },
    30_000,
    200,
  );

  return {
    baseUrl,
    stop: async () => {
      if (child.exitCode === null && !child.killed) {
        child.kill();
        await waitFor(
          "tauri-driver exit",
          () => child.exitCode !== null,
          10_000,
          100,
        ).catch(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Already exited.
          }
        });
      }
      await new Promise((r) => logStream.end(r));
    },
  };
}

async function main() {
  if (process.platform !== "win32") {
    throw new Error("scripts/smoke-windows.mjs only runs on Windows");
  }

  const { binary, nativeDriver, keepArtifacts } = parseArgs(
    process.argv.slice(2),
  );
  const binaryPath = resolveBinaryPath(binary);

  // Confirm we are running a smoke-test enabled build (not a release binary).
  checkBinaryForSmokeMarkers(binaryPath, { expectPresent: true });

  const baseDir = resolveSmokeBaseDir();
  const workspace = prepareSmokeWorkspace(baseDir, "windows-smoke");
  console.log(`[smoke:windows] Isolated workspace: ${workspace.rootDir}`);
  logWindowsEnvironmentDiagnostics(binaryPath, nativeDriver, workspace);

  const totalStart = Date.now();
  const tauriDriver = await startTauriDriver(workspace, nativeDriver);
  const driver = new WebDriverClient(tauriDriver.baseUrl);
  let currentPhase = 1;
  let failed = false;

  try {
    // ------------------------------------------------------------------
    // Phase 1: Launch, open .md, edit + save, export PDF, prep restore
    // ------------------------------------------------------------------
    console.log("[smoke:windows] Starting Session 1...");
    await driver.createSession(binaryPath);
    await waitUntilAppReady(driver);

    // Step 1: Launch & window visible & no JS errors
    const initialRect = await driver.invokeTauri("smoke_get_window_rect");
    if (!(initialRect.width > 0 && initialRect.height > 0)) {
      throw fatalError(
        `Main window has non-positive size: ${JSON.stringify(initialRect)}`,
      );
    }
    await assertNoJsErrors(driver, "step-1-launch");
    console.log(
      `[smoke:windows] Step 1 PASS: launched (pid=${initialRect.pid}, window=${initialRect.width}x${initialRect.height}).`,
    );

    // Step 2: Open test .md file via real open_with pipeline & verify display
    await driver.invokeTauri("smoke_open_files", {
      paths: [workspace.primaryFile],
    });
    await waitFor(
      "primary markdown content displayed in editor",
      async () => {
        const snap = await getAppSnapshot(driver);
        return (
          snap.editorText.includes(SMOKE_PRIMARY_EXPECTED_TEXT) &&
          snap.editorText.includes("粗體中文") &&
          snap.editorText.includes("Hello Kalamos")
        );
      },
      30_000,
    );
    await assertNoJsErrors(driver, "step-2-open");
    console.log(
      "[smoke:windows] Step 2 PASS: opened .md and verified editor content.",
    );

    // Step 3: Edit in editor and save via real file.save menu action -> IPC
    const editorEls = await driver.findElements(
      "#editor-container .cm-content",
    );
    if (editorEls.length === 0) {
      throw fatalError("Missing #editor-container .cm-content element");
    }
    await driver.clickElement(editorEls[0]);
    await driver.executeSync(
      `const marker = arguments[0];
       const content = document.querySelector("#editor-container .cm-content");
       content.focus();
       const lines = content.querySelectorAll(".cm-line");
       const target = lines.length > 0 ? lines[lines.length - 1] : content;
       const range = document.createRange();
       range.selectNodeContents(target);
       range.collapse(false);
       const sel = window.getSelection();
       sel.removeAllRanges();
       sel.addRange(range);
       const ok = document.execCommand("insertText", false, "\\n\\n" + marker);
       if (!ok) {
         content.dispatchEvent(new InputEvent("beforeinput", {
           bubbles: true,
           cancelable: true,
           inputType: "insertText",
           data: "\\n\\n" + marker,
         }));
       }
       return true;`,
      [SMOKE_EDIT_MARKER],
    );
    await waitFor(
      "edited marker reflected in editor",
      async () =>
        (await getAppSnapshot(driver)).editorText.includes(SMOKE_EDIT_MARKER),
      15_000,
    );

    await driver.invokeTauri("smoke_emit_menu_action", {
      action: "file.save",
      arg: null,
    });
    await waitFor(
      "edited content written to disk via IPC",
      async () => {
        const snap = await getAppSnapshot(driver);
        if (snap.statusIsError) {
          throw fatalError(`Save failed with status error: ${snap.statusText}`);
        }
        const disk = readFileSync(workspace.primaryFile, "utf8");
        return disk.includes(SMOKE_EDIT_MARKER);
      },
      20_000,
    );
    verifySavedMarkdown(workspace.primaryFile, SMOKE_EDIT_MARKER);
    await assertNoJsErrors(driver, "step-3-edit-save");
    console.log(
      "[smoke:windows] Step 3 PASS: edited and saved Markdown verified on disk.",
    );

    // Step 3b: Smart Paste HTML (colspan table + <br> + list) in real app (#194),
    // exercising lazy chunk loading in the bundled production dist/.
    await driver.executeSync(
      `const [html, plain] = arguments;
       const content = document.querySelector("#editor-container .cm-content");
       if (!content) throw new Error("Missing #editor-container .cm-content");
       content.focus();
       const lines = content.querySelectorAll(".cm-line");
       const target = lines.length > 0 ? lines[lines.length - 1] : content;
       const range = document.createRange();
       range.selectNodeContents(target);
       range.collapse(false);
       const sel = window.getSelection();
       sel.removeAllRanges();
       sel.addRange(range);
       const ok = document.execCommand("insertText", false, "\\n\\n");
       if (!ok) {
         content.dispatchEvent(new InputEvent("beforeinput", {
           bubbles: true,
           cancelable: true,
           inputType: "insertText",
           data: "\\n\\n",
         }));
       }
       const dt = new DataTransfer();
       dt.setData("text/html", html);
       dt.setData("text/plain", plain);
       let ev = new ClipboardEvent("paste", {
         bubbles: true,
         cancelable: true,
         clipboardData: dt,
       });
       if (!ev.clipboardData || !ev.clipboardData.getData("text/html")) {
         ev = new Event("paste", { bubbles: true, cancelable: true });
         Object.defineProperty(ev, "clipboardData", { value: dt });
       }
       content.dispatchEvent(ev);
       return true;`,
      [SMOKE_PASTE_HTML, SMOKE_PASTE_PLAIN],
    );
    await waitFor(
      "smart-pasted HTML converted and reflected in editor",
      async () => {
        const snap = await assertNoJsErrors(driver, "step-3b-smart-paste-wait");
        return (
          snap.editorText.includes("煙霧清單二") &&
          snap.editorText.includes("第二行")
        );
      },
      20_000,
    );

    await driver.invokeTauri("smoke_emit_menu_action", {
      action: "file.save",
      arg: null,
    });
    await waitFor(
      "smart-pasted Markdown written to disk via IPC",
      async () => {
        const snap = await getAppSnapshot(driver);
        if (snap.statusIsError) {
          throw fatalError(
            `Save after smart paste failed with status error: ${snap.statusText}`,
          );
        }
        const disk = readFileSync(workspace.primaryFile, "utf8").replace(
          /\r\n/g,
          "\n",
        );
        return (
          disk.includes("| 合併欄 |  | 數值 |") &&
          disk.includes("| 第一行<br>第二行 | 項目甲 | 100 |") &&
          disk.includes("- 煙霧清單一\n- 煙霧清單二")
        );
      },
      20_000,
    );
    verifySmartPasteMarkdown(workspace.primaryFile);
    await assertNoJsErrors(driver, "step-3b-smart-paste");
    console.log(
      "[smoke:windows] Step 3b PASS: smart-pasted HTML table & list converted and verified on disk.",
    );

    // Step 4: Export PDF via real file.exportPdf -> buildExportHtml -> export_pdf IPC
    await driver.invokeTauri("smoke_set_next_save_path", {
      path: workspace.pdfOut,
    });
    await driver.invokeTauri("smoke_emit_menu_action", {
      action: "file.exportPdf",
      arg: null,
    });
    await waitFor(
      "PDF export completion",
      async () => {
        const snap = await getAppSnapshot(driver);
        if (snap.statusIsError) {
          throw fatalError(
            `PDF export failed with status error: ${snap.statusText}`,
          );
        }
        return snap.actionVisible;
      },
      90_000,
      250,
    );
    const pdfInfo = inspectPdfFile(workspace.pdfOut);
    await assertNoJsErrors(driver, "step-4-export-pdf");
    console.log(
      `[smoke:windows] Step 4 PASS: exported PDF verified (${pdfInfo.sizeBytes} bytes, ${pdfInfo.pageCount} page(s), built-in fonts: ${pdfInfo.embeddedBuiltinFonts.join(", ")}).`,
    );

    // Step 5 (Part A): Open second tab, move/resize window, close cleanly
    await driver.invokeTauri("smoke_open_files", {
      paths: [workspace.secondaryFile],
    });
    await waitFor(
      "two tabs open with secondary tab active",
      async () => {
        const snap = await getAppSnapshot(driver);
        const active = snap.tabs.find((t) => t.active);
        return (
          snap.tabBarVisible &&
          snap.tabs.length === 2 &&
          active?.label === "smoke-secondary.md" &&
          snap.editorText.includes(SMOKE_SECONDARY_EXPECTED_TEXT)
        );
      },
      30_000,
    );

    const beforeMoveRect = await driver.invokeTauri("smoke_get_window_rect");
    const targetRect = computeTargetWindowRect(beforeMoveRect);
    await driver.invokeTauri("smoke_set_window_rect", targetRect);

    let lastRect = null;
    let stableCount = 0;
    const settledRect = await waitFor(
      "window move and resize to settle",
      async () => {
        const current = await driver.invokeTauri("smoke_get_window_rect");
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
      20_000,
      150,
    );
    await assertNoJsErrors(driver, "step-5a-prepare-restore");

    let savedWindowState = null;
    await requestCleanCloseAndWait(driver, beforeMoveRect.pid, async () => {
      await waitFor(
        "persisted .window-state.json and settings.json tabs after close",
        () => {
          try {
            savedWindowState = verifyPersistedWindowState(workspace.appDataDir);
            verifyPersistedTabs(
              workspace.appDataDir,
              workspace.primaryFile,
              workspace.secondaryFile,
            );
            return true;
          } catch {
            return false;
          }
        },
        30_000,
        150,
      );
    });
    console.log(
      `[smoke:windows] Session 1 exited cleanly; persisted .window-state.json (${savedWindowState.width}x${savedWindowState.height} at ${savedWindowState.x},${savedWindowState.y}) and 2 tabs.`,
    );

    // ------------------------------------------------------------------
    // Phase 2: Relaunch with same isolated app data dir & verify restore
    // ------------------------------------------------------------------
    currentPhase = 2;
    console.log("[smoke:windows] Starting Session 2 (restore verification)...");
    await driver.createSession(binaryPath);
    await waitUntilAppReady(driver);
    await assertNoJsErrors(driver, "phase-2-launch");

    await waitFor(
      "restored two tabs with secondary tab active",
      async () => {
        const snap = await getAppSnapshot(driver);
        const active = snap.tabs.find((t) => t.active);
        return (
          snap.tabBarVisible &&
          snap.tabs.length === 2 &&
          snap.tabs[0]?.label === "smoke-primary.md" &&
          snap.tabs[1]?.label === "smoke-secondary.md" &&
          active?.label === "smoke-secondary.md" &&
          snap.editorText.includes(SMOKE_SECONDARY_EXPECTED_TEXT)
        );
      },
      30_000,
    );

    // Click first tab via WebDriver to verify deferred tab hydration (#169).
    const tabEls = await driver.findElements(".k-tab");
    if (tabEls.length < 2) {
      throw fatalError(`Expected 2 .k-tab elements, found ${tabEls.length}`);
    }
    await driver.clickElement(tabEls[0]);
    await waitFor(
      "deferred primary tab hydrated with edited content",
      async () => {
        const snap = await getAppSnapshot(driver);
        return (
          snap.tabs[0]?.active === true &&
          snap.editorText.includes(SMOKE_EDIT_MARKER)
        );
      },
      30_000,
    );

    const restoredRect = await driver.invokeTauri("smoke_get_window_rect");
    const diffs = verifyWindowRectRestored(settledRect, restoredRect);
    await assertNoJsErrors(driver, "phase-2-complete");
    console.log(
      `[smoke:windows] Step 5 PASS: restored tabs & window rect (diffs: dx=${diffs.dx}, dy=${diffs.dy}, dw=${diffs.dw}, dh=${diffs.dh}).`,
    );

    await requestCleanCloseAndWait(driver, restoredRect.pid);

    const totalSec = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.log(
      `[smoke:windows] PASS — all 6 smoke checks passed in ${totalSec}s.`,
    );

    if (!keepArtifacts) {
      cleanupSmokeWorkspace(workspace.rootDir);
    } else {
      console.log(
        `[smoke:windows] Kept workspace artifacts at: ${workspace.rootDir}`,
      );
    }
  } catch (err) {
    failed = true;
    await driver.captureScreenshot(
      join(workspace.artifactsDir, `failure-phase${currentPhase}.png`),
    );
    try {
      const diag = await getAppSnapshot(driver);
      writeFileSync(
        join(workspace.artifactsDir, `failure-phase${currentPhase}-diag.json`),
        JSON.stringify(diag, null, 2),
        "utf8",
      );
    } catch {
      // Session may already be closed or never created.
    }
    await driver.deleteSession();
    throw err;
  } finally {
    // Stop tauri-driver and flush log streams BEFORE copying/dumping artifacts.
    await tauriDriver.stop();
    if (failed) {
      const copiedTo = copyFailureArtifacts(
        workspace,
        process.env.KALAMOS_SMOKE_ARTIFACT_DIR,
      );
      console.error(
        `[smoke:windows] FAILED during phase ${currentPhase}. Artifacts retained at: ${workspace.artifactsDir}${copiedTo ? ` (copied to ${copiedTo})` : ""}`,
      );
      dumpFailureLogsToConsole(workspace.artifactsDir, "[smoke:windows]", 100);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
