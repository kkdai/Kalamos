import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkAutocompleteAccept,
  checkClipboardEol,
  checkE2eShiftLowercase,
  checkHostPathInPlatformFunction,
  checkImeKeydown,
  checkLangMarkdownUse,
  checkNoOsascriptFocus,
  checkNoScreencapture,
  checkNoWallClockWait,
  checkRepo,
} from "../scripts/check-rules.mjs";

const TODAY = new Date("2026-12-12T00:00:00Z");

// --- no-wall-clock-wait: sites that existed in tests/e2e before this check ---
test("past mistake (#131/#139/#167 class): e2e waits on the wall clock", () => {
  const preferences = `    await page.waitForTimeout(250);\n    await page.keyboard.press("F8");`;
  const brokenLinks = `  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 350)));`;
  for (const text of [preferences, brokenLinks]) {
    const v = checkNoWallClockWait("tests/e2e/x.spec.ts", text, TODAY);
    assert.equal(v.length, 1);
    assert.match(v[0].message, /tests\/e2e\/time\.ts/);
  }
});

test("test.setTimeout (a test budget) and the time helper are fine", () => {
  assert.deepEqual(
    checkNoWallClockWait(
      "tests/e2e/x.spec.ts",
      "test.setTimeout(60_000);",
      TODAY,
    ),
    [],
  );
  assert.deepEqual(
    checkNoWallClockWait(
      "tests/e2e/time.ts",
      "await page.waitForTimeout(1);",
      TODAY,
    ),
    [],
  );
});

test("a wall-clock wait needs a complete exception with a human approver", () => {
  const line = (c) => `// ${c}\nawait page.waitForTimeout(5);`;
  const ok = `rule-exception(no-wall-clock-wait): reason="hardware settle" expires=2027-01-01 approved-by="Dana Maintainer"`;
  assert.deepEqual(checkNoWallClockWait("a.ts", line(ok), TODAY), []);
  const pending = ok.replace('"Dana Maintainer"', '""');
  const v = checkNoWallClockWait("a.ts", line(pending), TODAY);
  assert.equal(v.length, 1);
  assert.match(v[0].message, /human maintainer/);
});

// --- host-path-in-platform-function: resolveSmokeBaseDir as of #175 ---
const SMOKE_SHARED_AT_175 = `import { basename, join, resolve } from "node:path";

export function resolveSmokeBaseDir(
  env = process.env,
  platform = process.platform,
) {
  if (env.RUNNER_TEMP?.trim()) {
    return join(resolve(env.RUNNER_TEMP.trim()), "kalamos-test");
  }
  return "/tmp/kalamos-test";
}
`;

test("past mistake (#175): host path rules inside a platform-aware function", () => {
  const v = checkHostPathInPlatformFunction(
    "scripts/smoke-shared.mjs",
    SMOKE_SHARED_AT_175,
    TODAY,
  );
  assert.deepEqual(v.map((x) => x.line).sort(), [8, 8]);
  assert.match(v[0].message, /pathFor\(platform\)/);
});

test("the fixed form passes, and host paths outside platform functions are fine", () => {
  const fixed = SMOKE_SHARED_AT_175.replace(
    'return join(resolve(env.RUNNER_TEMP.trim()), "kalamos-test");',
    'const p = pathFor(platform);\n    return p.join(p.resolve(env.RUNNER_TEMP.trim()), "kalamos-test");',
  );
  assert.deepEqual(checkHostPathInPlatformFunction("a.mjs", fixed, TODAY), []);
  const hostOnly = `import { resolve } from "node:path";\nfunction binary(p) { return resolve(p); }`;
  assert.deepEqual(
    checkHostPathInPlatformFunction("a.mjs", hostOnly, TODAY),
    [],
  );
});

// --- clipboard-eol (#144) ---
test("past mistake (#144): clipboard text compared without normalising CRLF", () => {
  const before = `expect(clip.plain).toBe(clip.mockPlain);`;
  const v = checkClipboardEol("tests/e2e/copy.spec.ts", before, TODAY);
  assert.equal(v.length, 1);
  assert.match(v[0].message, /normalizeEol/);
  assert.deepEqual(
    checkClipboardEol(
      "tests/e2e/copy.spec.ts",
      `import { normalizeEol } from "./helpers";\n${before}`,
      TODAY,
    ),
    [],
  );
});

