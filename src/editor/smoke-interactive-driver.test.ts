import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getMockReadSourceFileCallCount,
  resetMockState,
  seedMockFile,
} from "../ipc";
import { createKalamosApp, type KalamosApp } from "../main";

async function loadDriverSource(): Promise<string> {
  const fsModule = "node:fs";
  const pathModule = "node:path";
  const urlModule = "node:url";
  const [{ readFileSync }, { dirname, resolve }, { fileURLToPath }] =
    (await Promise.all([
      import(/* @vite-ignore */ fsModule),
      import(/* @vite-ignore */ pathModule),
      import(/* @vite-ignore */ urlModule),
    ])) as [
      { readFileSync: (path: string, encoding: "utf8") => string },
      {
        dirname: (p: string) => string;
        resolve: (...paths: string[]) => string;
      },
      { fileURLToPath: (url: string) => string },
    ];
  const currentDir = dirname(fileURLToPath(import.meta.url));
  return readFileSync(
    resolve(currentDir, "../../src-tauri/src/smoke_interactive_driver.js"),
    "utf8",
  );
}

const DRIVER_SOURCE = await loadDriverSource();

interface DriverReply {
  id: string;
  runId: string;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

interface DriverHarness {
  send(op: string, args?: Record<string, unknown>): Promise<DriverReply>;
  stop(): void;
}

function setupDom(): void {
  document.documentElement.removeAttribute("data-theme");
  document.body.innerHTML = `
    <div id="app">
      <div id="recovery-banner" role="alert" data-visible="false">
        <span id="recovery-message">偵測到上次未儲存的內容，是否還原？</span>
        <div id="recovery-actions">
          <button type="button" id="recovery-restore-btn">還原</button>
          <button type="button" id="recovery-discard-btn">捨棄</button>
        </div>
      </div>
      <main id="editor-container" aria-label="Markdown Editor"></main>
      <div id="status" data-testid="status" role="status" aria-live="polite"></div>
    </div>
  `;
}

function startInteractiveDriver(runId = "test-run-237-244"): DriverHarness {
  const source = DRIVER_SOURCE;
  let stopped = false;
  let seq = 0;

  const cmdQueue: string[] = [];
  let waitingPoll: ((raw: string | null) => void) | null = null;
  const pendingReplies = new Map<string, (reply: DriverReply) => void>();

  const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
    switch (cmd) {
      case "smoke_get_config":
        return { mode: "interactive", pid: 12345, runId, appNapDisabled: true };
      case "smoke_ctl_poll": {
        if (stopped) {
          return new Promise<null>(() => {});
        }
        if (cmdQueue.length > 0) {
          return cmdQueue.shift() ?? null;
        }
        return new Promise<string | null>((resolvePoll) => {
          waitingPoll = resolvePoll;
        });
      }
      case "smoke_ctl_reply": {
        const reply = JSON.parse(String(args.replyJson)) as DriverReply;
        const resolver = pendingReplies.get(reply.id);
        if (resolver) {
          pendingReplies.delete(reply.id);
          resolver(reply);
        }
        return null;
      }
      case "smoke_ctl_sleep": {
        const ms = Number(args.ms ?? 0);
        await new Promise((r) => setTimeout(r, Math.min(ms, 20)));
        return null;
      }
      default:
        throw new Error(`unexpected smoke invoke in unit test: ${cmd}`);
    }
  };

