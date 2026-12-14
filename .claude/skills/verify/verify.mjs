#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
/**
 * Step-by-step driver for the REAL Kalamos desktop app (macOS). #199
 *
 * Drives a `smoke-test` debug build started in `KALAMOS_SMOKE_MODE=interactive`:
 * an in-page driver polls a file queue, so every command below returns the
 * result of one real user-level step. Never touches /Applications, real app
 * data, or a running Kalamos: all state lives under /tmp/kalamos-test/verify.
 *
 *   node .claude/skills/verify/verify.mjs <command> [args]    (see `help`)
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(SCRIPT_DIR, "../../..");
const BASE = "/tmp/kalamos-test/verify";
const WORK = join(BASE, "work");
const DATA = join(BASE, "appdata");
const CTL = join(BASE, "ctl");
const SESSION = join(BASE, "session.json");
const EVIDENCE_ROOT = join(REPO, ".verify-evidence");
const MARKER = "KALAMOS_SMOKE_TEST_HARNESS_ENABLED";

const HELP = `verify.mjs commands (every command prints one JSON object; exit 1 on failure)
  launch [--binary P] [--build] [--keep-data]  start isolated real app (waits until editor is usable);
                                    --keep-data keeps work/ and appdata/ (restart after crash)
  crash                             SIGKILL our app (a real crash: no flush, scratch and recovery kept)
  write-recovery <docId> <file> <draft> [--baseline-from-disk]
                                    write the recovery entry a crash leaves behind for a named file
  doctor                            read-only: is this instance ours, alive, usable?
  write <file> [text|--from F]      create/overwrite a fixture under ${WORK}
  open <file>...                    open files in tabs via the real open-with pipeline
  open-folder <dir> [--real]        open a folder in the sidebar (native dialog is stubbed); --real = canonical path
                                    (/private/tmp), the form open tabs use, so open tabs match sidebar rows
  rename <path> <newName> [--real]  sidebar context menu -> Rename -> type -> Enter (file or folder)
  type <text> [--end]               insert text at the caret (or end of doc)
  paste-html <htmlFile> [plainFile] dispatch a real paste event with text/html (+ plain)
  menu <action> [arg]               menu action, e.g. file.save file.exportPdf file.versionHistory
  shortcut <combo>                  e.g. Cmd+Shift+T, Cmd+W, Cmd+S (dispatched as keydown)
  click [--selector S] [--text T] [--meta]   click a button/option/tab/element (--meta = Cmd+click, follows editor links)
  query <selector>                  list matching elements (text + attributes)
  wait --selector S [--text T] [--gone] | --doc-includes T | --status-includes T [--timeout ms]
  state                             tabs, status bar, banner, autocomplete options, broken links, JS errors
  read-doc                          editor document text (real CodeMirror state)
  read-disk <file>                  file text from disk (+ size, mtime)
  external-write <file> <text>      modify a file behind the app's back (external edit)
  set-save-path <file>              answer the next Save dialog (PDF export) with this path
  screenshot <name>                 PNG of the app window (+ state json) into evidence
  inspect-pdf <file>                PDF page count + embedded built-in fonts
  note <text>                       append a line to the evidence log
  cleanup [--rm-evidence]           quit our app instance, delete scratch; evidence is kept
Files must live under ${WORK} (relative names are resolved there).
Evidence: ${EVIDENCE_ROOT}/<run-id>/ (gitignored, survives cleanup).`;

function die(msg, extra = {}) {
  console.log(JSON.stringify({ ok: false, error: msg, ...extra }, null, 2));
  process.exit(1);
}

function loadSession() {
  if (!existsSync(SESSION)) return null;
  return JSON.parse(readFileSync(SESSION, "utf8"));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function workPath(p) {
  const abs = resolve(WORK, p);
  if (abs !== WORK && !abs.startsWith(WORK + sep)) {
    die(`path must be inside ${WORK}: ${p}`);
  }
  return abs;
}

function logEvidence(session, entry) {
  if (!session) return;
  appendFileSync(
    join(session.evidenceDir, "log.jsonl"),
    `${JSON.stringify({ t: new Date().toISOString(), ...entry })}\n`,
  );
}

function newestBinary(explicit) {
  if (explicit) return resolve(explicit);
  const target =
    process.env.CARGO_TARGET_DIR ?? join(REPO, "src-tauri", "target");
  return join(target, "debug", "kalamos");
}

function hasMarker(binary) {
  return readFileSync(binary).includes(Buffer.from(MARKER));
}

async function send(session, op, args = {}, timeoutMs = 30000) {
  if (!alive(session.pid)) die("app process is not running; run launch again");
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const replyPath = join(CTL, "reply.json");
  rmSync(replyPath, { force: true });
  const tmp = join(CTL, "cmd.json.tmp");
  writeFileSync(tmp, JSON.stringify({ id, op, args }));
  renameSync(tmp, join(CTL, "cmd.json"));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(replyPath)) {
      let reply;
      try {
        reply = JSON.parse(readFileSync(replyPath, "utf8"));
      } catch {
        reply = null;
      }
      if (reply?.id === id) {
        rmSync(replyPath, { force: true });
        return reply;
      }
    }
    if (!alive(session.pid)) die("app exited while running command");
    await new Promise((r) => setTimeout(r, 60));
  }
  die(`timed out after ${timeoutMs}ms waiting for in-app reply to '${op}'`);
}

async function drive(session, label, op, args, timeoutMs) {
  const reply = await send(session, op, args, timeoutMs);
  logEvidence(session, {
    cmd: label,
    args,
    ok: reply.ok,
    result: reply.result,
    error: reply.error,
  });
  if (!reply.ok) die(reply.error, { cmd: label });
  return reply.result;
}

function out(obj) {
  console.log(JSON.stringify({ ok: true, ...obj }, null, 2));
}

function flag(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return null;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}
function bool(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
}

function parseCombo(combo) {
  const parts = combo.split("+");
  const key = parts.pop();
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const isLetter = /^[a-z]$/i.test(key);
  return {
    key:
      key.length === 1
        ? mods.has("shift")
          ? key.toUpperCase()
          : key.toLowerCase()
        : key,
    code: isLetter ? `Key${key.toUpperCase()}` : key,
    meta: mods.has("cmd") || mods.has("meta"),
    ctrl: mods.has("ctrl"),
    shift: mods.has("shift"),
    alt: mods.has("alt") || mods.has("option"),
  };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help") {
    console.log(HELP);
    return;
  }
  if (process.platform !== "darwin") {
    die(
      "verify.mjs drives the macOS app only; see SKILL.md Gotchas for Windows",
    );
  }

  if (cmd === "launch") {
    const existing = loadSession();
    if (existing && alive(existing.pid)) {
      die(
        `a verify instance (pid ${existing.pid}) is already running; run cleanup first (never double-drive)`,
      );
    }
    const binary = newestBinary(flag(args, "--binary"));
    if (bool(args, "--build")) {
      const r = spawnSync(
        "cargo",
        [
          "build",
          "--manifest-path",
          join(REPO, "src-tauri/Cargo.toml"),
          "--features",
          "smoke-test,tauri/custom-protocol",
        ],
        { cwd: REPO, stdio: "inherit" },
      );
      if (r.status !== 0) die("cargo build failed");
    }
    if (!existsSync(binary))
      die(`binary not found: ${binary} (build it: see SKILL.md Launch)`);
    if (!hasMarker(binary))
      die(
        `${binary} has no smoke-test harness (built without --features smoke-test); rebuild`,
      );
    if (!existsSync(join(REPO, "dist", "index.html")))
      die("dist/ missing; run `npm run build` first");

    if (bool(args, "--keep-data")) {
      rmSync(CTL, { recursive: true, force: true });
    } else {
      rmSync(BASE, { recursive: true, force: true });
    }
    for (const d of [WORK, DATA, CTL]) mkdirSync(d, { recursive: true });
    const runId = new Date().toISOString().replace(/[:.]/g, "-");
    const evidenceDir = join(EVIDENCE_ROOT, runId);
    mkdirSync(evidenceDir, { recursive: true });
    const appLog = join(evidenceDir, "app.log");
    const fd = openSync(appLog, "w");
    const child = spawn(binary, [], {
      detached: true,
      stdio: ["ignore", fd, fd],
      env: {
        ...process.env,
        KALAMOS_SMOKE_MODE: "interactive",
        KALAMOS_SMOKE_DATA_DIR: DATA,
        KALAMOS_SMOKE_WORK_DIR: WORK,
        KALAMOS_SMOKE_CTL_DIR: CTL,
        KALAMOS_SMOKE_APP_LOG: join(evidenceDir, "app-events.log"),
      },
    });
    closeSync(fd);
    child.unref();
    const session = {
      pid: child.pid,
      binary,
      runId,
      evidenceDir,
      startedAt: Date.now(),
    };
    writeFileSync(SESSION, JSON.stringify(session, null, 2));

    // Ready = frontend ready AND editor mounted (not merely "process exists").
    const deadline = Date.now() + 60000;
    let doctor = null;
    while (Date.now() < deadline) {
      if (!alive(child.pid)) die("app exited during launch", { appLog });
      if (existsSync(join(CTL, "cmd.json"))) {
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }
      const reply = await send(session, "doctor", {}, 4000).catch(() => null);
      if (
        reply?.ok &&
        reply.result.frontendReady &&
        reply.result.editorMounted
      ) {
        doctor = reply.result;
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!doctor) die("app did not become usable within 60s", { appLog });
    logEvidence(session, { cmd: "launch", binary, doctor });
    out({ pid: child.pid, runId, evidenceDir, workDir: WORK, doctor });
    return;
  }

  const session = loadSession();
  if (cmd === "cleanup") {
    const removeEvidence = bool(args, "--rm-evidence");
    if (!session) {
      rmSync(BASE, { recursive: true, force: true });
      return out({ note: "no session; scratch removed" });
    }
    let stopped = false;
    if (alive(session.pid)) {
      process.kill(session.pid, "SIGTERM");
      for (let i = 0; i < 50 && alive(session.pid); i += 1) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (alive(session.pid)) process.kill(session.pid, "SIGKILL");
      stopped = true;
    }
    logEvidence(session, { cmd: "cleanup", stopped });
    rmSync(BASE, { recursive: true, force: true });
    if (removeEvidence)
      rmSync(session.evidenceDir, { recursive: true, force: true });
    return out({
      stopped,
      scratchRemoved: !existsSync(BASE),
      evidenceKept: !removeEvidence && existsSync(session.evidenceDir),
      evidenceDir: session.evidenceDir,
    });
  }

  if (!session) die("no session; run launch first");

  if (cmd === "crash") {
    if (!alive(session.pid)) die("app is not running");
    process.kill(session.pid, "SIGKILL");
    for (let i = 0; i < 50 && alive(session.pid); i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
    logEvidence(session, { cmd: "crash", pid: session.pid });
    return out({ crashed: !alive(session.pid), pid: session.pid });
  }
  if (cmd === "write-recovery") {
    const docId = args[0] ?? die("write-recovery <docId> <file> <draft>");
    const file = workPath(
      args[1] ?? die("write-recovery <docId> <file> <draft>"),
    );
    const draft = args[2] ?? die("write-recovery <docId> <file> <draft>");
    const baselineHash = bool(args, "--baseline-from-disk")
      ? createHash("sha256").update(readFileSync(file)).digest("hex")
      : null;
    const dir = join(DATA, "recovery");
    mkdirSync(dir, { recursive: true });
    const entry = {
      docId,
      path: file,
      content: draft,
      savedAtMs: Date.now(),
      baselineHash,
    };
    writeFileSync(join(dir, `${docId}.json`), JSON.stringify(entry, null, 2));
    logEvidence(session, { cmd: "write-recovery", entry });
    return out({ entry });
  }

  switch (cmd) {
    case "doctor": {
      const problems = [];
      if (!alive(session.pid)) problems.push("process not running");
      if (!hasMarker(session.binary))
        problems.push("binary lacks smoke harness");
      let result = null;
      if (problems.length === 0) {
        const reply = await send(session, "doctor", {}, 8000);
        result = reply.result;
        if (!result?.frontendReady) problems.push("frontend not ready");
        if (!result?.editorMounted) problems.push("editor not mounted");
        if (result?.state?.jsErrors?.length)
          problems.push("JS errors captured");
      }
      const body = {
        pid: session.pid,
        binary: session.binary,
        runId: session.runId,
        problems,
        doctor: result,
      };
      logEvidence(session, { cmd: "doctor", problems });
      return problems.length ? die("instance is not healthy", body) : out(body);
    }
    case "write": {
      const file = workPath(args[0] ?? die("write <file> <text>|--from F"));
      const from = flag(args, "--from");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, from ? readFileSync(from) : (args[1] ?? ""));
      logEvidence(session, { cmd: "write", file });
      return out({ file });
    }
    case "external-write": {
      const file = workPath(args[0] ?? die("external-write <file> <text>"));
      const before = existsSync(file) ? readFileSync(file, "utf8") : null;
      writeFileSync(file, args[1] ?? "");
      const future = new Date(Date.now() + 2000); // guarantee a distinct mtime
      utimesSync(file, future, future);
      logEvidence(session, { cmd: "external-write", file, before });
      return out({ file, before });
    }
    case "read-disk": {
      const file = workPath(args[0] ?? die("read-disk <file>"));
      if (!existsSync(file)) return out({ file, exists: false });
      const text = readFileSync(file, "utf8");
      const st = (await import("node:fs")).statSync(file);
      logEvidence(session, { cmd: "read-disk", file, text });
      return out({
        file,
        exists: true,
        size: st.size,
        mtimeMs: st.mtimeMs,
        text,
      });
    }
    case "open": {
      const paths = args.map(workPath);
      return out(await drive(session, "open", "open", { paths }));
    }
    case "open-folder":
      return out(
        await drive(session, "open-folder", "menu", {
          action: "file.openFolder",
          arg: bool(args, "--real")
            ? realpathSync(workPath(args[0] ?? die("open-folder <dir>")))
            : workPath(args[0] ?? die("open-folder <dir>")),
        }),
      );
    case "rename":
      return out(
        await drive(session, "rename", "rename", {
          path: bool(args, "--real")
            ? realpathSync(workPath(args[0] ?? die("rename <path> <newName>")))
            : workPath(args[0] ?? die("rename <path> <newName>")),
          name: args[1] ?? die("rename <path> <newName>"),
        }),
      );
    case "type": {
      const end = bool(args, "--end");
      return out(
        await drive(session, "type", "type", {
          text: args.join(" "),
          at: end ? "end" : "cursor",
        }),
      );
    }
    case "paste-html": {
      const html = readFileSync(
        workPath(args[0] ?? die("paste-html <htmlFile> [plainFile]")),
        "utf8",
      );
      const plain = args[1] ? readFileSync(workPath(args[1]), "utf8") : "";
      return out(
        await drive(session, "paste-html", "paste-html", { html, plain }),
      );
    }
    case "menu":
      return out(
        await drive(session, "menu", "menu", {
          action: args[0],
          arg: args[1] ?? null,
        }),
      );
    case "shortcut":
      return out(
        await drive(
          session,
          "shortcut",
          "key",
          parseCombo(args[0] ?? die("shortcut <Cmd+Shift+T>")),
        ),
      );
    case "click": {
      const selector = flag(args, "--selector");
      const text = flag(args, "--text");
      return out(
        await drive(session, "click", "click", {
          selector,
          text,
          meta: bool(args, "--meta"),
        }),
      );
    }
    case "query":
      return out(await drive(session, "query", "query", { selector: args[0] }));
    case "wait": {
      const timeoutMs = Number(flag(args, "--timeout") ?? 10000);
      const spec = {
        selector: flag(args, "--selector"),
        text: flag(args, "--text"),
        docIncludes: flag(args, "--doc-includes"),
        statusIncludes: flag(args, "--status-includes"),
        gone: bool(args, "--gone"),
        timeoutMs,
      };
      return out(await drive(session, "wait", "wait", spec, timeoutMs + 5000));
    }
    case "state":
      return out(await drive(session, "state", "state", {}));
    case "read-doc": {
      const r = await drive(session, "read-doc", "read-doc", {});
      writeFileSync(
        join(session.evidenceDir, `read-doc-${Date.now()}.md`),
        r.text,
      );
      return out(r);
    }
    case "set-save-path":
      return out(
        await drive(session, "set-save-path", "set-save-path", {
          path: workPath(args[0]),
        }),
      );
    case "inspect-pdf": {
      const { inspectPdfFile } = await import(
        join(REPO, "scripts/smoke-shared.mjs")
      );
      const info = inspectPdfFile(
        workPath(args[0] ?? die("inspect-pdf <file>")),
      );
      logEvidence(session, { cmd: "inspect-pdf", info });
      return out(info);
    }
    case "note":
      logEvidence(session, { cmd: "note", text: args.join(" ") });
      return out({});
    case "screenshot": {
      const name = (args[0] ?? "shot").replace(/[^\w.-]/g, "_");
      const rect = await drive(session, "window-rect", "window-rect", {});
      const state = await drive(session, "state", "state", {});
      const png = join(session.evidenceDir, `${name}.png`);
      writeFileSync(
        join(session.evidenceDir, `${name}.state.json`),
        JSON.stringify(state, null, 2),
      );
      const s = rect.scaleFactor || 1;
      const region = [rect.x, rect.y, rect.width, rect.height].map((v) =>
        Math.round(v / s),
      );
      const cap = spawnSync(
        "screencapture",
        ["-x", "-R", region.join(","), png],
        { timeout: 15000 },
      );
      const captured = cap.status === 0 && existsSync(png);
      logEvidence(session, {
        cmd: "screenshot",
        name,
        png: captured ? png : null,
        region,
      });
      return out({
        png: captured ? png : null,
        stateJson: join(session.evidenceDir, `${name}.state.json`),
        region,
        note: captured
          ? undefined
          : "screencapture failed (screen-recording permission?); state json still saved",
      });
    }
    default:
      die(`unknown command '${cmd}'; run help`);
  }
}

main().catch((err) => die(err instanceof Error ? err.message : String(err)));
