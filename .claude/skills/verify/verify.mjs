#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
/**
 * Step-by-step driver for the REAL Kalamos desktop app (macOS). #199, #230
 *
 * Drives a `smoke-test` debug build started in `KALAMOS_SMOKE_MODE=interactive`:
 * an in-page driver polls a per-run file queue, so every command below returns
 * the result of one real user-level step. Never touches /Applications, real app
 * data, or a running Kalamos: each launch gets an isolated run directory under
 * `/tmp/kalamos-test/verify-<run-id>/` and verifies `runId` on every command
 * and reply.
 *
 *   node .claude/skills/verify/verify.mjs <command> [args]    (see `help`)
 */
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const BUNDLE_ID = "io.kalamos.app.smoke";
export const MARKER = "KALAMOS_SMOKE_TEST_HARNESS_ENABLED";
const RUN_ID_RE = /^[A-Za-z0-9._-]+$/;

export function resolveVerifyEnv(env = process.env, scriptDir = SCRIPT_DIR) {
  const repo = resolve(scriptDir, "../../..");
  const worktree = env.KALAMOS_VERIFY_WORKTREE?.trim()
    ? resolve(env.KALAMOS_VERIFY_WORKTREE.trim())
    : repo;
  const verifyRoot = env.KALAMOS_VERIFY_ROOT?.trim()
    ? resolve(env.KALAMOS_VERIFY_ROOT.trim())
    : "/tmp/kalamos-test";
  const evidenceRoot = join(worktree, ".verify-evidence");
  return {
    repo,
    worktree,
    verifyRoot,
    evidenceRoot,
    pointerPath: join(evidenceRoot, "current-run.json"),
    lockPath: join(verifyRoot, "verify-active.lock"),
    legacySessionPath: join(verifyRoot, "verify", "session.json"),
  };
}

export function generateRunId() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

export function validateRunId(runId) {
  if (
    typeof runId !== "string" ||
    !runId ||
    !RUN_ID_RE.test(runId) ||
    runId.includes("..")
  ) {
    throw new Error(`invalid run-id: ${String(runId)}`);
  }
  return runId;
}

export function runPaths(verifyRoot, runId) {
  validateRunId(runId);
  const runDir = join(verifyRoot, `verify-${runId}`);
  return {
    runDir,
    workDir: join(runDir, "work"),
    dataDir: join(runDir, "appdata"),
    ctlDir: join(runDir, "ctl"),
    sessionPath: join(runDir, "session.json"),
  };
}

function readJsonSafe(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, path);
}

export function alive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function isLockAlive(lock, isAliveFn = alive) {
  if (!lock || typeof lock !== "object") return false;
  if (typeof lock.pid === "number" && lock.pid > 0) {
    return Boolean(isAliveFn(lock.pid));
  }
  if (typeof lock.launcherPid === "number" && lock.launcherPid > 0) {
    return Boolean(isAliveFn(lock.launcherPid));
  }
  return false;
}

/**
 * Atomically claim the machine-wide verify instance lock (coordinates the
 * shared `io.kalamos.app.smoke` macOS bundle identifier across worktrees).
 * Uses write-to-tmp + POSIX hard-link (`linkSync`) so the lock file is never
 * visible half-written and concurrent launchers cannot race past `EEXIST`.
 */
