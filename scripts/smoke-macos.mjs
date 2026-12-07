#!/usr/bin/env node
/**
 * Real-app smoke test runner for macOS (#175).
 *
 * Launches the compiled debug binary directly from Cargo's target directory
 * (never touches `/Applications`, never touches user settings or a running
 * Kalamos instance) with an isolated `KALAMOS_SMOKE_DATA_DIR` under
 * `/tmp/kalamos-test/` (or `$RUNNER_TEMP/kalamos-test/` in CI).
 *
 * Usage:
 *   node scripts/smoke-macos.mjs [--binary <path>] [--keep-artifacts]
 */

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkBinaryForSmokeMarkers } from "./check-no-smoke-in-binary.mjs";
import {
  cleanupSmokeWorkspace,
  copyFailureArtifacts,
  dumpFailureLogsToConsole,
  inspectPdfFile,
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

const PHASE_TIMEOUT_MS = 120_000;

function parseArgs(argv) {
  let binary = process.env.KALAMOS_SMOKE_BINARY || null;
  let keepArtifacts = process.env.KALAMOS_SMOKE_KEEP_ARTIFACTS === "1";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--binary") {
      binary = argv[++i];
    } else if (arg === "--keep-artifacts") {
      keepArtifacts = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { binary, keepArtifacts };
}

function resolveBinaryPath(explicitPath) {
  if (explicitPath) return resolve(explicitPath);
  if (process.env.CARGO_TARGET_DIR) {
    return resolve(process.env.CARGO_TARGET_DIR, "debug", "kalamos");
  }
  return resolve("src-tauri", "target", "debug", "kalamos");
}

function captureMacScreenshot(outPath) {
  try {
    spawnSync("screencapture", ["-x", outPath], {
      stdio: "ignore",
      timeout: 10_000,
    });
  } catch {
    // Best-effort capture (headless macOS runners may lack screen recording permission).
  }
}

function tailLog(logPath, maxChars = 2000) {
  if (!existsSync(logPath)) return "(no log output)";
  const raw = readFileSync(logPath, "utf8").trim();
  if (!raw) return "(empty log)";
  return raw.length > maxChars ? raw.slice(-maxChars) : raw;
}

async function runPhase(phaseNum, workspace, binaryPath) {
  const reportPath = join(
    workspace.artifactsDir,
    `phase${phaseNum}-report.json`,
  );
  const logPath = join(workspace.artifactsDir, `phase${phaseNum}.log`);
  const logStream = createWriteStream(logPath, { flags: "w" });

  const env = {
    ...process.env,
    KALAMOS_SMOKE_MODE: "macos",
    KALAMOS_SMOKE_PHASE: String(phaseNum),
    KALAMOS_SMOKE_DATA_DIR: workspace.appDataDir,
    KALAMOS_SMOKE_WORK_DIR: workspace.rootDir,
    KALAMOS_SMOKE_PRIMARY_FILE: workspace.primaryFile,
    KALAMOS_SMOKE_SECONDARY_FILE: workspace.secondaryFile,
    KALAMOS_SMOKE_PDF_OUT: workspace.pdfOut,
    KALAMOS_SMOKE_REPORT_PATH: reportPath,
    KALAMOS_SMOKE_APP_LOG: join(
      workspace.artifactsDir,
      `app-phase${phaseNum}.log`,
    ),
    KALAMOS_SMOKE_EDIT_MARKER: SMOKE_EDIT_MARKER,
    KALAMOS_SMOKE_PRIMARY_EXPECTED: SMOKE_PRIMARY_EXPECTED_TEXT,
    KALAMOS_SMOKE_SECONDARY_EXPECTED: SMOKE_SECONDARY_EXPECTED_TEXT,
    KALAMOS_SMOKE_PASTE_HTML: SMOKE_PASTE_HTML,
    KALAMOS_SMOKE_PASTE_PLAIN: SMOKE_PASTE_PLAIN,
  };

  const startedAt = Date.now();
  console.log(`[smoke:macos] Starting phase ${phaseNum} (${binaryPath})...`);

  const exitResult = await new Promise((resolveExit, rejectExit) => {
    const child = spawn(binaryPath, [], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let timedOut = false;

    child.stdout?.pipe(logStream);
    child.stderr?.pipe(logStream);

    const timer = setTimeout(() => {
      timedOut = true;
      captureMacScreenshot(
        join(workspace.artifactsDir, `failure-phase${phaseNum}-timeout.png`),
      );
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!child.killed) child.kill("SIGKILL");
      }, 5000).unref();
    }, PHASE_TIMEOUT_MS);

    child.on("error", (err) => {
      clearTimeout(timer);
      logStream.end();
      rejectExit(err);
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      logStream.end(() => {
        resolveExit({
          code,
          signal,
          timedOut,
          elapsedMs: Date.now() - startedAt,
        });
      });
    });
  });

  let report = null;
  if (existsSync(reportPath)) {
    try {
      report = JSON.parse(readFileSync(reportPath, "utf8"));
    } catch (err) {
      throw new Error(
        `Phase ${phaseNum} wrote malformed JSON report at ${reportPath}: ${String(err)}`,
      );
    }
  }

  if (exitResult.timedOut) {
    throw new Error(
      `Phase ${phaseNum} timed out after ${PHASE_TIMEOUT_MS}ms.\nLog tail:\n${tailLog(logPath)}`,
    );
  }
  if (!report) {
    captureMacScreenshot(
      join(workspace.artifactsDir, `failure-phase${phaseNum}-no-report.png`),
    );
    throw new Error(
      `Phase ${phaseNum} exited (code=${exitResult.code}, signal=${exitResult.signal}) without writing ${reportPath}.\nLog tail:\n${tailLog(logPath)}`,
    );
  }
  if (!report.ok) {
    captureMacScreenshot(
      join(workspace.artifactsDir, `failure-phase${phaseNum}.png`),
    );
    throw new Error(
      `Phase ${phaseNum} failed: ${report.error ?? "unknown error"}\nReport: ${JSON.stringify(report, null, 2)}\nLog tail:\n${tailLog(logPath)}`,
    );
  }
  if (exitResult.code !== 0) {
    throw new Error(
      `Phase ${phaseNum} exited with non-zero code ${exitResult.code} (signal=${exitResult.signal}).\nLog tail:\n${tailLog(logPath)}`,
    );
  }

  console.log(
    `[smoke:macos] Phase ${phaseNum} completed cleanly in ${(exitResult.elapsedMs / 1000).toFixed(2)}s.`,
  );
  return report;
}

