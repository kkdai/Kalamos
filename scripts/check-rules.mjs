// Source lint for mistakes agents keep repeating. One command for CI and local:
//   node scripts/check-rules.mjs      (also run by tests/check-rules.test.mjs)
// Every message names the file, helper or function to use instead.
// Exceptions: see scripts/rule-exceptions.mjs (reason, expires, human approval).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { findException } from "./rule-exceptions.mjs";

/** @typedef {{ rule: string, file: string, line: number, message: string }} Violation */

const E2E_TIME_HELPER = "tests/e2e/time.ts";

function walk(dir, accept, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "target" || name === "dist")
      continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, accept, out);
    else if (accept(p)) out.push(p);
  }
  return out;
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

function withException(rule, file, text, index, message, today) {
  const lines = text.split("\n");
  const line = lineOf(text, index);
  const ex = findException(lines, line - 1, rule, today);
  if (ex?.valid) return null;
  const suffix = ex ? ` (exception rejected: ${ex.problem})` : "";
  return { rule, file, line, message: message + suffix };
}

/**
 * Wall-clock waits in e2e tests make them slow and flaky (#131, #139, #167).
 * Name the intent instead: assert on state, wait for layout to settle, or
 * state that real time must pass.
 * @returns {Violation[]}
 */
export function checkNoWallClockWait(file, text, today = new Date()) {
  if (file === E2E_TIME_HELPER) return [];
  const out = [];
  for (const m of text.matchAll(
    /(?<!test\.)(?<!testInfo\.)\b(waitForTimeout|setTimeout)\s*\(/g,
  )) {
    const v = withException(
      "no-wall-clock-wait",
      file,
      text,
      m.index,
      `${m[1]}() makes the test depend on timing. Assert on state with expect(...).toHaveX / expect.poll; for CSS transitions use settleLayout(); for "nothing happens" use quietPeriod(); when real time must pass use waitRealTime() — all from ${E2E_TIME_HELPER}`,
      today,
    );
    if (v) out.push(v);
  }
  return out;
}

/**
 * Playwright's press("Mod+Shift+z") sends key="z", but a real keyboard sends
 * "Z" while Shift is held. Bindings that match on `key` (CodeMirror's
 * Mod-Shift-z) then see Mod-z and undo twice on Windows (#227, #231). Write the
 * capital letter; pressLowercaseShiftChord() in tests/e2e/helpers.ts is for
 * the rare test that wants a lowercase key on purpose.
 * @returns {Violation[]}
 */
export function checkE2eShiftLowercase(file, text, today = new Date()) {
  if (file === "tests/e2e/helpers.ts") return [];
  const out = [];
  for (const m of text.matchAll(/["'`][^"'`\n]*\bShift\+([a-z])["'`]/g)) {
    const v = withException(
      "e2e-shift-lowercase",
      file,
      text,
      m.index,
      `"Shift+${m[1]}" makes Playwright send key="${m[1]}", which a real keyboard never does with Shift held (it sends "${m[1].toUpperCase()}"), so key-based bindings behave differently than for users (#227: Mod-Shift-z undid twice on Windows). Write "Shift+${m[1].toUpperCase()}"; for a test that needs the lowercase key on purpose use pressLowercaseShiftChord() from tests/e2e/helpers.ts`,
      today,
    );
    if (v) out.push(v);
  }
  return out;
}

const NODE_PATH_FUNCS = [
  "resolve",
  "join",
  "isAbsolute",
  "normalize",
  "dirname",
  "basename",
  "relative",
  "parse",
  "format",
  "extname",
];

function importedPathNames(text) {
  const names = new Set();
  for (const m of text.matchAll(
    /import\s+(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*["']node:path["']/g,
  )) {
    for (const part of m[1].split(",")) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (NODE_PATH_FUNCS.includes(orig)) names.add(alias ?? orig);
    }
  }
  return names;
}

function functionBodies(text) {
  const bodies = [];
  const re = /function\s+\w+\s*\(([^)]*)\)\s*\{/g;
  for (const m of text.matchAll(re)) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < text.length && depth > 0) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}") depth--;
      i++;
    }
    bodies.push({
      params: m[1],
      start: m.index + m[0].length,
      body: text.slice(m.index + m[0].length, i),
    });
  }
  return bodies;
}

