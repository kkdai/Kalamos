// The production build replaces @codemirror/lang-markdown's html() with a stub
// that throws (scripts/lazy-markdown-html-plugin.mjs), because Kalamos uses
// createMarkdownSupport() instead of markdown(). Dev servers and unit tests do
// not apply that plugin, so a stray markdown() call passes every test but
// breaks the shipped app (0.15.0 failed to start this way, #192). The rule
// lives in scripts/check-rules.mjs (checkLangMarkdownUse); this test runs it
// over src/ and adds a guard that the stub itself still exists.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkRepo } from "../scripts/check-rules.mjs";

test("no source file reaches @codemirror/lang-markdown's stubbed markdown()", () => {
  const offenders = checkRepo(".").filter(
    (v) => v.rule === "lang-markdown-stub",
  );
  assert.deepEqual(offenders, []);
});

test("the build plugin still stubs html(), so the rule above is still needed", () => {
  const plugin = readFileSync("scripts/lazy-markdown-html-plugin.mjs", "utf8");
  assert.match(plugin, /const html = \(\) => \{ throw new Error/);
});
