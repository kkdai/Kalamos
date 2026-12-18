import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  acquireInstanceLock,
  formatConflictMessage,
  generateRunId,
  releaseInstanceLock,
  resolveSession,
  resolveVerifyEnv,
  runPaths,
  updateInstanceLock,
  validateReplyRunId,
} from "../.claude/skills/verify/verify.mjs";

const VERIFY_SCRIPT = resolve(".claude/skills/verify/verify.mjs");

function makeTestRoot(prefix) {
  const base =
    process.platform === "win32"
      ? join(tmpdir(), "kalamos-test")
      : "/tmp/kalamos-test";
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

function makeFakeWorktree(root, name) {
  const wt = join(root, name);
  mkdirSync(join(wt, "dist"), { recursive: true });
  writeFileSync(
    join(wt, "dist", "index.html"),
    "<!doctype html><title>mock</title>",
  );
  return wt;
}

/**
 * Create a lightweight executable Node script that mimics a `smoke-test`
 * Kalamos binary: contains the harness marker, polls `KALAMOS_SMOKE_CTL_DIR`,
 * validates `KALAMOS_SMOKE_RUN_ID`, logs every executed command to
 * `<KALAMOS_SMOKE_DATA_DIR>/received.jsonl`, and replies to `doctor`/`state`/`type`/`key`.
 */
function makeMockSmokeBinary(
  dir,
  { replyRunIdOverride = null, omitReplyRunId = false } = {},
) {
  const binPath = join(
    dir,
    `mock-kalamos-${Math.random().toString(36).slice(2, 8)}`,
  );
  const script = `#!/usr/bin/env node
// KALAMOS_SMOKE_TEST_HARNESS_ENABLED
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ctlDir = process.env.KALAMOS_SMOKE_CTL_DIR;
const dataDir = process.env.KALAMOS_SMOKE_DATA_DIR;
const expectedRunId = process.env.KALAMOS_SMOKE_RUN_ID;
const mode = process.env.KALAMOS_SMOKE_MODE;
const replyRunIdOverride = ${JSON.stringify(replyRunIdOverride)};
const omitReplyRunId = ${JSON.stringify(omitReplyRunId)};

if (mode !== "interactive" || !ctlDir || !expectedRunId) {
  process.stderr.write("missing smoke interactive env vars\\n");
  process.exit(2);
}

const cmdPath = join(ctlDir, "cmd.json");
const replyTmp = join(ctlDir, "reply.json.tmp");
const replyPath = join(ctlDir, "reply.json");
const logPath = join(dataDir, "received.jsonl");

function writeReply(obj) {
  writeFileSync(replyTmp, JSON.stringify(obj));
  renameSync(replyTmp, replyPath);
}

const timer = setInterval(() => {
  if (!existsSync(cmdPath)) return;
  let raw;
  try {
    raw = readFileSync(cmdPath, "utf8");
    rmSync(cmdPath, { force: true });
  } catch {
    return;
  }
  const cmd = JSON.parse(raw);
  if (cmd.runId !== expectedRunId) {
    writeReply({
      id: cmd.id,
      runId: expectedRunId,
      ok: false,
      error: \`runId mismatch: app expects '\${expectedRunId}', command carried '\${cmd.runId ?? "<missing>"}'\`,
    });
    return;
  }
  appendFileSync(logPath, JSON.stringify({ op: cmd.op, args: cmd.args, runId: cmd.runId }) + "\\n");
  const outRunId = omitReplyRunId ? undefined : (replyRunIdOverride ?? expectedRunId);
  let result = {};
  if (cmd.op === "doctor") {
    result = {
      mode,
      pid: process.pid,
      runId: outRunId,
      frontendReady: true,
      editorMounted: true,
      title: "Mock Kalamos",
      state: { jsErrors: [], tabs: [], status: { text: "", isError: false } },
    };
  } else if (cmd.op === "state") {
    result = {
      pid: process.pid,
      runId: outRunId,
      tabs: [],
      jsErrors: [],
      status: { text: "ok", isError: false },
    };
  }
  const reply = { id: cmd.id, ok: true, result };
  if (outRunId !== undefined) reply.runId = outRunId;
  writeReply(reply);
}, 25);

process.on("SIGTERM", () => {
  clearInterval(timer);
  process.exit(0);
});
`;
  writeFileSync(binPath, script, "utf8");
  chmodSync(binPath, 0o755);
  return binPath;
}

function runVerify(args, { verifyRoot, worktree, env = {} }) {
  const res = spawnSync(process.execPath, [VERIFY_SCRIPT, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      KALAMOS_VERIFY_ROOT: verifyRoot,
      KALAMOS_VERIFY_WORKTREE: worktree,
      ...env,
    },
    timeout: 20000,
  });
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    json = null;
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

function readReceivedCommands(dataDir) {
  const logPath = join(dataDir, "received.jsonl");
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function killSafe(pid) {
  if (typeof pid !== "number" || pid <= 0) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already dead
  }
}

test("per-run paths, per-worktree session resolution, and runId validation", () => {
  const root = makeTestRoot("verify-iso-unit-");
  try {
    const verifyRoot = join(root, "scratch");
    const wtA = makeFakeWorktree(root, "wt-a");
    const wtB = makeFakeWorktree(root, "wt-b");
    const cfgA = resolveVerifyEnv({
      KALAMOS_VERIFY_ROOT: verifyRoot,
      KALAMOS_VERIFY_WORKTREE: wtA,
    });
    const cfgB = resolveVerifyEnv({
      KALAMOS_VERIFY_ROOT: verifyRoot,
      KALAMOS_VERIFY_WORKTREE: wtB,
    });

    const runIdA = generateRunId();
    const runIdB = generateRunId();
    assert.notEqual(runIdA, runIdB);

    const pathsA = runPaths(verifyRoot, runIdA);
    assert.equal(pathsA.runDir, join(verifyRoot, `verify-${runIdA}`));
    assert.equal(pathsA.workDir, join(pathsA.runDir, "work"));
    assert.equal(pathsA.dataDir, join(pathsA.runDir, "appdata"));
    assert.equal(pathsA.ctlDir, join(pathsA.runDir, "ctl"));

    // Reject path traversal in runId
    assert.throws(() => runPaths(verifyRoot, "../escape"));
    assert.throws(() => runPaths(verifyRoot, "a/b"));

    // Create session for Worktree A only
    mkdirSync(pathsA.runDir, { recursive: true });
    mkdirSync(cfgA.evidenceRoot, { recursive: true });
    const sessionA = {
      runId: runIdA,
      pid: process.pid,
      worktree: wtA,
      runDir: pathsA.runDir,
      workDir: pathsA.workDir,
      dataDir: pathsA.dataDir,
      ctlDir: pathsA.ctlDir,
      evidenceDir: join(cfgA.evidenceRoot, runIdA),
    };
    writeFileSync(pathsA.sessionPath, JSON.stringify(sessionA));
    writeFileSync(
      cfgA.pointerPath,
      JSON.stringify({ runId: runIdA, worktree: wtA, runDir: pathsA.runDir }),
    );

    // Worktree A resolves its own session; Worktree B does NOT see Worktree A's session
    assert.equal(resolveSession(cfgA).session?.runId, runIdA);
    assert.equal(resolveSession(cfgB).session, null);

    // Explicit --run lookup resolves by runId
    assert.equal(resolveSession(cfgB, runIdA).session?.runId, runIdA);
    assert.equal(resolveSession(cfgB, "does-not-exist").session, null);

    // Reply runId validation
    assert.equal(
      validateReplyRunId({ id: "1", runId: runIdA, ok: true }, runIdA).ok,
      true,
    );
    const mismatch = validateReplyRunId(
      { id: "1", runId: runIdB, ok: true },
      runIdA,
    );
    assert.equal(mismatch.ok, false);
    assert.match(mismatch.error, /runId/i);
    const missing = validateReplyRunId({ id: "1", ok: true }, runIdA);
    assert.equal(missing.ok, false);
    assert.match(missing.error, /runId/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("global instance lock blocks concurrent launch with conflict details and reclaims stale locks", () => {
  const root = makeTestRoot("verify-iso-lock-");
  try {
    const lockPath = join(root, "verify-active.lock");
    const livePids = new Set([1001]);
    const isAliveFn = (pid) => livePids.has(pid);

    // Worktree A acquires lock
    const first = acquireInstanceLock(
      lockPath,
      {
        runId: "run-a",
        pid: 1001,
        launcherPid: 1000,
        worktree: "/tmp/kalamos-test/wt-a",
        bundleId: "io.kalamos.app.smoke",
        runDir: "/tmp/kalamos-test/verify-run-a",
      },
      { isAliveFn },
    );
    assert.equal(first.acquired, true);

    // Worktree B is rejected while 1001 is alive
    const second = acquireInstanceLock(
      lockPath,
      {
        runId: "run-b",
        pid: 2001,
        launcherPid: 2000,
        worktree: "/tmp/kalamos-test/wt-b",
        bundleId: "io.kalamos.app.smoke",
        runDir: "/tmp/kalamos-test/verify-run-b",
      },
      { isAliveFn },
    );
    assert.equal(second.acquired, false);
    assert.equal(second.conflict.worktree, "/tmp/kalamos-test/wt-a");
    assert.equal(second.conflict.pid, 1001);
    assert.equal(second.conflict.runId, "run-a");
    const msg = formatConflictMessage(second.conflict);
    assert.match(msg, /\/tmp\/kalamos-test\/wt-a/);
    assert.match(msg, /1001/);
    assert.match(msg, /run-a/);

    // Worktree B cannot release or overwrite Worktree A's lock
    releaseInstanceLock(lockPath, "run-b");
    assert.equal(existsSync(lockPath), true);
    updateInstanceLock(lockPath, "run-b", { pid: 9999 });
    assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).pid, 1001);

    // Once 1001 dies (stale lock), Worktree B can reclaim it
    livePids.delete(1001);
    livePids.add(2001);
    const reclaimed = acquireInstanceLock(
      lockPath,
      {
        runId: "run-b",
        pid: 2001,
        launcherPid: 2000,
        worktree: "/tmp/kalamos-test/wt-b",
        bundleId: "io.kalamos.app.smoke",
        runDir: "/tmp/kalamos-test/verify-run-b",
      },
      { isAliveFn },
    );
    assert.equal(reclaimed.acquired, true);
    assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).runId, "run-b");

    // Worktree B releases its own lock
    releaseInstanceLock(lockPath, "run-b");
    assert.equal(existsSync(lockPath), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI isolation: second worktree cannot send commands to, overwrite, or clean up first worktree's run", {
  skip: process.platform !== "darwin",
}, () => {
  const root = makeTestRoot("verify-iso-cli-");
  const pids = [];
  try {
    const verifyRoot = join(root, "scratch");
    const wtA = makeFakeWorktree(root, "wt-a");
    const wtB = makeFakeWorktree(root, "wt-b");
    const mockBin = makeMockSmokeBinary(root);

    // 1. Worktree A launches its instance
    const launchA = runVerify(["launch", "--binary", mockBin], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(launchA.status, 0, launchA.stdout + launchA.stderr);
    assert.equal(launchA.json.ok, true);
    pids.push(launchA.json.pid);
    const runA = launchA.json;
    assert.equal(runA.runDir, join(verifyRoot, `verify-${runA.runId}`));
    assert.equal(runA.workDir, join(runA.runDir, "work"));

    // Seed a file in Worktree A
    const writeA = runVerify(["write", "notes.md", "# From A\n"], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(writeA.status, 0, writeA.stdout);
    assert.equal(
      readFileSync(join(runA.workDir, "notes.md"), "utf8"),
      "# From A\n",
    );

    const cmdsBeforeB = readReceivedCommands(runA.dataDir).length;

    // 2. Worktree B tries commands without launching — must NOT reach Worktree A's app
    for (const badArgs of [
      ["state"],
      ["type", "INTRUDER_TEXT"],
      ["shortcut", "Escape"],
      ["write", "notes.md", "# OVERWRITTEN BY B"],
    ]) {
      const resB = runVerify(badArgs, { verifyRoot, worktree: wtB });
      assert.notEqual(
        resB.status,
        0,
        `expected ${badArgs.join(" ")} from wtB to fail`,
      );
      assert.equal(resB.json?.ok, false);
    }

    // Worktree A's file and app received ZERO interference from Worktree B
    assert.equal(
      readFileSync(join(runA.workDir, "notes.md"), "utf8"),
      "# From A\n",
    );
    assert.equal(readReceivedCommands(runA.dataDir).length, cmdsBeforeB);

    // 3. Worktree B tries to launch while Worktree A holds the shared bundle-id lock
    const launchB = runVerify(["launch", "--binary", mockBin], {
      verifyRoot,
      worktree: wtB,
    });
    assert.notEqual(
      launchB.status,
      0,
      "second launch must fail on active lock",
    );
    assert.equal(launchB.json?.ok, false);
    assert.match(
      launchB.json.error,
      new RegExp(wtA.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    assert.match(launchB.json.error, new RegExp(String(runA.pid)));
    assert.equal(launchB.json.conflict?.worktree, wtA);
    assert.equal(launchB.json.conflict?.pid, runA.pid);
    assert.equal(launchB.json.conflict?.runId, runA.runId);

    // 4. Worktree B runs cleanup — must NOT kill Worktree A or delete Worktree A's runDir
    const cleanupB = runVerify(["cleanup"], { verifyRoot, worktree: wtB });
    assert.equal(cleanupB.status, 0, cleanupB.stdout);
    assert.equal(existsSync(runA.runDir), true);
    const stateA = runVerify(["state"], { verifyRoot, worktree: wtA });
    assert.equal(stateA.status, 0, stateA.stdout);
    assert.equal(stateA.json.pid, runA.pid);

    // 5. Worktree A cleans up its own run cleanly
    const cleanupA = runVerify(["cleanup"], { verifyRoot, worktree: wtA });
    assert.equal(cleanupA.status, 0, cleanupA.stdout);
    assert.equal(cleanupA.json.stopped, true);
    assert.equal(existsSync(runA.runDir), false);
  } finally {
    for (const pid of pids) killSafe(pid);
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI isolation: two simultaneous runs in separate run directories never cross-deliver commands", {
  skip: process.platform !== "darwin",
}, () => {
  const root = makeTestRoot("verify-iso-two-runs-");
  const pids = [];
  try {
    const verifyRoot = join(root, "scratch");
    const wtA = makeFakeWorktree(root, "wt-a");
    const wtB = makeFakeWorktree(root, "wt-b");
    const mockBin = makeMockSmokeBinary(root);

    // Create two independent live runs in the same verifyRoot (simulating two isolated runs).
    // Spawn via a short-lived subshell so the mock process is adopted by init
    // and reaped immediately when `v cleanup` sends SIGTERM (no zombie while spawnSync blocks).
    const spawnDetachedMock = (env) => {
      const out = spawnSync(
        "/bin/sh",
        ["-c", `"$1" </dev/null >/dev/null 2>&1 & echo $!`, "--", mockBin],
        { encoding: "utf8", env },
      );
      const pid = Number(out.stdout.trim());
      assert.ok(
        Number.isInteger(pid) && pid > 0,
        `failed to spawn mock: ${out.stderr}`,
      );
      return pid;
    };
    const setupRun = (wt, label) => {
      const runId = `2026-12-18T12-00-00-000Z-${label}`;
      const p = runPaths(verifyRoot, runId);
      const evidenceDir = join(wt, ".verify-evidence", runId);
      for (const d of [p.workDir, p.dataDir, p.ctlDir, evidenceDir]) {
        mkdirSync(d, { recursive: true });
      }
      const pid = spawnDetachedMock({
        ...process.env,
        KALAMOS_SMOKE_MODE: "interactive",
        KALAMOS_SMOKE_RUN_ID: runId,
        KALAMOS_SMOKE_DATA_DIR: p.dataDir,
        KALAMOS_SMOKE_WORK_DIR: p.workDir,
        KALAMOS_SMOKE_CTL_DIR: p.ctlDir,
      });
      pids.push(pid);
      const session = {
        runId,
        pid,
        worktree: wt,
        binary: mockBin,
        runDir: p.runDir,
        workDir: p.workDir,
        dataDir: p.dataDir,
        ctlDir: p.ctlDir,
        evidenceDir,
        startedAt: Date.now(),
      };
      writeFileSync(p.sessionPath, JSON.stringify(session, null, 2));
      writeFileSync(
        join(wt, ".verify-evidence", "current-run.json"),
        JSON.stringify({ runId, worktree: wt, runDir: p.runDir }, null, 2),
      );
      return session;
    };

    const runA = setupRun(wtA, "alpha");
    const runB = setupRun(wtB, "beta");

    // Drive Worktree A: write, type, shortcut Escape
    assert.equal(
      runVerify(["write", "doc.md", "A-FILE"], { verifyRoot, worktree: wtA })
        .status,
      0,
    );
    assert.equal(
      runVerify(["type", "TYPED_BY_A"], { verifyRoot, worktree: wtA }).status,
      0,
    );
    assert.equal(
      runVerify(["shortcut", "Escape"], { verifyRoot, worktree: wtA }).status,
      0,
    );

    // Drive Worktree B: write, type
    assert.equal(
      runVerify(["write", "doc.md", "B-FILE"], { verifyRoot, worktree: wtB })
        .status,
      0,
    );
    assert.equal(
      runVerify(["type", "TYPED_BY_B"], { verifyRoot, worktree: wtB }).status,
      0,
    );

    // Verify files are completely separate
    assert.equal(readFileSync(join(runA.workDir, "doc.md"), "utf8"), "A-FILE");
    assert.equal(readFileSync(join(runB.workDir, "doc.md"), "utf8"), "B-FILE");

    // Verify command logs: A got ONLY A's commands with runA, B got ONLY B's commands with runB
    const cmdsA = readReceivedCommands(runA.dataDir);
    const cmdsB = readReceivedCommands(runB.dataDir);
    assert.deepEqual(
      cmdsA.map((c) => [c.op, c.runId, c.args?.text ?? c.args?.key]),
      [
        ["type", runA.runId, "TYPED_BY_A"],
        ["key", runA.runId, "Escape"],
      ],
    );
    assert.deepEqual(
      cmdsB.map((c) => [c.op, c.runId, c.args?.text ?? c.args?.key]),
      [["type", runB.runId, "TYPED_BY_B"]],
    );

    // Explicit --run flag and KALAMOS_VERIFY_RUN_ID target the exact run
    const viaFlag = runVerify(["state", "--run", runA.runId], {
      verifyRoot,
      worktree: wtB,
    });
    assert.equal(viaFlag.status, 0, viaFlag.stdout);
    assert.equal(viaFlag.json.pid, runA.pid);

    const viaEnv = runVerify(["state"], {
      verifyRoot,
      worktree: wtA,
      env: { KALAMOS_VERIFY_RUN_ID: runB.runId },
    });
    assert.equal(viaEnv.status, 0, viaEnv.stdout);
    assert.equal(viaEnv.json.pid, runB.pid);

    // Cleaning up Worktree B stops ONLY Run B, leaving Run A running and intact
    const cleanupB = runVerify(["cleanup"], { verifyRoot, worktree: wtB });
    assert.equal(cleanupB.status, 0, cleanupB.stdout);
    assert.equal(existsSync(runB.runDir), false);
    assert.equal(existsSync(runA.runDir), true);

    const stillAliveA = runVerify(["state"], { verifyRoot, worktree: wtA });
    assert.equal(stillAliveA.status, 0, stillAliveA.stdout);
    assert.equal(stillAliveA.json.pid, runA.pid);

    assert.equal(
      runVerify(["cleanup"], { verifyRoot, worktree: wtA }).status,
      0,
    );
  } finally {
    for (const pid of pids) killSafe(pid);
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI rejects replies with mismatched or missing runId", {
  skip: process.platform !== "darwin",
}, () => {
  const root = makeTestRoot("verify-iso-runid-");
  const pids = [];
  try {
    const verifyRoot = join(root, "scratch");
    const wt = makeFakeWorktree(root, "wt-a");

    // Case 1: binary replies with wrong runId
    const badRunIdBin = makeMockSmokeBinary(root, {
      replyRunIdOverride: "other-worktree-run-id",
    });
    const res1 = runVerify(["launch", "--binary", badRunIdBin], {
      verifyRoot,
      worktree: wt,
    });
    assert.notEqual(
      res1.status,
      0,
      "launch must reject reply with wrong runId",
    );
    assert.equal(res1.json?.ok, false);
    assert.match(res1.json.error, /runId/i);

    // Clean up any leftover process from failed launch
    runVerify(["cleanup"], { verifyRoot, worktree: wt });

    // Case 2: binary omits runId in reply
    const missingRunIdBin = makeMockSmokeBinary(root, {
      omitReplyRunId: true,
    });
    const res2 = runVerify(["launch", "--binary", missingRunIdBin], {
      verifyRoot,
      worktree: wt,
    });
    assert.notEqual(res2.status, 0, "launch must reject reply without runId");
    assert.equal(res2.json?.ok, false);
    assert.match(res2.json.error, /runId/i);
    runVerify(["cleanup"], { verifyRoot, worktree: wt });
  } finally {
    for (const pid of pids) killSafe(pid);
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI crash recovery (--keep-data) keeps data with a fresh runId and releases lock on crash", {
  skip: process.platform !== "darwin",
}, () => {
  const root = makeTestRoot("verify-iso-crash-");
  const pids = [];
  try {
    const verifyRoot = join(root, "scratch");
    const wtA = makeFakeWorktree(root, "wt-a");
    const mockBin = makeMockSmokeBinary(root);

    const first = runVerify(["launch", "--binary", mockBin], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(first.status, 0, first.stdout);
    pids.push(first.json.pid);

    assert.equal(
      runVerify(["write", "notes.md", "# Disk before crash\n"], {
        verifyRoot,
        worktree: wtA,
      }).status,
      0,
    );
    assert.equal(
      runVerify(
        [
          "write-recovery",
          "doc-1",
          "notes.md",
          "# Draft\n",
          "--baseline-from-disk",
        ],
        { verifyRoot, worktree: wtA },
      ).status,
      0,
    );

    // Crash releases the global instance lock while keeping runDir/work/appdata
    const crashed = runVerify(["crash"], { verifyRoot, worktree: wtA });
    assert.equal(crashed.status, 0, crashed.stdout);
    assert.equal(crashed.json.crashed, true);
    assert.equal(existsSync(join(verifyRoot, "verify-active.lock")), false);

    // external-write still targets the crashed run's workDir
    const ext = runVerify(["external-write", "notes.md", "# External\n"], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(ext.status, 0, ext.stdout);

    // Relaunch with --keep-data gets a fresh runId while preserving workDir and recovery entry
    const second = runVerify(["launch", "--keep-data", "--binary", mockBin], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(second.status, 0, second.stdout);
    pids.push(second.json.pid);
    assert.notEqual(second.json.runId, first.json.runId);
    assert.equal(second.json.workDir, first.json.workDir);
    assert.equal(
      readFileSync(join(second.json.workDir, "notes.md"), "utf8"),
      "# External\n",
    );
    assert.equal(
      existsSync(join(second.json.dataDir, "recovery", "doc-1.json")),
      true,
    );

    // Explicit --run lookup still finds the restarted runId
    const byRun = runVerify(["state", "--run", second.json.runId], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(byRun.status, 0, byRun.stdout);
    assert.equal(byRun.json.pid, second.json.pid);

    assert.equal(
      runVerify(["cleanup"], { verifyRoot, worktree: wtA }).status,
      0,
    );
  } finally {
    for (const pid of pids) killSafe(pid);
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI reclaims stale global instance lock after an unexpected process death without touching the other worktree's runDir", {
  skip: process.platform !== "darwin",
}, () => {
  const root = makeTestRoot("verify-iso-stale-");
  const pids = [];
  try {
    const verifyRoot = join(root, "scratch");
    const wtA = makeFakeWorktree(root, "wt-a");
    const wtB = makeFakeWorktree(root, "wt-b");
    const mockBin = makeMockSmokeBinary(root);

    const launchA = runVerify(["launch", "--binary", mockBin], {
      verifyRoot,
      worktree: wtA,
    });
    assert.equal(launchA.status, 0, launchA.stdout);
    pids.push(launchA.json.pid);

    // Kill A's app externally without cleanup (leaving a stale lock file)
    killSafe(launchA.json.pid);
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      try {
        process.kill(launchA.json.pid, 0);
      } catch {
        break;
      }
    }

    // Worktree B should reclaim the stale lock and leave Worktree A's runDir untouched
    const launchB = runVerify(["launch", "--binary", mockBin], {
      verifyRoot,
      worktree: wtB,
    });
    assert.equal(launchB.status, 0, launchB.stdout + launchB.stderr);
    pids.push(launchB.json.pid);
    assert.notEqual(launchB.json.runDir, launchA.json.runDir);
    assert.equal(existsSync(launchA.json.runDir), true);

    assert.equal(
      runVerify(["cleanup"], { verifyRoot, worktree: wtB }).status,
      0,
    );
  } finally {
    for (const pid of pids) killSafe(pid);
    rmSync(root, { recursive: true, force: true });
  }
});