  // Expose __TAURI_INTERNALS__ only to the driver script so src/ipc.ts keeps
  // using its in-memory mock (`isTauri()` remains false).
  const driverWindow = new Proxy(window, {
    get(target, prop) {
      if (prop === "__TAURI_INTERNALS__") return { invoke };
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const runner = new Function("window", source);
  runner(driverWindow);

  return {
    send(op: string, args: Record<string, unknown> = {}): Promise<DriverReply> {
      seq += 1;
      const id = `cmd-${seq}`;
      const raw = JSON.stringify({ id, runId, op, args });
      return new Promise<DriverReply>((resolveReply, rejectReply) => {
        const timer = setTimeout(() => {
          pendingReplies.delete(id);
          rejectReply(new Error(`driver reply timed out for op=${op}`));
        }, 5000);
        pendingReplies.set(id, (reply) => {
          clearTimeout(timer);
          resolveReply(reply);
        });
        if (waitingPoll) {
          const r = waitingPoll;
          waitingPoll = null;
          r(raw);
        } else {
          cmdQueue.push(raw);
        }
      });
    },
    stop() {
      stopped = true;
      waitingPoll = null;
      pendingReplies.clear();
    },
  };
}

describe("smoke_interactive_driver (#237 read-doc, #244 focus/blur)", () => {
  let app: KalamosApp | null = null;
  let driver: DriverHarness | null = null;

  beforeEach(() => {
    resetMockState();
    setupDom();
  });

  afterEach(() => {
    driver?.stop();
    driver = null;
    app?.destroy();
    app = null;
    vi.restoreAllMocks();
  });

  it("read-doc returns exact CodeMirror state.doc with frontmatter, indented fence, code snippet widget, and GFM table (#237)", async () => {
    const docPath = "/tmp/kalamos-test/doc.md";
    const srcPath = "/tmp/kalamos-test/src/main.go";
    seedMockFile(
      srcPath,
      [
        "package main",
        "",
        'import "fmt"',
        "",
        "func main() {",
        '  fmt.Println("changed on disk")',
        "}",
      ].join("\n"),
    );

    const doc = [
      "---",
      "title: 驗證文件",
      "tags: [kalamos, verify]",
      "---",
      "",
      "- 清單項目內的縮排程式碼：",
      "",
      "  ```ts",
      "  const x = 1;",
      "  ```",
      "",
      '```go file="src/main.go" lines="5-7"',
      "func main() {",
      '  fmt.Println("original")',
      "}",
      "```",
      "",
      "| 欄位 | 數值 |",
      "| --- | --- |",
      "| 甲 | 100 |",
      "",
      "結尾段落",
    ].join("\n");
    seedMockFile(docPath, doc);

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(docPath);

    // Move caret to the very end so frontmatter, snippet, and table render as
    // Live Preview widgets (hiding raw Markdown delimiters in the DOM).
    app.editor.setCursor(doc.length);
    await new Promise((r) => setTimeout(r, 0));

    driver = startInteractiveDriver();
    const reply = await driver.send("read-doc");

    expect(reply.ok).toBe(true);
    expect(reply.result?.text).toBe(doc);
    // Sanity check: DOM text alone does NOT match raw doc because widgets hide
    // frontmatter `---` and inject UI text (table/snippet widgets).
    const domLines = Array.from(
      document.querySelectorAll("#editor-container .cm-content .cm-line"),
    )
      .map((l) => l.textContent ?? "")
      .join("\n");
    expect(domLines).not.toBe(doc);

    // wait --doc-includes must also match against state.doc (not DOM text).
    const waitReply = await driver.send("wait", {
      docIncludes: "---\ntitle: 驗證文件",
      timeoutMs: 500,
    });
    expect(waitReply.ok).toBe(true);
  });

  it("read-doc fails explicitly instead of silently returning DOM text when EditorView cannot be found (#237)", async () => {
    const container = document.getElementById("editor-container")!;
    const fakeContent = document.createElement("div");
    fakeContent.className = "cm-content";
    const fakeLine = document.createElement("div");
    fakeLine.className = "cm-line";
    fakeLine.textContent = "stale DOM text";
    fakeContent.appendChild(fakeLine);
    container.appendChild(fakeContent);

    driver = startInteractiveDriver();
    const reply = await driver.send("read-doc");

    expect(reply.ok).toBe(false);
    expect(reply.error).toMatch(/state\.doc|EditorView/i);
  });

  it("focus and blur dispatch synthetic window/document events and trigger onWindowFocusCheck without stealing OS focus (#244)", async () => {
    const docPath = "/tmp/kalamos-test/snippet-note.md";
    const srcPath = "/tmp/kalamos-test/src/app.go";
    seedMockFile(srcPath, "line1\nline2\nline3\n");
    const note = [
      '```go file="src/app.go" lines="1-2"',
      "line1",
      "line2",
      "```",
      "",
      "tail",
    ].join("\n");
    seedMockFile(docPath, note);

    app = createKalamosApp(document);
    await app.init();
    await app.openDocument(docPath);
    app.editor.setCursor(note.length);
    // Wait for initial snippet source check to populate cache (60 ms view debounce).
    await vi.waitFor(() => {
      expect(getMockReadSourceFileCallCount()).toBeGreaterThan(0);
    });
    expect(document.querySelector('[data-testid="snippet-hint"]')).toBeNull();

    const seen: string[] = [];
    const onFocus = () => seen.push("window:focus");
    const onBlur = () => seen.push("window:blur");
    const onVis = () => seen.push("document:visibilitychange");
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);

    try {
      // Mutate source file behind the app's back; readSourceFile should be
      // called again after `focus` invalidates the snippet cache and the
      // changed hint must appear in the editor.
      seedMockFile(srcPath, "line1-updated\nline2\nline3\n");
      const readsBefore = getMockReadSourceFileCallCount();

      driver = startInteractiveDriver();
      const focusReply = await driver.send("focus");
      expect(focusReply.ok).toBe(true);
      expect(seen).toContain("window:focus");
      expect(seen).toContain("document:visibilitychange");

      await vi.waitFor(() => {
        expect(getMockReadSourceFileCallCount()).toBeGreaterThan(readsBefore);
        const hint = document.querySelector('[data-testid="snippet-hint"]');
        expect(hint?.getAttribute("data-snippet-status")).toBe("changed");
      });

      const blurReply = await driver.send("blur");
      expect(blurReply.ok).toBe(true);
      expect(seen).toContain("window:blur");
    } finally {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    }
  });
});
