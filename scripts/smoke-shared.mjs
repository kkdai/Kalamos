import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { pathFor } from "./platform-path.mjs";

export const SMOKE_EDIT_MARKER = "SMOKE_EDIT_MARKER_175";
export const SMOKE_PRIMARY_EXPECTED_TEXT = "Kalamos 煙霧測試文件";
export const SMOKE_SECONDARY_EXPECTED_TEXT = "第二個分頁";

export const SMOKE_PASTE_HTML = [
  "<table>",
  '<thead><tr><th colspan="2">合併欄</th><th>數值</th></tr></thead>',
  "<tbody><tr><td>第一行<br>第二行</td><td>項目甲</td><td>100</td></tr></tbody>",
  "</table>",
  "<p>・煙霧清單一</p>",
  "<p>・煙霧清單二</p>",
].join("");

export const SMOKE_PASTE_PLAIN =
  "合併欄 數值\n第一行 第二行 項目甲 100\n・煙霧清單一\n・煙霧清單二";

export const SMOKE_PASTE_EXPECTED_SNIPPETS = [
  "| 合併欄 |  | 數值 |",
  "| --- | --- | --- |",
  "| 第一行<br>第二行 | 項目甲 | 100 |",
  "- 煙霧清單一\n- 煙霧清單二",
];

export const PRIMARY_MARKDOWN = [
  "# Kalamos 煙霧測試文件",
  "",
  "這是一段包含 **粗體中文** 與 **Bold English** 的內文段落，用來驗證真實 App 的開啟、編輯、存檔與 PDF 內嵌字型。",
  "",
  "## 程式碼區段",
  "",
  "```js",
  'const greeting = "Hello Kalamos";',
  "```",
  "",
].join("\n");

export const SECONDARY_MARKDOWN = [
  "# 第二個分頁",
  "",
  "用來確認關閉後重開會還原多分頁與作用中分頁。",
  "",
].join("\n");

/**
 * Built-in font families bundled by Kalamos (`@fontsource/*`) and embedded into
 * exported PDFs (#157). Matched against PDF `/BaseFont` and `/FontName` tokens
 * after stripping subset prefixes (`ABCDEF+`) and non-alphanumeric separators.
 */
export const BUILTIN_PDF_FONT_PATTERNS = [
  /sourceserif/i,
  /notoseriftc/i,
  /notosanstc/i,
  /jetbrainsmono/i,
  /^inter(?:[-_]|$)/i,
];

/**
 * Resolve the isolated smoke test base directory.
 * Always keeps local runs under `/tmp/kalamos-test` (or `$RUNNER_TEMP/kalamos-test`
 * in CI) and never touches real user home/config directories.
 */
export function resolveSmokeBaseDir(
  env = process.env,
  platform = process.platform,
) {
  // Use the target platform's path rules so the result does not depend on
  // the OS running the unit tests.
  const p = pathFor(platform);
  if (env.KALAMOS_SMOKE_DIR?.trim()) {
    return p.resolve(env.KALAMOS_SMOKE_DIR.trim());
  }
  if (env.RUNNER_TEMP?.trim()) {
    return p.join(p.resolve(env.RUNNER_TEMP.trim()), "kalamos-test");
  }
  if (platform === "darwin" || platform === "linux") {
    return "/tmp/kalamos-test";
  }
  return p.join(tmpdir(), "kalamos-test");
}

/**
 * Prepare an isolated workspace containing app data, test Markdown fixtures,
 * output directory, and artifact directory.
 */