async function main() {
  if (process.platform !== "darwin") {
    throw new Error("scripts/smoke-macos.mjs only runs on macOS");
  }

  const { binary, keepArtifacts } = parseArgs(process.argv.slice(2));
  const binaryPath = resolveBinaryPath(binary);

  // Confirm we are running a smoke-test enabled build (not a release binary).
  checkBinaryForSmokeMarkers(binaryPath, { expectPresent: true });

  const baseDir = resolveSmokeBaseDir();
  const workspace = prepareSmokeWorkspace(baseDir, "macos-smoke");
  console.log(`[smoke:macos] Isolated workspace: ${workspace.rootDir}`);

  const totalStart = Date.now();
  try {
    // Phase 1: launch, open .md, edit + save, export PDF, open 2nd tab, move/resize, close.
    const phase1 = await runPhase(1, workspace, binaryPath);

    verifySavedMarkdown(workspace.primaryFile, SMOKE_EDIT_MARKER);
    verifySmartPasteMarkdown(workspace.primaryFile);
    console.log(
      "[smoke:macos] Verified edited and smart-pasted Markdown content on disk.",
    );

    const pdfInfo = inspectPdfFile(workspace.pdfOut);
    console.log(
      `[smoke:macos] Verified exported PDF: ${pdfInfo.sizeBytes} bytes, ${pdfInfo.pageCount} page(s), embedded built-in fonts: ${pdfInfo.embeddedBuiltinFonts.join(", ")}`,
    );

    const savedWindowState = verifyPersistedWindowState(workspace.appDataDir);
    verifyPersistedTabs(
      workspace.appDataDir,
      workspace.primaryFile,
      workspace.secondaryFile,
    );
    console.log(
      `[smoke:macos] Verified persisted .window-state.json (${savedWindowState.width}x${savedWindowState.height} at ${savedWindowState.x},${savedWindowState.y}) and settings.json tabs.`,
    );

    // Phase 2: relaunch with same isolated app data dir and verify restoration.
    const phase2 = await runPhase(2, workspace, binaryPath);

    const diffs = verifyWindowRectRestored(
      phase1.settledRect,
      phase2.restoredRect,
    );
    console.log(
      `[smoke:macos] Verified restored window position & size (diffs: dx=${diffs.dx}, dy=${diffs.dy}, dw=${diffs.dw}, dh=${diffs.dh}) and restored tabs.`,
    );

    if ((phase1.errors?.length ?? 0) > 0 || (phase2.errors?.length ?? 0) > 0) {
      throw new Error(
        `Captured JS errors: phase1=${JSON.stringify(phase1.errors)}, phase2=${JSON.stringify(phase2.errors)}`,
      );
    }

    const totalSec = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.log(
      `[smoke:macos] PASS — all 6 smoke checks passed in ${totalSec}s.`,
    );

    if (!keepArtifacts) {
      cleanupSmokeWorkspace(workspace.rootDir);
    } else {
      console.log(
        `[smoke:macos] Kept workspace artifacts at: ${workspace.rootDir}`,
      );
    }
  } catch (err) {
    const copiedTo = copyFailureArtifacts(
      workspace,
      process.env.KALAMOS_SMOKE_ARTIFACT_DIR,
    );
    console.error(
      `[smoke:macos] FAILED. Artifacts retained at: ${workspace.artifactsDir}${copiedTo ? ` (copied to ${copiedTo})` : ""}`,
    );
    dumpFailureLogsToConsole(workspace.artifactsDir, "[smoke:macos]", 100);
    throw err;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
