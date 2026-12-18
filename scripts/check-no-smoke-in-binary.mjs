#!/usr/bin/env node
/**
 * Verifies that a compiled Kalamos binary does NOT contain any smoke-test
 * harness markers or IPC command names (unless `--expect-present` is passed to
 * validate a smoke-test build itself).
 *
 * Usage:
 *   node scripts/check-no-smoke-in-binary.mjs <binary-path>
 *   node scripts/check-no-smoke-in-binary.mjs --expect-present <smoke-binary-path>
 */

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const SMOKE_BINARY_MARKERS = [
  "KALAMOS_SMOKE_TEST_HARNESS_ENABLED",
  "KALAMOS_SMOKE_DATA_DIR",
  "KALAMOS_SMOKE_RUN_ID",
  "smoke_write_report",
  "smoke_get_window_rect",
  "smoke_emit_menu_action",
  "smoke_ctl_poll",
  "smoke_ctl_sleep",
  "smoke_ctl_reply",
  "KALAMOS_SMOKE_ACTIVITY_ASSERTION",
  "smoke_capture_webview",
  "takeSnapshotWithConfiguration:completionHandler:",
];

export function scanBufferForSmokeMarkers(
  buffer,
  markers = SMOKE_BINARY_MARKERS,
) {
  const found = [];
  for (const marker of markers) {
    if (buffer.includes(Buffer.from(marker, "utf8"))) {
      found.push(marker);
    }
  }
  return found;
}

export function checkBinaryForSmokeMarkers(
  binaryPath,
  { expectPresent = false, markers = SMOKE_BINARY_MARKERS } = {},
) {
  const resolvedPath = resolve(binaryPath);
  const stats = statSync(resolvedPath);
  if (!stats.isFile() || stats.size === 0) {
    throw new Error(`Binary file is missing or empty: ${resolvedPath}`);
  }
  const buffer = readFileSync(resolvedPath);
  const found = scanBufferForSmokeMarkers(buffer, markers);
  if (expectPresent) {
    if (found.length === 0) {
      throw new Error(
        `Expected smoke-test markers in ${resolvedPath}, but none were found`,
      );
    }
  } else if (found.length > 0) {
    throw new Error(
      `Release/default binary ${resolvedPath} unexpectedly contains smoke-test marker(s): ${found.join(", ")}`,
    );
  }
  return {
    binaryPath: resolvedPath,
    sizeBytes: stats.size,
    found,
    expectPresent,
  };
}

function main(argv) {
  let expectPresent = false;
  let binaryPath = null;
  for (const arg of argv) {
    if (arg === "--expect-present") {
      expectPresent = true;
    } else if (!arg.startsWith("-")) {
      binaryPath = arg;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!binaryPath) {
    throw new Error(
      "Usage: node scripts/check-no-smoke-in-binary.mjs [--expect-present] <binary-path>",
    );
  }
  const result = checkBinaryForSmokeMarkers(binaryPath, { expectPresent });
  if (expectPresent) {
    console.log(
      `OK: smoke binary contains expected markers (${result.found.join(", ")}) in ${result.binaryPath}`,
    );
  } else {
    console.log(
      `OK: binary contains zero smoke-test markers (${result.sizeBytes} bytes): ${result.binaryPath}`,
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