export function prepareSmokeWorkspace(baseDir, label = "smoke") {
  const runId = `${label}-${Date.now()}-${process.pid}`;
  const rootDir = join(resolve(baseDir), runId);
  const appDataDir = join(rootDir, "app-data");
  const docsDir = join(rootDir, "docs");
  const outDir = join(rootDir, "out");
  const artifactsDir = join(rootDir, "artifacts");

  mkdirSync(appDataDir, { recursive: true });
  mkdirSync(docsDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(artifactsDir, { recursive: true });

  // Seed minimal isolated settings:
  // - autoCheckUpdates: false -> no outbound network requests or update modals
  // - welcomeShown: true -> start with a clean empty tab
  // - autoSave: false -> Step 3 explicitly verifies manual Cmd/Ctrl+S / file.save IPC
  writeFileSync(
    join(appDataDir, "settings.json"),
    JSON.stringify(
      {
        autoCheckUpdates: false,
        welcomeShown: true,
        autoSave: false,
      },
      null,
      2,
    ),
    "utf8",
  );

  const primaryFile = join(docsDir, "smoke-primary.md");
  const secondaryFile = join(docsDir, "smoke-secondary.md");
  const pdfOut = join(outDir, "smoke-export.pdf");

  writeFileSync(primaryFile, PRIMARY_MARKDOWN, "utf8");
  writeFileSync(secondaryFile, SECONDARY_MARKDOWN, "utf8");

  return {
    rootDir,
    appDataDir,
    docsDir,
    outDir,
    artifactsDir,
    primaryFile,
    secondaryFile,
    pdfOut,
  };
}

export function cleanupSmokeWorkspace(rootDir) {
  if (!rootDir) return;
  rmSync(rootDir, { recursive: true, force: true });
}

/**
 * Strip PDF subset prefix (`ABCDEF+`), decode PDF `#XX` name escapes (e.g.
 * `#20` for space), and normalize a PDF font name token.
 */
export function normalizePdfFontName(raw) {
  const decoded = String(raw).replace(/#([0-9a-fA-F]{2})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  return decoded.replace(/^[A-Z]{6}\+/, "").trim();
}

export function isBuiltinKalamosFont(rawFontName) {
  const name = normalizePdfFontName(rawFontName);
  const compact = name.replace(/[^a-z0-9]/gi, "");
  return (
    BUILTIN_PDF_FONT_PATTERNS.some((re) => re.test(name)) ||
    BUILTIN_PDF_FONT_PATTERNS.some((re) => re.test(compact))
  );
}

/**
 * Extract readable PDF dictionary text, including any FlateDecode-compressed
 * `/ObjStm` object streams (PDF 1.5+).
 */
function extractPdfObjectText(buffer) {
  const latin1 = buffer.toString("latin1");
  const parts = [latin1];

  // Also inflate `/ObjStm` streams so PDF 1.5+ compressed object dictionaries
  // are inspected accurately.
  const objStmRe = /\/Type\s*\/ObjStm\b[\s\S]*?stream\r?\n/g;
  for (const match of latin1.matchAll(objStmRe)) {
    const streamStart = match.index + match[0].length;
    const endIdx = latin1.indexOf("endstream", streamStart);
    if (endIdx <= streamStart) continue;
    let streamEnd = endIdx;
    while (
      streamEnd > streamStart &&
      (buffer[streamEnd - 1] === 0x0a || buffer[streamEnd - 1] === 0x0d)
    ) {
      streamEnd -= 1;
    }
    try {
      const inflated = inflateSync(buffer.subarray(streamStart, streamEnd));
      parts.push(inflated.toString("latin1"));
    } catch {
      // Ignore non-zlib or malformed stream segments.
    }
  }

  return parts.join("\n");
}

/**
 * Parse and validate an exported PDF buffer:
 * - Valid `%PDF-` header and `%%EOF` trailer
 * - At least 1 page
 * - At least one embedded font descriptor (`/FontFile`, `/FontFile2`, or `/FontFile3`)
 * - At least one Kalamos built-in font (`Source Serif 4`, `Noto Serif TC`,
 *   `Inter`, `Noto Sans TC`, or `JetBrains Mono`) present and embedded
 */
export function inspectPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    throw new Error(
      `PDF is empty or too small (${buffer ? buffer.length : 0} bytes)`,
    );
  }
  const head = buffer.subarray(0, 5).toString("ascii");
  if (head !== "%PDF-") {
    throw new Error(
      `Invalid PDF header: expected "%PDF-", got ${JSON.stringify(head)}`,
    );
  }
  const tail = buffer
    .subarray(Math.max(0, buffer.length - 1024))
    .toString("latin1");
  if (!tail.includes("%%EOF")) {
    throw new Error("Invalid PDF trailer: missing %%EOF");
  }

  const text = extractPdfObjectText(buffer);

  // Page count from `/Type /Pages ... /Count N` or individual `/Type /Page` dictionaries.
  const pageCountMatches = Array.from(
    text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,400}?\/Count\s+(\d+)/g),
    (m) => Number.parseInt(m[1], 10),
  ).filter((n) => Number.isFinite(n) && n > 0);
  const leafPages = (text.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
  const pageCount =
    pageCountMatches.length > 0 ? Math.max(...pageCountMatches) : leafPages;
  if (pageCount < 1) {
    throw new Error("Parsed PDF has 0 pages");
  }

  // Collect all `/BaseFont /...` and `/FontName /...` names.
  const allFontNames = new Set();
  for (const m of text.matchAll(
    /\/(?:BaseFont|FontName)\s*\/([^\s/<>[\]()]+)/g,
  )) {
    allFontNames.add(m[1]);
  }

  // Collect font descriptors that actually embed font data (`/FontFile`, `/FontFile2`, `/FontFile3`).
  const embeddedFontNames = new Set();
  const descriptorRe =
    /<<[\s\S]{0,2000}?\/Type\s*\/FontDescriptor\b[\s\S]{0,2000}?>>/g;
  for (const m of text.matchAll(descriptorRe)) {
    const dict = m[0];
    if (!/\/FontFile[23]?\s+\d+\s+\d+\s+R\b/.test(dict)) {
      continue;
    }
    const nameMatch = /\/FontName\s*\/([^\s/<>[\]()]+)/.exec(dict);
    if (nameMatch) {
      embeddedFontNames.add(nameMatch[1]);
    }
  }

  // Fallback check: some PDF generators place `/FontDescriptor` and `/FontFile2`
  // in separate formatting or nested dicts; verify `/FontFile[23]?` exists globally too.
  const hasAnyEmbeddedFontStream = /\/FontFile[23]?\s+\d+\s+\d+\s+R\b/.test(
    text,
  );
  const builtinFonts = Array.from(allFontNames).filter(isBuiltinKalamosFont);
  const embeddedBuiltinFonts =
    embeddedFontNames.size > 0
      ? Array.from(embeddedFontNames).filter(isBuiltinKalamosFont)
      : hasAnyEmbeddedFontStream
        ? builtinFonts
        : [];

  if (!hasAnyEmbeddedFontStream) {
    throw new Error(
      `PDF has no embedded font streams (/FontFile, /FontFile2, or /FontFile3). Fonts found: ${Array.from(allFontNames).join(", ") || "(none)"}`,
    );
  }
  if (embeddedBuiltinFonts.length === 0) {
    throw new Error(
      `PDF does not embed any Kalamos built-in font (Source Serif 4 / Noto Serif TC / Inter / Noto Sans TC / JetBrains Mono). Embedded fonts: ${Array.from(embeddedFontNames).join(", ") || "(none)"}; all fonts: ${Array.from(allFontNames).join(", ") || "(none)"}`,
    );
  }

  return {
    sizeBytes: buffer.length,
    pageCount,
    allFonts: Array.from(allFontNames),
    embeddedFonts: Array.from(embeddedFontNames),
    embeddedBuiltinFonts,
  };
}