/**
 * A function that takes a `platform` argument decides for a target platform,
 * so it must not use the host's path rules (#175 resolveSmokeBaseDir failed
 * on the Windows runner because of a bare resolve()).
 * @returns {Violation[]}
 */
export function checkHostPathInPlatformFunction(
  file,
  text,
  today = new Date(),
) {
  const names = importedPathNames(text);
  const out = [];
  for (const fn of functionBodies(text)) {
    if (!/\bplatform\b/.test(fn.params)) continue;
    for (const name of names) {
      for (const m of fn.body.matchAll(
        new RegExp(`(?<![.\\w])${name}\\s*\\(`, "g"),
      )) {
        const v = withException(
          "host-path-in-platform-function",
          file,
          text,
          fn.start + m.index,
          `${name}() uses the host OS path rules inside a function that takes \`platform\`. Use pathFor(platform).${name}() from scripts/platform-path.mjs`,
          today,
        );
        if (v) out.push(v);
      }
    }
  }
  return out;
}

/**
 * The Windows clipboard turns text/plain line breaks into CRLF (#144), so
 * e2e specs that read clipboard text must normalise it with normalizeEol().
 * @returns {Violation[]}
 */
export function checkClipboardEol(file, text, today = new Date()) {
  if (file === "tests/e2e/helpers.ts") return [];
  const reads =
    /\bclipboard\.readText\s*\(|\bclip\.plain\b|\bgetData\(\s*["']text\/plain["']\s*\)/.exec(
      text,
    );
  if (!reads || /\bnormalizeEol\b/.test(text)) return [];
  const v = withException(
    "clipboard-eol",
    file,
    text,
    reads.index,
    "This spec reads clipboard text, which is CRLF on Windows. Wrap it: import { normalizeEol } from './helpers' and compare normalizeEol(text)",
    today,
  );
  return v ? [v] : [];
}

// The production build swaps @codemirror/lang-markdown's html() for a stub
// that throws (scripts/lazy-markdown-html-plugin.mjs). markdown() reaches it,
// and dev servers and unit tests do not apply the plugin, so a call passes
// every test but kills the shipped app (0.15.0, #192). Only these exports are
// known to be safe; anything else, and every non-static form of import, fails.
const LANG_MARKDOWN_SAFE_EXPORTS = new Set([
  "markdownLanguage",
  "commonmarkLanguage",
  "pasteURLAsLink",
  "deleteMarkupBackward",
  "insertNewlineContinueMarkupCommand",
]);

/**
 * @returns {Violation[]}
 */
export function checkLangMarkdownUse(file, text, today = new Date()) {
  const out = [];
  const fix =
    "Use createMarkdownSupport() from src/editor/markdown-lang.ts instead of markdown()";
  const flag = (index, message) => {
    const v = withException(
      "lang-markdown-stub",
      file,
      text,
      index,
      `${message}. ${fix}`,
      today,
    );
    if (v) out.push(v);
  };
  for (const m of text.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*["']@codemirror\/lang-markdown["']/g,
  )) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0];
      if (name && !LANG_MARKDOWN_SAFE_EXPORTS.has(name)) {
        flag(
          m.index,
          `"${name}" from @codemirror/lang-markdown is not known to survive the production build`,
        );
      }
    }
  }
  for (const m of text.matchAll(
    /import\s*\*\s*as\s+\w+\s*from\s*["']@codemirror\/lang-markdown["']|import\s*\(\s*["']@codemirror\/lang-markdown["']\s*\)|require\s*\(\s*["']@codemirror\/lang-markdown["']\s*\)|export\s*(?:\*|\{[^}]*\})\s*from\s*["']@codemirror\/lang-markdown["']/g,
  )) {
    flag(
      m.index,
      "namespace, dynamic or re-exported use of @codemirror/lang-markdown can reach the stubbed markdown()",
    );
  }
  return out;
}

const IME_HELPER = "src/ime.ts";

/**
 * A keydown that checks `e.isComposing` / `keyCode === 229` itself will miss
 * one of the two signals again: WKWebView sends the composition-confirming
 * Enter with isComposing false and keyCode 229 (#224 toolbar inputs).
 * @returns {Violation[]}
 */
