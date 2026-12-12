import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  checkSync,
  hashContent,
  SYNC_FILE,
  updateSync,
} from "../formal/save-safety/sync-check.mjs";

const COVERED = {
  "src/a.ts": ["function save"],
  "src/b.ts": ["function load"],
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "kalamos-sync-"));
  const write = (f, text) => {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  };
  write("src/a.ts", "function save() {}\n");
  write("src/b.ts", "function load() {}\n");
  mkdirSync(join(root, "formal/save-safety"), { recursive: true });
  return { root, write };
}

const run = (root) => checkSync({ root, covered: COVERED });

test("hashContent equals git hash-object", () => {
  const { root, write } = fixture();
  write("x.txt", "hello\n");
  const git = execFileSync("git", ["hash-object", join(root, "x.txt")], {
    encoding: "utf8",
  }).trim();
  assert.equal(hashContent("hello\n"), git);
  assert.equal(hashContent("a\r\nb\r\n"), hashContent("a\nb\n"));
});

test("in sync after --update, whatever the git history looks like", () => {
  const { root } = fixture();
  assert.equal(run(root).ok, false, "no record yet");
  assert.equal(updateSync({ root, covered: COVERED }).ok, true);
  assert.equal(run(root).ok, true);
});

// #205: SKILL.md pointed at a sync commit that only existed on the PR branch.
// Squash merging dropped it, and `git diff <sha>..HEAD` died on main.
test("past mistake #205: an unreachable sync commit crashed the old check; the new one does not need git history", () => {
  const { root } = fixture();
  const sh = (...a) => execFileSync("git", a, { cwd: root, stdio: "pipe" });
  sh("init", "-q");
  sh(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "squash",
  );
  const gone = "a7ee5e9"; // the branch-only commit from #205
  assert.throws(
    () => sh("diff", "--name-only", `${gone}..HEAD`, "--", "src/a.ts"),
    "old sync-check: git diff on a missing commit throws",
  );
  updateSync({ root, covered: COVERED });
  assert.equal(run(root).ok, true);
});

test("a changed covered file fails and names the file, the review and the update command", () => {
  const { root, write } = fixture();
  updateSync({ root, covered: COVERED });
  write("src/b.ts", "function load() { /* new step */ }\n");
  const { ok, lines } = run(root);
  const out = lines.join("\n");
  assert.equal(ok, false);
  assert.match(out, /CHANGED since last sync: src\/b\.ts/);
  assert.doesNotMatch(out, /src\/a\.ts/);
  assert.match(out, /save-safety-formal\/SKILL\.md/);
  assert.match(out, /sync-check\.mjs --update/);
  // Re-checking and recording makes it pass again.
  updateSync({ root, covered: COVERED });
  assert.equal(run(root).ok, true);
});

test("a vanished anchor fails, and --update refuses to record it", () => {
  const { root, write } = fixture();
  updateSync({ root, covered: COVERED });
  write("src/a.ts", "function renamed() {}\n");
  assert.match(
    run(root).lines.join("\n"),
    /ANCHOR GONE in src\/a\.ts: function save/,
  );
  const res = updateSync({ root, covered: COVERED });
  assert.equal(res.ok, false);
  assert.equal(run(root).ok, false);
});

test("a newly covered file, or one dropped from COVERED, fails until recorded", () => {
  const { root } = fixture();
  updateSync({ root, covered: { "src/a.ts": ["function save"] } });
  assert.match(run(root).lines.join("\n"), /NOT RECORDED: src\/b\.ts/);
  updateSync({ root, covered: COVERED });
  const out = checkSync({ root, covered: { "src/a.ts": ["function save"] } });
  assert.match(out.lines.join("\n"), /NO LONGER COVERED: src\/b\.ts/);
});

test("the real repo record is in sync (CLI exit code)", () => {
  execFileSync("node", ["formal/save-safety/sync-check.mjs"], {
    stdio: "pipe",
  });
  assert.ok(SYNC_FILE.endsWith("sync.json"));
});