export function inspectPdfFile(pdfPath) {
  const stats = statSync(pdfPath);
  if (!stats.isFile() || stats.size === 0) {
    throw new Error(`Exported PDF file is missing or empty: ${pdfPath}`);
  }
  return inspectPdfBuffer(readFileSync(pdfPath));
}

export function verifySavedMarkdown(filePath, editMarker = SMOKE_EDIT_MARKER) {
  const content = readFileSync(filePath, "utf8");
  if (!content.includes(SMOKE_PRIMARY_EXPECTED_TEXT)) {
    throw new Error(
      `Saved Markdown missing original heading (${SMOKE_PRIMARY_EXPECTED_TEXT}): ${filePath}`,
    );
  }
  if (!content.includes(editMarker)) {
    throw new Error(
      `Saved Markdown missing edited marker (${editMarker}): ${filePath}`,
    );
  }
  return content;
}

export function verifySmartPasteMarkdownText(
  content,
  sourceLabel = "markdown",
) {
  const normalized = String(content ?? "").replace(/\r\n/g, "\n");
  for (const snippet of SMOKE_PASTE_EXPECTED_SNIPPETS) {
    if (!normalized.includes(snippet)) {
      throw new Error(
        `Smart-pasted Markdown missing expected snippet ${JSON.stringify(snippet)} in ${sourceLabel}:\n${normalized}`,
      );
    }
  }
  if (/<(?:table|thead|tbody|tr|th|td|p|div|span)\b/i.test(normalized)) {
    throw new Error(
      `Smart-pasted Markdown unexpectedly contains raw HTML tags in ${sourceLabel}:\n${normalized}`,
    );
  }
  return normalized;
}