export function checkImeKeydown(file, text, today = new Date()) {
  if (file === IME_HELPER) return [];
  const out = [];
  const flagged = new Set();
  for (const m of text.matchAll(
    /\bkeyCode\s*===\s*229\b|(?<!InputEvent\)|\bthis|\bplugin)\.isComposing\b(?!\s*=[^=])/g,
  )) {
    // `(x as InputEvent).isComposing` is the input event's flag, not a key's.
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    if (/as InputEvent\)$/.test(before)) continue;
    // One report per line, even when both signals are tested by hand.
    const line = lineOf(text, m.index);
    if (flagged.has(line)) continue;
    flagged.add(line);
    const v = withException(
      "ime-keydown",
      file,
      text,
      m.index,
      `Do not test composition on a keydown yourself. Use isImeKey(e, composing) or createImeGuard(el) from ${IME_HELPER}`,
      today,
    );
    if (v) out.push(v);
  }
  return out;
}

const SCREENSHOT_FIX =
  'Capture the app\'s own WebView instead: `v screenshot <name>` (verify skill: op "screenshot" -> smoke_capture_webview in src-tauri/src/smoke_snapshot.rs), the in-app failure capture in src-tauri/src/smoke_macos_driver.js, or driver.captureScreenshot() (WebDriver) in scripts/smoke-windows.mjs';

/**
 * screencapture grabs screen pixels, so whatever sits on top of Kalamos (other
 * apps, the whole desktop with -x) lands in the evidence (#219).
 * @returns {Violation[]}
 */
export function checkNoScreencapture(file, text, today = new Date()) {
  const out = [];
  for (const m of text.matchAll(/\bscreencapture\b/gi)) {
    const v = withException(
      "no-screen-capture",
      file,
      text,
      m.index,
      `screencapture captures other apps and the whole screen. ${SCREENSHOT_FIX}`,
      today,
    );
    if (v) out.push(v);
  }
  return out;
}

const FOCUS_STEAL_FIX =
  "Use `v focus` / `v blur` (verify skill: synthetic window focus/visibilitychange/blur inside the WebView) instead of bringing an app to the foreground with AppleScript (#244)";

/**
 * Bringing the smoke app (or Finder) to the foreground with osascript
 * (`activate` / `frontmost`) steals OS keyboard focus from the user and can
 * route real keystrokes into the test app (#244, #238 false positive).
 * @returns {Violation[]}
 */
export function checkNoOsascriptFocus(file, text, today = new Date()) {
  const out = [];
  const matches = [...text.matchAll(/(?<![-\w])osascript(?![-\w])/gi)];
  if (matches.length === 0) return out;
  const isDoc = file.endsWith(".md");
  const fileHasFocusVerb = !isDoc && /\b(activate|frontmost)\b/i.test(text);
  const flaggedLines = new Set();
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const line = lineOf(text, m.index);
    if (flaggedLines.has(line)) continue;
    const nextStart = matches[i + 1]?.index ?? text.length;
    const end = Math.min(nextStart, m.index + 400);
    // Stop at the first blank line so unrelated prose paragraphs don't pair up.
    const rawSlice = text.slice(m.index, end);
    const blankIdx = rawSlice.search(/\r?\n\s*\r?\n/);
    const slice = blankIdx === -1 ? rawSlice : rawSlice.slice(0, blankIdx);
    const hit = slice.match(/\b(activate|frontmost)\b/i);
    if (!hit && !fileHasFocusVerb) continue;
    flaggedLines.add(line);
    const verb = hit ? hit[1].toLowerCase() : "activate/frontmost";
    const v = withException(
      "no-osascript-focus",
      file,
      text,
      m.index,
      `osascript with "${verb}" steals OS focus from the user and can inject real keystrokes into the test app. ${FOCUS_STEAL_FIX}`,
      today,
    );
    if (v) out.push(v);
  }
  return out;
}

const AUTOCOMPLETE_FIX =
  "Register the source's accept keys with acceptCompletionOn() from src/editor/autocomplete-accept.ts (CodeMirror's own accept and ↑/↓ ignore keys for 75 ms after the menu opens)";