export function acquireInstanceLock(
  lockPath,
  info,
  { isAliveFn = alive, maxAttempts = 5 } = {},
) {
  const dir = dirname(lockPath);
  mkdirSync(dir, { recursive: true });
  const reclaimPath = `${lockPath}.reclaim`;

  const tryClaim = () => {
    const tmp = join(
      dir,
      `.verify-active.lock.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
    );
    writeFileSync(tmp, JSON.stringify(info, null, 2));
    try {
      linkSync(tmp, lockPath);
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      return false;
    } finally {
      rmSync(tmp, { force: true });
    }
  };

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (tryClaim()) {
      return { acquired: true, conflict: null };
    }

    const existing = readJsonSafe(lockPath);
    if (isLockAlive(existing, isAliveFn)) {
      return { acquired: false, conflict: existing };
    }

    // Serialize stale-lock reclamation so two racing launchers cannot unlink
    // each other's newly claimed lock.
    let reclaimFd = null;
    try {
      reclaimFd = openSync(reclaimPath, "wx");
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      // Clean up abandoned reclaim guard older than 10 s, otherwise retry loop.
      try {
        if (Date.now() - statSync(reclaimPath).mtimeMs > 10_000) {
          rmSync(reclaimPath, { force: true });
        }
      } catch {
        // already removed by peer
      }
      continue;
    }
    try {
      const rechecked = readJsonSafe(lockPath);
      if (isLockAlive(rechecked, isAliveFn)) {
        return { acquired: false, conflict: rechecked };
      }
      rmSync(lockPath, { force: true });
      if (tryClaim()) {
        return { acquired: true, conflict: null };
      }
    } finally {
      closeSync(reclaimFd);
      rmSync(reclaimPath, { force: true });
    }
  }

  return { acquired: false, conflict: readJsonSafe(lockPath) };
}

export function updateInstanceLock(lockPath, expectedRunId, patch) {
  const existing = readJsonSafe(lockPath);
  if (!existing || existing.runId !== expectedRunId) return false;
  writeJsonAtomic(lockPath, { ...existing, ...patch });
  return true;
}

export function releaseInstanceLock(lockPath, expectedRunId) {
  const existing = readJsonSafe(lockPath);
  if (!existing || existing.runId !== expectedRunId) return false;
  rmSync(lockPath, { force: true });
  return true;
}

export function formatConflictMessage(conflict) {
  const worktree = conflict?.worktree ?? "<unknown worktree>";
  const pid = conflict?.pid ?? conflict?.launcherPid ?? "<unknown>";
  const runId = conflict?.runId ?? "<unknown>";
  const bundleId = conflict?.bundleId ?? BUNDLE_ID;
  const legacyNote = conflict?.legacy ? " (legacy verify session)" : "";
  return `another verify instance is already running${legacyNote} (shared bundle id ${bundleId}): worktree=${worktree}, pid=${pid}, runId=${runId}; wait for that worktree to run \`v cleanup\` before launching (never double-drive)`;
}

export function validateReplyRunId(reply, expectedRunId) {
  if (!reply || typeof reply !== "object") {
    return { ok: false, error: "invalid reply payload" };
  }
  if (reply.runId !== expectedRunId) {
    const actual = reply.runId ?? "<missing>";
    const suffix = reply.error ? ` (${reply.error})` : "";
    return {
      ok: false,
      error: `refused reply with mismatched runId: expected '${expectedRunId}', got '${actual}'${suffix}`,
      details: {
        expectedRunId,
        receivedRunId: reply.runId ?? null,
        replyError: reply.error ?? null,
      },
    };
  }
  return { ok: true, error: null, details: null };
}

export function resolveSession(cfg, requestedRunId = null) {
  if (requestedRunId) {
    try {
      validateRunId(requestedRunId);
    } catch (err) {
      return {
        session: null,
        source: "explicit",
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const direct = readJsonSafe(
      runPaths(cfg.verifyRoot, requestedRunId).sessionPath,
    );
    if (direct && direct.runId === requestedRunId) {
      return { session: direct, source: "explicit", error: null };
    }

    // Also check current worktree pointer (handles `--keep-data` where a new
    // runId reuses an earlier runDir).
    const pointer = readJsonSafe(cfg.pointerPath);
    if (pointer?.runId === requestedRunId && pointer.runDir) {
      const fromPointer = readJsonSafe(join(pointer.runDir, "session.json"));
      if (fromPointer && fromPointer.runId === requestedRunId) {
        return { session: fromPointer, source: "explicit", error: null };
      }
    }

    // Fallback: scan verify-* dirs under verifyRoot for a session carrying requestedRunId.
    if (existsSync(cfg.verifyRoot)) {
      for (const entry of readdirSync(cfg.verifyRoot)) {
        if (!entry.startsWith("verify-")) continue;
        const candidate = readJsonSafe(
          join(cfg.verifyRoot, entry, "session.json"),
        );
        if (candidate && candidate.runId === requestedRunId) {
          return { session: candidate, source: "explicit", error: null };
        }
      }
    }

    return {
      session: null,
      source: "explicit",
      error: `no session found for runId '${requestedRunId}'`,
    };
  }

  const pointer = readJsonSafe(cfg.pointerPath);
  if (!pointer?.runDir || !pointer.runId) {
    return { session: null, source: "worktree", error: null };
  }
  if (pointer.worktree && pointer.worktree !== cfg.worktree) {
    return {
      session: null,
      source: "worktree",
      error: `worktree pointer mismatch: pointer belongs to ${pointer.worktree}, current worktree is ${cfg.worktree}`,
    };
  }
  const session = readJsonSafe(join(pointer.runDir, "session.json"));
  if (!session) {
    return { session: null, source: "worktree", error: null };
  }
  if (session.runId !== pointer.runId || session.worktree !== cfg.worktree) {
    return {
      session: null,
      source: "worktree",
      error: `session mismatch in ${pointer.runDir} (expected runId=${pointer.runId}, worktree=${cfg.worktree})`,
    };
  }
  return { session, source: "worktree", error: null };
}

function buildHelp(cfg) {
  return `verify.mjs commands (every command prints one JSON object; exit 1 on failure)
  launch [--binary P] [--build] [--keep-data]  start isolated real app (waits until editor is usable);
                                    --keep-data keeps work/ and appdata/ (restart after crash)
  crash                             SIGKILL our app (a real crash: no flush, scratch and recovery kept)
  write-recovery <docId> <file> <draft> [--baseline-from-disk]
                                    write the recovery entry a crash leaves behind for a named file
  doctor [--idle [sec]]             read-only: is this instance ours, alive, usable? (--idle waits sec [default 120] first)
  write <file> [text|--from F]      create/overwrite a fixture under this run's work dir
  open <file>...                    open files in tabs via the real open-with pipeline
  open-folder <dir> [--real]        open a folder in the sidebar (native dialog is stubbed); --real = canonical path
                                    (/private/tmp), the form open tabs use, so open tabs match sidebar rows
  rename <path> <newName> [--real]  sidebar context menu -> Rename -> type -> Enter (file or folder)
  type <text> [--end]               insert text at the caret (or end of doc)
  paste-html <htmlFile> [plainFile] dispatch a real paste event with text/html (+ plain)
  paste-image <imageFile> [mime]    dispatch a real paste event with an image File
  menu <action> [arg]               menu action, e.g. file.save file.exportPdf file.versionHistory
  shortcut <combo>                  e.g. Cmd+Shift+T, Cmd+W, Cmd+S (dispatched as keydown)
  focus                             dispatch synthetic window focus + visibilitychange (never steals OS focus)
  blur                              dispatch synthetic window blur (never steals OS focus)
  click [--selector S] [--text T] [--meta]   click a button/option/tab/element (--meta = Cmd+click, follows editor links)
  query <selector>                  list matching elements (text + attributes)
  wait --selector S [--text T] [--gone] | --doc-includes T | --status-includes T [--timeout ms]
  state                             tabs, status bar, banner, autocomplete options, broken links, JS errors
  read-doc                          editor document text (real CodeMirror state)
  read-disk <file>                  file text from disk (+ size, mtime)
  external-write <file> <text>      modify a file behind the app's back (external edit)
  set-save-path <file>              answer the next Save dialog (PDF export) with this path
  screenshot <name>                 PNG of the app's WebView content only (+ state json) into evidence
  inspect-pdf <file>                PDF page count + embedded built-in fonts
  note <text>                       append a line to the evidence log
  cleanup [--rm-evidence]           quit our app instance, delete this run's scratch; evidence is kept
Isolation: each launch creates ${cfg.verifyRoot}/verify-<run-id>/{work,appdata,ctl,session.json}
and binds it to this worktree (${cfg.worktree}). Pass --run <run-id> (or KALAMOS_VERIFY_RUN_ID) to target a specific run.
Evidence: ${cfg.evidenceRoot}/<run-id>/ (gitignored, survives cleanup).`;
}

function die(msg, extra = {}) {
  console.log(JSON.stringify({ ok: false, error: msg, ...extra }, null, 2));
  process.exit(1);
}

function workPath(session, p) {
  const workDir = session.workDir;
  const abs = resolve(workDir, p);
  if (abs !== workDir && !abs.startsWith(workDir + sep)) {
    die(`path must be inside ${workDir}: ${p}`);
  }
  return abs;
}

function logEvidence(session, entry) {
  if (!session?.evidenceDir) return;
  mkdirSync(session.evidenceDir, { recursive: true });
  appendFileSync(
    join(session.evidenceDir, "log.jsonl"),
    `${JSON.stringify({ t: new Date().toISOString(), runId: session.runId, ...entry })}\n`,
  );
}

function newestBinary(cfg, explicit) {
  if (explicit) return resolve(explicit);
  const target =
    process.env.CARGO_TARGET_DIR ?? join(cfg.repo, "src-tauri", "target");
  return join(target, "debug", "kalamos");
}

function hasMarker(binary) {
  return readFileSync(binary).includes(Buffer.from(MARKER));
}

function readProcessSummary(pid) {
  try {
    const r = spawnSync(
      "ps",
      ["-o", "pid=,stat=,pcpu=,etime=", "-p", String(pid)],
      {
        encoding: "utf8",
        timeout: 1000,
      },
    );
    const line = r.stdout?.trim();
    return line || null;
  } catch {
    return null;
  }
}

export function diagnoseTimeout({
  op,
  id,
  runId = null,
  timeoutMs,
  pid,
  pidAlive,
  cmdPath,
  replyPath,
  evidenceDir,
  processInfo = pidAlive ? readProcessSummary(pid) : null,
}) {
  const cmdPending = existsSync(cmdPath);
  let cmdIdOnDisk = null;
  if (cmdPending) {
    try {
      cmdIdOnDisk = JSON.parse(readFileSync(cmdPath, "utf8"))?.id ?? null;
    } catch {
      cmdIdOnDisk = null;
    }
    // Remove our own unconsumed command so a late wakeup will not execute it.
    if (cmdIdOnDisk === id) {
      rmSync(cmdPath, { force: true });
    }
  }

  const replyPresent = existsSync(replyPath);
  let replyIdOnDisk = null;
  let replyMalformed = false;
  if (replyPresent) {
    try {
      replyIdOnDisk = JSON.parse(readFileSync(replyPath, "utf8"))?.id ?? null;
    } catch {
      replyMalformed = true;
    }
  }

  let stuckAt;
  let message;
  if (!pidAlive) {
    stuckAt = "app-exited";
    message = `app exited (pid ${pid}) while waiting for '${op}'`;
  } else if (cmdPending && (cmdIdOnDisk === id || cmdIdOnDisk === null)) {
    stuckAt = "command-not-consumed";
    message = `timed out after ${timeoutMs}ms waiting for '${op}': cmd.json was never consumed by the in-app driver (WebView/driver unresponsive or suspended)`;
  } else if (replyPresent && replyMalformed) {
    stuckAt = "reply-malformed";
    message = `timed out after ${timeoutMs}ms waiting for '${op}': reply.json exists but is not valid JSON`;
  } else if (replyPresent && replyIdOnDisk !== id) {
    stuckAt = "reply-mismatch";
    message = `timed out after ${timeoutMs}ms waiting for '${op}': reply.json has stale id '${replyIdOnDisk}' (expected '${id}')`;
  } else {
    stuckAt = "awaiting-handler-reply";
    message = `timed out after ${timeoutMs}ms waiting for '${op}': app consumed cmd.json but never wrote reply.json (handler hung or IPC did not resolve)`;
  }

  const details = {
    op,
    cmdId: id,
    ...(runId ? { runId } : {}),
    timeoutMs,
    stuckAt,
    pid,
    pidAlive,
    processInfo,
    ctlDir: dirname(cmdPath),
    cmdPending,
    replyPresent,
    ...(replyPresent ? { replyIdOnDisk, replyMalformed } : {}),
    ...(evidenceDir
      ? {
          appLog: join(evidenceDir, "app.log"),
          appEventsLog: join(evidenceDir, "app-events.log"),
        }
      : {}),
    hint: "Inspect appLog/appEventsLog or run 'v cleanup' and 'v launch' again.",
  };
  return { message, details };
}

export function parseIdleSeconds(args, defaultSeconds = 120) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--idle") {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        const parsed = Number(next);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(
            `--idle expects a positive number of seconds, got: ${next}`,
          );
        }
        args.splice(i, 2);
        return parsed;
      }
      args.splice(i, 1);
      return defaultSeconds;
    }
    if (arg.startsWith("--idle=")) {
      const raw = arg.slice("--idle=".length);
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(
          `--idle expects a positive number of seconds, got: ${raw}`,
        );
      }
      args.splice(i, 1);
      return parsed;
    }
  }
  return null;
}