export function verifySmartPasteMarkdown(filePath) {
  const content = readFileSync(filePath, "utf8");
  return verifySmartPasteMarkdownText(content, filePath);
}

export function verifyPersistedWindowState(appDataDir) {
  const statePath = join(appDataDir, ".window-state.json");
  const raw = readFileSync(statePath, "utf8");
  const parsed = JSON.parse(raw);
  const main = parsed?.main;
  if (!main || !(main.width > 0) || !(main.height > 0)) {
    throw new Error(
      `Invalid .window-state.json main entry in ${statePath}: ${raw}`,
    );
  }
  return main;
}

function normalizePathForCompare(p) {
  return String(p).replace(/\\/g, "/").toLowerCase();
}

export function verifyPersistedTabs(appDataDir, primaryFile, secondaryFile) {
  const settingsPath = join(appDataDir, "settings.json");
  const raw = readFileSync(settingsPath, "utf8");
  const settings = JSON.parse(raw);
  const openTabs = Array.isArray(settings.openTabs) ? settings.openTabs : [];
  const names = openTabs.map((t) => basename(String(t.path ?? "")));
  if (
    openTabs.length !== 2 ||
    names[0] !== basename(primaryFile) ||
    names[1] !== basename(secondaryFile)
  ) {
    throw new Error(
      `Persisted openTabs mismatch in ${settingsPath}: expected [${basename(primaryFile)}, ${basename(secondaryFile)}], got ${JSON.stringify(openTabs)}`,
    );
  }
  const activeTab = settings.activeTab ?? "";
  if (
    basename(String(activeTab)) !== basename(secondaryFile) &&
    normalizePathForCompare(activeTab) !==
      normalizePathForCompare(secondaryFile)
  ) {
    throw new Error(
      `Persisted activeTab mismatch in ${settingsPath}: expected ${secondaryFile}, got ${JSON.stringify(activeTab)}`,
    );
  }
  return settings;
}

/**
 * Compute an on-screen target window rectangle distinct from `initial`,
 * clamped safely inside the monitor's work area.
 */
