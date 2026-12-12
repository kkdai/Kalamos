// The maintainer's pre-commit privacy hook only runs on their machine; CI
// runs the vendored scripts/privacy_scan.py with the same rules (#145, #157,
// #164 were all caught late by that local-only hook).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCANNER = "scripts/privacy_scan.py";
const LOCAL_SCANNER = join(
  homedir(),
  ".claude/skills/herdr-pm/scripts/privacy_scan.py",
);

const python = ["python3", "python"].find(
  (cmd) => spawnSync(cmd, ["--version"]).status === 0,
);
const skip = python ? false : "python is not installed";

function scan(args, options = {}) {
  return spawnSync(python, [SCANNER, ...args], {
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
    ...options,
  });
}

// Built from pieces so this file passes the scanner itself.
const MAC_HOME_FIXTURE = `/${"Users"}/demo/notes.md`;
const WIN_HOME_FIXTURE = `C:\\${"Users"}\\demo\\notes.md`;
const WIN_SLASH_FIXTURE = `C:/${"Users"}/demo/notes.md`;

test("past mistakes (#145, #157, #164): home-directory fixtures are blocked", {
  skip,
}, () => {
  for (const fixture of [
    MAC_HOME_FIXTURE,
    WIN_HOME_FIXTURE,
    WIN_SLASH_FIXTURE,
  ]) {
    const r = scan(["--text", `await openDocument("${fixture}");`]);
    assert.equal(r.status, 1, `${fixture} must be flagged:\n${r.stdout}`);
    assert.match(r.stdout, /home-path/);
  }
});

test("allowed fixture roots pass", { skip }, () => {
  for (const ok of [
    "/tmp/kalamos-test/a.md",
    "C:/Temp/Kalamos-Test/a.md",
    "/demo/notes.md",
  ]) {
    assert.equal(scan(["--text", ok]).status, 0, ok);
  }
});

test("--diff scans the lines a branch adds, like CI does for a pull request", {
  skip,
}, () => {
  const root = join(tmpdir(), "kalamos-test");
  mkdirSync(root, { recursive: true });
  const repo = mkdtempSync(join(root, "privacy-"));
  const git = (...args) =>
    spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      {
        cwd: repo,
        encoding: "utf8",
      },
    );
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feature");
  writeFileSync(
    join(repo, "a.ts"),
    `export const a = "${MAC_HOME_FIXTURE}";\n`,
  );
  git("commit", "-q", "-am", "bad fixture");
  const scanner = join(process.cwd(), SCANNER);
  const bad = spawnSync(python, [scanner, "--diff", "main"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
  });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /a\.ts:1/);
  const clean = spawnSync(python, [scanner, "--diff", "feature"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
  });
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  rmSync(repo, { recursive: true, force: true });
});

function patternsBlock(path) {
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("PATTERNS = [");
  const end = text.indexOf("\n]\n", start);
  assert.ok(start >= 0 && end > start, `PATTERNS block not found in ${path}`);
  return text.slice(start, end);
}

test("vendored PATTERNS equal the maintainer's local pre-commit scanner", {
  skip: existsSync(LOCAL_SCANNER) ? false : "local scanner not installed (CI)",
}, () => {
  assert.equal(patternsBlock(SCANNER), patternsBlock(LOCAL_SCANNER));
});