// --- lang-markdown-stub (#192) ---
test("past mistake (#192): link-autocomplete.ts called the stubbed markdown()", () => {
  // Verbatim from 7c51627^:src/editor/link-autocomplete.ts
  const before = `import { markdown, markdownLanguage } from "@codemirror/lang-markdown";`;
  const v = checkLangMarkdownUse(
    "src/editor/link-autocomplete.ts",
    before,
    TODAY,
  );
  assert.equal(v.length, 1);
  assert.match(v[0].message, /createMarkdownSupport\(\)/);
});

test("other ways to reach markdown() are caught too; safe exports are not", () => {
  for (const bad of [
    `import * as lm from "@codemirror/lang-markdown";`,
    `const m = await import("@codemirror/lang-markdown");`,
    `export { markdown } from "@codemirror/lang-markdown";`,
    `import { markdown as md } from "@codemirror/lang-markdown";`,
  ]) {
    assert.equal(checkLangMarkdownUse("src/a.ts", bad, TODAY).length, 1, bad);
  }
  assert.deepEqual(
    checkLangMarkdownUse(
      "src/a.ts",
      `import { markdownLanguage, pasteURLAsLink } from "@codemirror/lang-markdown";`,
      TODAY,
    ),
    [],
  );
});

test("the repo itself passes every source rule", () => {
  assert.deepEqual(checkRepo(".", TODAY), []);
});

// --- no-screen-capture: the code removed by #219 ---
const SCREENCAPTURE_VERIFY_AT_199 = `      const cap = spawnSync(
        "screencapture",
        ["-x", "-R", region.join(","), png],
        { timeout: 15000 },
      );`;
const SCREENCAPTURE_SMOKE_AT_175 = `function captureMacScreenshot(outPath) {
  try {
    spawnSync("screencapture", ["-x", outPath], { stdio: "ignore" });
  } catch {}
}`;

test("past mistake (#219): verify and smoke grabbed screen pixels with screencapture", () => {
  for (const [file, text] of [
    [".claude/skills/verify/verify.mjs", SCREENCAPTURE_VERIFY_AT_199],
    ["scripts/smoke-macos.mjs", SCREENCAPTURE_SMOKE_AT_175],
  ]) {
    const v = checkNoScreencapture(file, text, TODAY);
    assert.equal(v.length, 1, file);
    assert.equal(v[0].rule, "no-screen-capture");
    assert.match(v[0].message, /smoke_capture_webview/);
    assert.match(v[0].message, /v screenshot/);
  }
});

test("no-screen-capture needs a human-approved exception", () => {
  const pending = `// rule-exception(no-screen-capture): reason="x" expires=2027-01-01 approved-by=""\nspawn("screencapture");`;
  assert.equal(checkNoScreencapture("a.mjs", pending, TODAY).length, 1);
});

test("the repo itself has no screencapture in scripts/ or .claude/skills/", () => {
  assert.deepEqual(
    checkRepo(".", TODAY).filter((v) => v.rule === "no-screen-capture"),
    [],
  );
});

// --- no-osascript-focus: the steps removed by #244 ---
const OSASCRIPT_ACTIVATE_AT_236 = `Make a real focus change: \`osascript -e 'tell application "Finder" to activate'\``;
const OSASCRIPT_FRONTMOST_AT_236 = `then \`osascript -e "tell application \\"System Events\\" to set frontmost of (first process whose unix id is <pid>) to true"\``;
const OSASCRIPT_SCRIPT_CALL = `function focusApp(pid) {
  spawnSync("osascript", [
    "-e",
    \`tell application "System Events" to set frontmost of (first process whose unix id is \${pid}) to true\`,
  ]);
}`;