/**
 * Every autocomplete source must answer Enter, Tab, ↑ and ↓ at once (#229
 * slash menu, #232 links, emoji, code info): the file that calls
 * autocompletion() or adds an `autocomplete:` source has to call
 * acceptCompletionOn() too.
 * @returns {Violation[]}
 */
export function checkAutocompleteAccept(file, text, today = new Date()) {
  if (file.endsWith("/autocomplete-accept.ts")) return [];
  const registered = /\bacceptCompletionOn\s*[<(]/.test(text);
  const out = [];
  for (const m of text.matchAll(
    /(?<![\w.])(acceptCompletion|moveCompletionSelection|completionKeymap)\b(?!\s*:)/g,
  )) {
    const v = withException(
      "autocomplete-accept",
      file,
      text,
      m.index,
      `${m[1]} ignores its key for 75 ms after the menu opens. ${AUTOCOMPLETE_FIX}`,
      today,
    );
    if (v) out.push(v);
  }
  // A file that adds a completion source (languageData `autocomplete:`) or its
  // own autocompletion() must register its keys with acceptCompletionOn().
  if (registered) return out;
  for (const m of text.matchAll(
    /(?<![\w.])autocompletion\s*\(|\{\s*autocomplete\s*:/g,
  )) {
    const v = withException(
      "autocomplete-accept",
      file,
      text,
      m.index,
      `autocomplete source without immediate Enter/Tab/↑/↓ handling. ${AUTOCOMPLETE_FIX}`,
      today,
    );
    if (v) out.push(v);
  }
  return out;
}

export function checkRepo(root = ".", today = new Date()) {
  /** @type {Violation[]} */
  const out = [];
  const rel = (p) => relative(root, p).split("\\").join("/");
  for (const p of walk(join(root, "tests/e2e"), (f) => f.endsWith(".ts"))) {
    const file = rel(p);
    const text = readFileSync(p, "utf8");
    out.push(
      ...checkNoWallClockWait(file, text, today),
      ...checkClipboardEol(file, text, today),
      ...checkE2eShiftLowercase(file, text, today),
    );
  }
  for (const p of walk(
    join(root, "src"),
    (f) => /\.(ts|mts|js|mjs)$/.test(f) && !/\.test\./.test(f),
  )) {
    const file = rel(p);
    const text = readFileSync(p, "utf8");
    out.push(
      ...checkLangMarkdownUse(file, text, today),
      ...checkAutocompleteAccept(file, text, today),
      ...checkImeKeydown(file, text, today),
    );
  }
  const nodeFiles = [
    ...walk(join(root, "scripts"), (f) => f.endsWith(".mjs")),
    ...walk(
      join(root, "tests"),
      (f) => f.endsWith(".mjs") && !f.includes("/e2e/"),
    ),
  ];
  const toolFiles = [
    ...walk(join(root, "scripts"), (f) => /\.(mjs|js|cjs|ts|sh|py)$/.test(f)),
    ...walk(join(root, ".claude/skills"), (f) =>
      /\.(mjs|js|cjs|ts|sh|py)$/.test(f),
    ),
  ];
  const toolAndSkillDocs = [
    ...toolFiles,
    ...walk(join(root, "scripts"), (f) => f.endsWith(".md")),
    ...walk(join(root, ".claude/skills"), (f) => f.endsWith(".md")),
  ];
  for (const p of toolFiles) {
    // The rule defines the word it forbids.
    if (rel(p) === "scripts/check-rules.mjs") continue;
    out.push(...checkNoScreencapture(rel(p), readFileSync(p, "utf8"), today));
  }
  for (const p of toolAndSkillDocs) {
    if (rel(p) === "scripts/check-rules.mjs") continue;
    out.push(...checkNoOsascriptFocus(rel(p), readFileSync(p, "utf8"), today));
  }
  for (const p of nodeFiles) {
    // This rule's own fixtures contain the bad code on purpose.
    if (rel(p) === "tests/check-rules.test.mjs") continue;
    out.push(
      ...checkHostPathInPlatformFunction(
        rel(p),
        readFileSync(p, "utf8"),
        today,
      ),
    );
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const violations = checkRepo(".");
  for (const v of violations)
    console.error(`✗ [${v.rule}] ${v.file}:${v.line}  ${v.message}`);
  if (violations.length) process.exit(1);
  console.log("rules: ok");
}
