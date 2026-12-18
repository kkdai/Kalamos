import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  diagnoseTimeout,
  parseIdleSeconds,
} from "../.claude/skills/verify/verify.mjs";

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

test("parseIdleSeconds handles default, explicit, and invalid values (#228)", () => {
  const noFlag = ["--foo"];
  assert.equal(parseIdleSeconds(noFlag), null);
  assert.deepEqual(noFlag, ["--foo"]);

  const bare = ["--idle"];
  assert.equal(parseIdleSeconds(bare), 120);
  assert.deepEqual(bare, []);

  const withVal = ["--idle", "135"];
  assert.equal(parseIdleSeconds(withVal), 135);
  assert.deepEqual(withVal, []);

  const withEq = ["--idle=15"];
  assert.equal(parseIdleSeconds(withEq), 15);
  assert.deepEqual(withEq, []);

  assert.throws(() => parseIdleSeconds(["--idle", "0"]), /positive number/);
  assert.throws(() => parseIdleSeconds(["--idle=-5"]), /positive number/);
  assert.throws(() => parseIdleSeconds(["--idle", "abc"]), /positive number/);
});

test("diagnoseTimeout pinpoints command-not-consumed, awaiting-handler-reply, and reply-mismatch (#228)", () => {
  const dir = mkdtempSync(join(tmpdir(), "kalamos-verify-diag-"));
  try {
    const cmdPath = join(dir, "cmd.json");
    const replyPath = join(dir, "reply.json");

    // 1. cmd.json still on disk -> command was never consumed by the in-app driver
    writeFileSync(
      cmdPath,
      JSON.stringify({ id: "cmd-1", runId: "run-alpha", op: "doctor" }),
    );
    const notConsumed = diagnoseTimeout({
      op: "doctor",
      id: "cmd-1",
      runId: "run-alpha",
      timeoutMs: 8000,
      pid: 99999,
      pidAlive: true,
      cmdPath,
      replyPath,
      evidenceDir: dir,
      processInfo: "99999 Ss 0.0 02:00",
    });
    assert.equal(notConsumed.details.stuckAt, "command-not-consumed");
    assert.equal(notConsumed.details.runId, "run-alpha");
    assert.equal(notConsumed.details.ctlDir, dir);
    assert.equal(notConsumed.details.cmdPending, true);
    assert.equal(notConsumed.details.replyPresent, false);
    assert.match(notConsumed.message, /cmd\.json was never consumed/);
    assert.equal(
      existsSync(cmdPath),
      false,
      "unconsumed cmd.json for timed-out id should be removed",
    );

    // 2. cmd.json gone, no reply.json -> app consumed command, handler hung
    const awaitingReply = diagnoseTimeout({
      op: "wait",
      id: "cmd-2",
      timeoutMs: 15000,
      pid: 99999,
      pidAlive: true,
      cmdPath,
      replyPath,
      evidenceDir: dir,
      processInfo: "99999 Ss 1.2 00:30",
    });
    assert.equal(awaitingReply.details.stuckAt, "awaiting-handler-reply");
    assert.equal(awaitingReply.details.cmdPending, false);
    assert.match(
      awaitingReply.message,
      /consumed cmd\.json but never wrote reply\.json/,
    );

    // 3. stale reply.json with mismatched id
    writeFileSync(replyPath, JSON.stringify({ id: "old-id", ok: true }));
    const mismatch = diagnoseTimeout({
      op: "state",
      id: "cmd-3",
      timeoutMs: 30000,
      pid: 99999,
      pidAlive: true,
      cmdPath,
      replyPath,
      evidenceDir: dir,
      processInfo: "99999 Ss 0.5 00:45",
    });
    assert.equal(mismatch.details.stuckAt, "reply-mismatch");
    assert.equal(mismatch.details.replyIdOnDisk, "old-id");
    assert.match(mismatch.message, /stale id 'old-id'/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