test("past mistake (#244): verify feature docs and scripts used osascript activate/frontmost and stole OS focus", () => {
  for (const [file, text] of [
    [
      ".claude/skills/verify/features/code-snippets.md",
      OSASCRIPT_ACTIVATE_AT_236,
    ],
    [
      ".claude/skills/verify/features/code-snippets.md",
      OSASCRIPT_FRONTMOST_AT_236,
    ],
    ["scripts/smoke-macos.mjs", OSASCRIPT_SCRIPT_CALL],
  ]) {
    const v = checkNoOsascriptFocus(file, text, TODAY);
    assert.equal(v.length, 1, file);
    assert.equal(v[0].rule, "no-osascript-focus");
    assert.match(v[0].message, /v focus/);
  }
});

test("no-osascript-focus allows unrelated osascript and rule-id prose, and requires a human-approved exception", () => {
  assert.deepEqual(
    checkNoOsascriptFocus(
      "scripts/notify.mjs",
      `spawnSync("osascript", ["-e", 'display notification "done"']);`,
      TODAY,
    ),
    [],
  );
  assert.deepEqual(
    checkNoOsascriptFocus(
      ".claude/skills/verify/SKILL.md",
      "Never activate or set frontmost via AppleScript (`no-osascript-focus`).",
      TODAY,
    ),
    [],
  );
  const pending = `// rule-exception(no-osascript-focus): reason="x" expires=2027-01-01 approved-by=""\nspawnSync("osascript", ["-e", 'tell application "Finder" to activate']);`;
  assert.equal(
    checkNoOsascriptFocus("scripts/a.mjs", pending, TODAY).length,
    1,
  );
  const approved = pending.replace(
    'approved-by=""',
    'approved-by="Dana Maintainer"',
  );
  assert.deepEqual(checkNoOsascriptFocus("scripts/a.mjs", approved, TODAY), []);
});

test("the repo itself has no osascript activate/frontmost in scripts/ or .claude/skills/", () => {
  assert.deepEqual(
    checkRepo(".", TODAY).filter((v) => v.rule === "no-osascript-focus"),
    [],
  );
});

// Before #232 the link and emoji sources relied on CodeMirror's own accept key
// (link-autocomplete.ts bound Tab to acceptCompletion; emoji.ts bound nothing),
// so Enter/Tab pressed within 75 ms of the menu opening was lost.
const LINK_BEFORE_232 = `const linkAcceptTabKeymap = Prec.highest(
  keymap.of([{ key: "Tab", run: acceptCompletion }]),
);
export const linkAutocompleteExtension: Extension = [
  linkLanguageData,
  linkAcceptTabKeymap,
  autocompletion({
    icons: false,
  }),
];`;
const EMOJI_BEFORE_232 = `export const emojiExtension: Extension = [
  emojiLanguageData,
  Prec.high(shortcodeInputHandler),
  autocompletion({
    icons: false,
    maxRenderedOptions: MAX_EMOJI_OPTIONS,
  }),
];`;

test("past mistake (#232): an autocomplete source without an immediate accept key", () => {
  for (const [file, text] of [
    ["src/editor/link-autocomplete.ts", LINK_BEFORE_232],
    ["src/editor/emoji.ts", EMOJI_BEFORE_232],
  ]) {
    const v = checkAutocompleteAccept(file, text, TODAY);
    assert.ok(v.length >= 1, file);
    assert.equal(v[0].rule, "autocomplete-accept");
    assert.match(v[0].message, /acceptCompletionOn/);
    assert.match(v[0].message, /autocomplete-accept\.ts/);
  }
});

// #227 as merged: code-info-autocomplete.ts and slash-menu.ts each carried a
// private Enter (and ↑/↓) handler; CodeMirror's own keys still lost the 75 ms race.
test("past mistake (#232): a private Enter handler beside a completion source, or CodeMirror's own move key", () => {
  const codeInfo = `export const codeInfoAutocompleteExtension: Extension = [
  EditorState.languageData.of(() => [
    { autocomplete: codeInfoCompletionSource },
  ]),
  Prec.highest(keymap.of([{ key: "Enter", run: acceptCodeOption }])),
];`;
  const v = checkAutocompleteAccept(
    "src/editor/code-info-autocomplete.ts",
    codeInfo,
    TODAY,
  );
  assert.equal(v.length, 1);
  assert.match(v[0].message, /acceptCompletionOn/);
  const move = `import { moveCompletionSelection } from "@codemirror/autocomplete";\nconst k = [{ key: "ArrowDown", run: moveCompletionSelection(true) }];`;
  assert.ok(checkAutocompleteAccept("src/a.ts", move, TODAY).length >= 1);
});