class VerifyCommandError extends Error {
  constructor(message, details = {}, code = "COMMAND_ERROR") {
    super(message);
    this.details = details;
    this.code = code;
  }
}

async function sendCommand(session, op, args = {}, timeoutMs = 30000) {
  if (!alive(session.pid)) {
    throw new VerifyCommandError(
      "app process is not running; run launch again",
      {
        op,
        runId: session.runId,
        stuckAt: "app-not-running",
        pid: session.pid,
        pidAlive: false,
      },
      "NOT_RUNNING",
    );
  }
  const id = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const cmdPath = join(session.ctlDir, "cmd.json");
  const replyPath = join(session.ctlDir, "reply.json");
  rmSync(replyPath, { force: true });
  const tmp = join(session.ctlDir, "cmd.json.tmp");
  writeFileSync(tmp, JSON.stringify({ id, runId: session.runId, op, args }));
  renameSync(tmp, cmdPath);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(replyPath)) {
      let reply;
      try {
        reply = JSON.parse(readFileSync(replyPath, "utf8"));
      } catch {
        reply = null;
      }
      if (reply) {
        const check = validateReplyRunId(reply, session.runId);
        if (!check.ok) {
          rmSync(replyPath, { force: true });
          const err = new Error(check.error);
          err.code = "RUN_ID_MISMATCH";
          err.details = check.details;
          throw err;
        }
        if (reply.id === id) {
          rmSync(replyPath, { force: true });
          return reply;
        }
      }
    }
    if (!alive(session.pid)) {
      const diag = diagnoseTimeout({
        op,
        id,
        runId: session.runId,
        timeoutMs,
        pid: session.pid,
        pidAlive: false,
        cmdPath,
        replyPath,
        evidenceDir: session.evidenceDir,
      });
      throw new VerifyCommandError(diag.message, diag.details, "APP_EXITED");
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  const diag = diagnoseTimeout({
    op,
    id,
    runId: session.runId,
    timeoutMs,
    pid: session.pid,
    pidAlive: alive(session.pid),
    cmdPath,
    replyPath,
    evidenceDir: session.evidenceDir,
  });
  throw new VerifyCommandError(diag.message, diag.details, "TIMEOUT");
}

