// The production build replaces @codemirror/lang-markdown's markdown() with a
// stub that throws (scripts/lazy-markdown-html-plugin.mjs), because Kalamos
// uses createMarkdownSupport() instead. Dev servers and unit tests do not apply
// that plugin, so a stray markdown() call passes every test but breaks the
// shipped app (0.15.0 failed to start this way). Forbid importing it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|mts|js|mjs)$/.test(name) && !/\.test\./.test(name))
      out.push(p);
  }
  return out;
}

test("no source file imports markdown() from @codemirror/lang-markdown", () => {
  const offenders = [];
  const importRe =
    /import\s*\{([^}]*)\}\s*from\s*["']@codemirror\/lang-markdown["']/g;
  for (const file of walk("src")) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(importRe)) {
      const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]);
      if (names.includes("markdown")) offenders.push(file);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "Use createMarkdownSupport() from src/editor/markdown-lang.ts instead of markdown()",
  );
});