test("autocomplete-accept: a source that registers acceptCompletionOn passes", () => {
  const fixed = `${EMOJI_BEFORE_232}\nconst k = acceptCompletionOn<EmojiCompletion>({ owns, range });`;
  assert.deepEqual(
    checkAutocompleteAccept("src/editor/emoji.ts", fixed, TODAY),
    [],
  );
});

test("autocomplete-accept needs a human-approved exception", () => {
  const pending = `// rule-exception(autocomplete-accept): reason="x" expires=2027-01-01 approved-by=""\nautocompletion({});`;
  assert.equal(checkAutocompleteAccept("src/a.ts", pending, TODAY).length, 1);
});

test("the repo itself: every autocompletion() source accepts immediately", () => {
  assert.deepEqual(
    checkRepo(".", TODAY).filter((v) => v.rule === "autocomplete-accept"),
    [],
  );
});

// --- ime-keydown: code-block-toolbar.ts as of #227 (Enter submitted mid-composition) ---
test("past mistake (#224 class): keydown checks only e.isComposing, so WKWebView's keyCode 229 Enter submits", () => {
  const toolbarAt224 = `    input.addEventListener("keydown", (e) => {\n      if (e.isComposing) return;\n      if (e.key === "Enter") {`;
  const v = checkImeKeydown(
    "src/editor/code-block-toolbar.ts",
    toolbarAt224,
    TODAY,
  );
  assert.equal(v.length, 1);
  assert.match(v[0].message, /isImeKey|createImeGuard/);
  assert.match(v[0].message, /src\/ime\.ts/);
  const old = `    if (e.isComposing || e.keyCode === 229 || composing) return;`;
  assert.equal(
    checkImeKeydown("src/quick-open/quick-open.ts", old, TODAY).length,
    1,
  );
});

test("ime-keydown allows the helper, InputEvent.isComposing and src/ime.ts itself", () => {
  const ok = [
    `if (isImeKey(e, composing)) return;`,
    `if (composing || (e as InputEvent).isComposing) return;`,
    `if (this.isComposing || update.view.composing) {`,
  ].join("\n");
  assert.deepEqual(checkImeKeydown("src/a.ts", ok, TODAY), []);
  assert.deepEqual(
    checkImeKeydown(
      "src/ime.ts",
      `return composing || e.isComposing || e.keyCode === 229;`,
      TODAY,
    ),
    [],
  );
});

// --- e2e-shift-lowercase: #231 code-snippets.spec.ts as of bff27f2 ---
test("past mistake (#227/#231): press(`${MOD}+Shift+z`) sends a key a real keyboard never sends", () => {
  const old =
    "  await page.keyboard.press(`${MOD}+Shift+z`);\n  await expect.poll(() => getDoc(page)).toContain(body2);";
  const v = checkE2eShiftLowercase(
    "tests/e2e/code-snippets.spec.ts",
    old,
    TODAY,
  );
  assert.equal(v.length, 1);
  assert.match(v[0].message, /Shift\+Z/);
  assert.match(v[0].message, /real keyboard/);
  const win =
    'platform === "macos" ? "Control+Meta+t" : "Control+Alt+Shift+t";';
  assert.equal(
    checkE2eShiftLowercase("tests/e2e/x.spec.ts", win, TODAY).length,
    1,
  );
});

test("capital letters, a test title and the helper are fine", () => {
  const f = "tests/e2e/x.spec.ts";
  assert.deepEqual(
    checkE2eShiftLowercase(f, "press(`${MOD}+Shift+Z`)", TODAY),
    [],
  );
  assert.deepEqual(
    checkE2eShiftLowercase(
      f,
      'test("#88 Control+Shift+o opens folder", async () => {})',
      TODAY,
    ),
    [],
  );
  assert.deepEqual(
    checkE2eShiftLowercase(
      "tests/e2e/helpers.ts",
      "press(`${m}+Shift+z`)",
      TODAY,
    ),
    [],
  );
});