async function send(session, op, args = {}, timeoutMs = 30000) {
  try {
    return await sendCommand(session, op, args, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const details = err?.details ?? {};
    logEvidence(session, {
      cmd: op,
      args,
      ok: false,
      error: msg,
      ...details,
    });
    die(msg, details);
  }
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

function extractRunFlag(argv) {
  const rest = [];
  let runId = null;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--run" || token === "--run-id") {
      if (i + 1 >= argv.length) die(`${token} requires a run-id`);
      runId = argv[++i];
    } else {
      rest.push(token);
    }
  }
  return { runId, rest };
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

function checkLegacyConflict(cfg) {
  const legacy = readJsonSafe(cfg.legacySessionPath);
  if (!legacy || !alive(legacy.pid)) return null;
  const inferredWorktree = legacy.evidenceDir
    ? dirname(dirname(legacy.evidenceDir))
    : "<legacy>";
  return {
    runId: legacy.runId ?? "<legacy>",
    pid: legacy.pid,
    worktree: inferredWorktree,
    bundleId: BUNDLE_ID,
    runDir: dirname(cfg.legacySessionPath),
    legacy: true,
  };
}

async function stopPid(pid) {
  if (!alive(pid)) return false;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return false;
  }
  for (let i = 0; i < 50 && alive(pid); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (alive(pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already exited
    }
  }
  return true;
}

async function main() {
  const cfg = resolveVerifyEnv();
  const { runId: flagRunId, rest } = extractRunFlag(process.argv.slice(2));
  const requestedRunId =
    flagRunId ?? (process.env.KALAMOS_VERIFY_RUN_ID?.trim() || null);
  const [cmd, ...args] = rest;

  if (!cmd || cmd === "help" || cmd === "--help") {
    console.log(buildHelp(cfg));
    return;
  }
  if (process.platform !== "darwin") {
    die(
      "verify.mjs drives the macOS app only; see SKILL.md Gotchas for Windows",
    );
  }

  if (cmd === "launch") {
    const legacyConflict = checkLegacyConflict(cfg);
    if (legacyConflict) {
      die(formatConflictMessage(legacyConflict), { conflict: legacyConflict });
    }

    const binaryArg = flag(args, "--binary");
    const doBuild = bool(args, "--build");
    const keepData = bool(args, "--keep-data");

    const prevLookup = resolveSession(cfg, keepData ? requestedRunId : null);
    const prevSession = prevLookup.session;
    if (prevSession && alive(prevSession.pid)) {
      const conflict = {
        runId: prevSession.runId,
        pid: prevSession.pid,
        worktree: prevSession.worktree ?? cfg.worktree,
        bundleId: BUNDLE_ID,
        runDir: prevSession.runDir,
      };
      die(formatConflictMessage(conflict), { conflict });
    }

    const runId = generateRunId();
    const reusePrevDir = Boolean(
      keepData && prevSession?.runDir && existsSync(prevSession.runDir),
    );
    const paths = reusePrevDir
      ? {
          runDir: prevSession.runDir,
          workDir: prevSession.workDir,
          dataDir: prevSession.dataDir,
          ctlDir: prevSession.ctlDir,
          sessionPath: join(prevSession.runDir, "session.json"),
        }
      : runPaths(cfg.verifyRoot, runId);

    const lockResult = acquireInstanceLock(cfg.lockPath, {
      runId,
      pid: null,
      launcherPid: process.pid,
      worktree: cfg.worktree,
      bundleId: BUNDLE_ID,
      runDir: paths.runDir,
      startedAt: Date.now(),
    });
    if (!lockResult.acquired) {
      die(formatConflictMessage(lockResult.conflict), {
        conflict: lockResult.conflict,
      });
    }

    let childPid = null;
    const abortLaunch = async (msg, extra = {}) => {
      if (childPid) await stopPid(childPid);
      releaseInstanceLock(cfg.lockPath, runId);
      if (!reusePrevDir) {
        rmSync(paths.runDir, { recursive: true, force: true });
        const cur = readJsonSafe(cfg.pointerPath);
        if (cur?.runId === runId) {
          rmSync(cfg.pointerPath, { force: true });
        }
      }
      die(msg, extra);
    };

    try {
      const binary = newestBinary(cfg, binaryArg);
      if (doBuild) {
        const r = spawnSync(
          "cargo",
          [
            "build",
            "--manifest-path",
            join(cfg.repo, "src-tauri/Cargo.toml"),
            "--features",
            "smoke-test,tauri/custom-protocol",
          ],
          { cwd: cfg.repo, stdio: "inherit" },
        );
        if (r.status !== 0) await abortLaunch("cargo build failed");
      }
      if (!existsSync(binary)) {
        await abortLaunch(
          `binary not found: ${binary} (build it: see SKILL.md Launch)`,
        );
      }
      if (!hasMarker(binary)) {
        await abortLaunch(
          `${binary} has no smoke-test harness (built without --features smoke-test); rebuild`,
        );
      }
      if (!existsSync(join(cfg.worktree, "dist", "index.html"))) {
        await abortLaunch("dist/ missing; run `npm run build` first");
      }

      if (reusePrevDir) {
        rmSync(paths.ctlDir, { recursive: true, force: true });
      } else {
        if (
          prevSession &&
          prevSession.worktree === cfg.worktree &&
          prevSession.runDir &&
          prevSession.runDir !== paths.runDir &&
          !alive(prevSession.pid)
        ) {
          rmSync(prevSession.runDir, { recursive: true, force: true });
        }
        rmSync(paths.runDir, { recursive: true, force: true });
      }

      const evidenceDir = join(cfg.evidenceRoot, runId);
      for (const d of [
        paths.workDir,
        paths.dataDir,
        paths.ctlDir,
        evidenceDir,
      ]) {
        mkdirSync(d, { recursive: true });
      }
      const appLog = join(evidenceDir, "app.log");
      const fd = openSync(appLog, "w");
      const child = spawn(binary, [], {
        detached: true,
        stdio: ["ignore", fd, fd],
        env: {
          ...process.env,
          KALAMOS_SMOKE_MODE: "interactive",
          KALAMOS_SMOKE_RUN_ID: runId,
          KALAMOS_SMOKE_DATA_DIR: paths.dataDir,
          KALAMOS_SMOKE_WORK_DIR: paths.workDir,
          KALAMOS_SMOKE_CTL_DIR: paths.ctlDir,
          KALAMOS_SMOKE_APP_LOG: join(evidenceDir, "app-events.log"),
        },
      });
      closeSync(fd);
      child.unref();
      childPid = child.pid;
      updateInstanceLock(cfg.lockPath, runId, { pid: child.pid });

      const session = {
        runId,
        pid: child.pid,
        worktree: cfg.worktree,
        binary,
        runDir: paths.runDir,
        workDir: paths.workDir,
        dataDir: paths.dataDir,
        ctlDir: paths.ctlDir,
        evidenceDir,
        startedAt: Date.now(),
      };
      writeJsonAtomic(paths.sessionPath, session);
      writeJsonAtomic(cfg.pointerPath, {
        runId,
        worktree: cfg.worktree,
        runDir: paths.runDir,
      });

      // Ready = frontend ready AND editor mounted (not merely "process exists").
      const deadline = Date.now() + 60000;
      let doctor = null;
      let lastError = null;
      while (Date.now() < deadline) {
        if (!alive(child.pid)) {
          await abortLaunch("app exited during launch", { appLog, runId });
        }
        if (existsSync(join(paths.ctlDir, "cmd.json"))) {
          await new Promise((r) => setTimeout(r, 100));
          continue;
        }
        let reply = null;
        try {
          reply = await sendCommand(session, "doctor", {}, 4000);
        } catch (err) {
          if (err?.code === "RUN_ID_MISMATCH") {
            await abortLaunch(err.message, { ...err.details, appLog, runId });
          }
          if (err?.code === "NOT_RUNNING" || err?.code === "APP_EXITED") {
            await abortLaunch("app exited during launch", { appLog, runId });
          }
          // TIMEOUT while WebView is still booting: record diagnostic and retry until deadline.
          lastError = {
            error: err instanceof Error ? err.message : String(err),
            ...(err?.details ?? {}),
          };
        }
        if (
          reply?.ok &&
          reply.result?.frontendReady &&
          reply.result?.editorMounted
        ) {
          if (reply.result.runId && reply.result.runId !== runId) {
            await abortLaunch(
              `doctor reported mismatched runId: expected '${runId}', got '${reply.result.runId}'`,
              { appLog, runId },
            );
          }
          doctor = reply.result;
          break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      if (!doctor) {
        await abortLaunch("app did not become usable within 60s", {
          appLog,
          runId,
          lastError,
        });
      }
      logEvidence(session, { cmd: "launch", binary, doctor });
      out({
        pid: child.pid,
        runId,
        worktree: cfg.worktree,
        runDir: paths.runDir,
        workDir: paths.workDir,
        dataDir: paths.dataDir,
        ctlDir: paths.ctlDir,
        evidenceDir,
        doctor,
      });
      return;
    } catch (err) {
      await abortLaunch(err instanceof Error ? err.message : String(err));
    }
  }

  const lookup = resolveSession(cfg, requestedRunId);
  const session = lookup.session;

  if (cmd === "cleanup") {
    const removeEvidence = bool(args, "--rm-evidence");
    if (!session) {
      if (requestedRunId) {
        die(lookup.error ?? `no session found for runId '${requestedRunId}'`);
      }
      rmSync(cfg.pointerPath, { force: true });
      return out({
        note: "no session for this worktree; nothing removed",
        worktree: cfg.worktree,
      });
    }
    const stopped = await stopPid(session.pid);
    if (existsSync(session.evidenceDir)) {
      logEvidence(session, { cmd: "cleanup", stopped });
    }
    releaseInstanceLock(cfg.lockPath, session.runId);
    rmSync(session.runDir, { recursive: true, force: true });
    const currentPointer = readJsonSafe(cfg.pointerPath);
    if (currentPointer?.runId === session.runId) {
      rmSync(cfg.pointerPath, { force: true });
    }
    if (removeEvidence) {
      rmSync(session.evidenceDir, { recursive: true, force: true });
    }
    return out({
      runId: session.runId,
      stopped,
      scratchRemoved: !existsSync(session.runDir),
      evidenceKept: !removeEvidence && existsSync(session.evidenceDir),
      evidenceDir: session.evidenceDir,
    });
  }

  if (!session) {
    die(
      lookup.error ??
        `no session for worktree ${cfg.worktree}; run launch first`,
    );
  }

  if (cmd === "crash") {
    if (!alive(session.pid)) die("app is not running");
    process.kill(session.pid, "SIGKILL");
    for (let i = 0; i < 50 && alive(session.pid); i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
    releaseInstanceLock(cfg.lockPath, session.runId);
    logEvidence(session, { cmd: "crash", pid: session.pid });
    return out({
      crashed: !alive(session.pid),
      pid: session.pid,
      runId: session.runId,
    });
  }
  if (cmd === "write-recovery") {
    const docId = args[0] ?? die("write-recovery <docId> <file> <draft>");
    const file = workPath(
      session,
      args[1] ?? die("write-recovery <docId> <file> <draft>"),
    );
    const draft = args[2] ?? die("write-recovery <docId> <file> <draft>");
    const baselineHash = bool(args, "--baseline-from-disk")
      ? createHash("sha256").update(readFileSync(file)).digest("hex")
      : null;
    const dir = join(session.dataDir, "recovery");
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
      let idleSeconds = null;
      try {
        idleSeconds = parseIdleSeconds(args, 120);
      } catch (err) {
        die(err instanceof Error ? err.message : String(err));
      }
      let idleCheck = null;
      if (idleSeconds !== null) {
        const idleStart = Date.now();
        const idleDeadline = idleStart + idleSeconds * 1000;
        while (Date.now() < idleDeadline) {
          if (!alive(session.pid)) {
            die(
              `app exited after ${Math.round((Date.now() - idleStart) / 1000)}s of ${idleSeconds}s idle check`,
              {
                pid: session.pid,
                runId: session.runId,
                stuckAt: "app-exited-during-idle",
              },
            );
          }
          const remaining = idleDeadline - Date.now();
          await new Promise((r) => setTimeout(r, Math.min(500, remaining)));
        }
        idleCheck = { idleSeconds, waitedMs: Date.now() - idleStart };
      }

      const problems = [];
      if (!alive(session.pid)) problems.push("process not running");
      if (!hasMarker(session.binary))
        problems.push("binary lacks smoke harness");
      let result = null;
      let replyLatencyMs = null;
      if (problems.length === 0) {
        const probeStart = Date.now();
        const reply = await send(session, "doctor", {}, 8000);
        replyLatencyMs = Date.now() - probeStart;
        result = reply.result;
        if (result?.runId && result.runId !== session.runId) {
          problems.push(
            `runId mismatch (expected ${session.runId}, got ${result.runId})`,
          );
        }
        if (!result?.frontendReady) problems.push("frontend not ready");
        if (!result?.editorMounted) problems.push("editor not mounted");
        if (result?.state?.jsErrors?.length)
          problems.push("JS errors captured");
      }
      if (idleCheck) idleCheck.replyLatencyMs = replyLatencyMs;
      const body = {
        pid: session.pid,
        binary: session.binary,
        runId: session.runId,
        worktree: session.worktree,
        runDir: session.runDir,
        problems,
        ...(idleCheck ? { idleCheck } : {}),
        doctor: result,
      };
      logEvidence(session, {
        cmd: "doctor",
        problems,
        ...(idleCheck ? { idleCheck } : {}),
      });
      return problems.length ? die("instance is not healthy", body) : out(body);
    }
    case "write": {
      const file = workPath(
        session,
        args[0] ?? die("write <file> <text>|--from F"),
      );
      const from = flag(args, "--from");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, from ? readFileSync(from) : (args[1] ?? ""));
      logEvidence(session, { cmd: "write", file });
      return out({ file });
    }
    case "external-write": {
      const file = workPath(
        session,
        args[0] ?? die("external-write <file> <text>"),
      );
      const before = existsSync(file) ? readFileSync(file, "utf8") : null;
      writeFileSync(file, args[1] ?? "");
      const future = new Date(Date.now() + 2000); // guarantee a distinct mtime
      utimesSync(file, future, future);
      logEvidence(session, { cmd: "external-write", file, before });
      return out({ file, before });
    }
    case "read-disk": {
      const file = workPath(session, args[0] ?? die("read-disk <file>"));
      if (!existsSync(file)) return out({ file, exists: false });
      const text = readFileSync(file, "utf8");
      const st = statSync(file);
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
      const paths = args.map((p) => workPath(session, p));
      return out(await drive(session, "open", "open", { paths }));
    }
    case "open-folder":
      return out(
        await drive(session, "open-folder", "menu", {
          action: "file.openFolder",
          arg: bool(args, "--real")
            ? realpathSync(
                workPath(session, args[0] ?? die("open-folder <dir>")),
              )
            : workPath(session, args[0] ?? die("open-folder <dir>")),
        }),
      );
    case "rename":
      return out(
        await drive(session, "rename", "rename", {
          path: bool(args, "--real")
            ? realpathSync(
                workPath(session, args[0] ?? die("rename <path> <newName>")),
              )
            : workPath(session, args[0] ?? die("rename <path> <newName>")),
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
        workPath(session, args[0] ?? die("paste-html <htmlFile> [plainFile]")),
        "utf8",
      );
      const plain = args[1]
        ? readFileSync(workPath(session, args[1]), "utf8")
        : "";
      return out(
        await drive(session, "paste-html", "paste-html", { html, plain }),
      );
    }
    case "paste-image": {
      const filePath = workPath(
        session,
        args[0] ?? die("paste-image <imageFile> [mime]"),
      );
      const ext = filePath.split(".").pop()?.toLowerCase() ?? "png";
      const mimeMap = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        svg: "image/svg+xml",
      };
      const mime = args[1] ?? mimeMap[ext] ?? "image/png";
      const base64 = readFileSync(filePath).toString("base64");
      const name = filePath.split("/").pop() ?? "clip.png";
      return out(
        await drive(session, "paste-image", "paste-image", {
          base64,
          mime,
          name,
        }),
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
    case "focus":
      return out(await drive(session, "focus", "focus", {}));
    case "blur":
      return out(await drive(session, "blur", "blur", {}));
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
          path: workPath(session, args[0]),
        }),
      );
    case "inspect-pdf": {
      const { inspectPdfFile } = await import(
        join(cfg.repo, "scripts/smoke-shared.mjs")
      );
      const info = inspectPdfFile(
        workPath(session, args[0] ?? die("inspect-pdf <file>")),
      );
      logEvidence(session, { cmd: "inspect-pdf", info });
      return out(info);
    }
    case "note":
      logEvidence(session, { cmd: "note", text: args.join(" ") });
      return out({});
    case "screenshot": {
      // App-only: WebKit renders the page itself, so overlapping windows and
      // other apps can never appear, and no screen-recording permission is
      // needed. Never shell out to the OS screen-capture tool (check-rules:
      // no-screen-capture).
      const name = (args[0] ?? "shot").replace(/[^\w.-]/g, "_");
      const state = await drive(session, "state", "state", {});
      const png = join(session.evidenceDir, `${name}.png`);
      const stateJson = join(session.evidenceDir, `${name}.state.json`);
      writeFileSync(stateJson, JSON.stringify(state, null, 2));
      const shot = await drive(session, "screenshot", "screenshot", {
        path: png,
      });
      logEvidence(session, { cmd: "screenshot", name, png, ...shot });
      return out({
        png,
        stateJson,
        width: shot.width,
        height: shot.height,
        note: "WebView content only (no title bar, native menus or dialogs)",
      });
    }
    default:
      die(`unknown command '${cmd}'; run help`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((err) => die(err instanceof Error ? err.message : String(err)));
}