export function computeTargetWindowRect(initial) {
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
    height = Math.max(Math.round(480 * scale), height - Math.round(60 * scale));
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

/**
 * Verify that Launch 2 restored the window rectangle saved at the end of Launch 1.
 * Allows a small OS window-chrome / DPI tolerance (default 24 logical px).
 */
export function verifyWindowRectRestored(
  settled,
  restored,
  toleranceLogicalPx = 24,
) {
  const scale =
    Number.isFinite(restored.scaleFactor) && restored.scaleFactor > 0
      ? restored.scaleFactor
      : 1;
  const tol = Math.round(toleranceLogicalPx * scale);
  const diffs = {
    dx: Math.abs(restored.x - settled.x),
    dy: Math.abs(restored.y - settled.y),
    dw: Math.abs(restored.width - settled.width),
    dh: Math.abs(restored.height - settled.height),
  };
  if (diffs.dx > tol || diffs.dy > tol || diffs.dw > tol || diffs.dh > tol) {
    throw new Error(
      `Restored window rect does not match saved rect (tolerance ${tol}px): saved=${JSON.stringify({ x: settled.x, y: settled.y, width: settled.width, height: settled.height })}, restored=${JSON.stringify({ x: restored.x, y: restored.y, width: restored.width, height: restored.height })}, diffs=${JSON.stringify(diffs)}`,
    );
  }
  return diffs;
}

/**
 * Parse a 4-part dotted version string (e.g. `157.0.4341.60`).
 */
export function parseFourPartVersion(raw) {
  const match = /^\s*(\d+)\.(\d+)\.(\d+)\.(\d+)\s*$/.exec(String(raw ?? ""));
  if (!match) return null;
  return {
    full: `${match[1]}.${match[2]}.${match[3]}.${match[4]}`,
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    build: Number.parseInt(match[3], 10),
    patch: Number.parseInt(match[4], 10),
  };
}

/**
 * Extract the 4-part version from `msedgedriver --version` output, e.g.:
 * `Microsoft Edge WebDriver 157.0.4341.60 (fbcb2989...)`
 */
export function parseEdgeDriverVersionOutput(output) {
  const match = /(\d+\.\d+\.\d+\.\d+)/.exec(String(output ?? ""));
  return match ? parseFourPartVersion(match[1]) : null;
}

export function isExactVersionMatch(wv2VersionRaw, driverVersionRaw) {
  const wv2 = parseFourPartVersion(wv2VersionRaw);
  const drv = parseFourPartVersion(driverVersionRaw);
  return Boolean(wv2 && drv && wv2.full === drv.full);
}

export function isMajorVersionMatch(wv2VersionRaw, driverVersionRaw) {
  const wv2 = parseFourPartVersion(wv2VersionRaw);
  const drv = parseFourPartVersion(driverVersionRaw);
  return Boolean(wv2 && drv && wv2.major === drv.major);
}

/**
 * Return the last `maxLines` lines of `text` (handles both LF and CRLF).
 */
export function tailLines(text, maxLines = 100) {
  const raw = String(text ?? "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return "";
  const lines = raw.split("\n");
  // Drop a single trailing empty entry caused by a final newline.
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines.slice(-Math.max(1, maxLines)).join("\n");
}

/**
 * Copy all smoke logs, screenshots, reports, and persisted app-data files into
 * `destDir` (e.g. `KALAMOS_SMOKE_ARTIFACT_DIR`).
 */
export function copyFailureArtifacts(workspace, destDir) {
  if (!destDir) return null;
  const target = resolve(destDir);
  mkdirSync(target, { recursive: true });
  if (existsSync(workspace.artifactsDir)) {
    for (const entry of readdirSync(workspace.artifactsDir)) {
      cpSync(join(workspace.artifactsDir, entry), join(target, entry), {
        recursive: true,
        force: true,
      });
    }
  }
  for (const name of ["settings.json", ".window-state.json"]) {
    const src = join(workspace.appDataDir, name);
    if (existsSync(src)) {
      cpSync(src, join(target, `app-data-${name}`), { force: true });
    }
  }
  return target;
}

/**
 * Collect the last `maxLines` lines from every `.log` and `.json` artifact in
 * `artifactsDir` so CI failure logs display diagnostics inline.
 */
export function collectLogTails(artifactsDir, maxLines = 100) {
  if (!artifactsDir || !existsSync(artifactsDir)) return [];
  const entries = readdirSync(artifactsDir)
    .filter((name) => name.endsWith(".log") || name.endsWith(".json"))
    .sort();
  return entries.map((name) => {
    const fullPath = join(artifactsDir, name);
    let content = "";
    try {
      content = readFileSync(fullPath, "utf8");
    } catch (err) {
      content = `(failed to read: ${String(err)})`;
    }
    return {
      name,
      bytes: Buffer.byteLength(content, "utf8"),
      tail: tailLines(content, maxLines),
    };
  });
}

export function dumpFailureLogsToConsole(artifactsDir, prefix, maxLines = 100) {
  const logs = collectLogTails(artifactsDir, maxLines);
  if (logs.length === 0) {
    console.error(`${prefix} No log files found in ${artifactsDir}`);
    return;
  }
  for (const entry of logs) {
    console.error(
      `${prefix} ===== ${entry.name} (${entry.bytes} bytes, last ${maxLines} lines) =====`,
    );
    console.error(entry.tail || "(empty)");
  }
}
