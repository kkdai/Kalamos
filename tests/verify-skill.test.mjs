import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const DIR = ".claude/skills/verify";
const H2S = [
  "## Sub-features",
  "## How to get to it (user POV)",
  "## Driving it with verify.mjs",
  "## Gotchas",
];

test("every verify.mjs command in help is documented in SKILL.md", () => {
  const help = spawnSync("node", [join(DIR, "verify.mjs"), "help"], {
    encoding: "utf8",
  });
  assert.equal(help.status, 0);
  const skill = readFileSync(join(DIR, "SKILL.md"), "utf8");
  const commands = [...help.stdout.matchAll(/^ {2}([a-z-]+)\b/gm)].map(
    (m) => m[1],
  );
  assert.ok(commands.length >= 15);
  for (const cmd of commands) {
    assert.ok(skill.includes(`v ${cmd}`), `SKILL.md does not document: ${cmd}`);
  }
});

test("feature map index links existing files with the four required sections", () => {
  const index = readFileSync(join(DIR, "features/README.md"), "utf8");
  const links = [...index.matchAll(/\]\(\.\/([\w-]+\.md)\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 7);
  for (const file of links) {
    const path = join(DIR, "features", file);
    assert.ok(existsSync(path), `missing feature file ${file}`);
    const text = readFileSync(path, "utf8");
    let at = -1;
    for (const h of H2S) {
      const next = text.indexOf(h);
      assert.ok(next > at, `${file}: missing or misordered '${h}'`);
      at = next;
    }
  }
});
