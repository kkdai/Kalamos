// Validates pending .changeset/*.md files and the recent CHANGELOG.md.
// Every user-visible entry must name the issue (or PR) it belongs to, as
// `（#123）`. 0.12.0 (#169, #170) and 0.13.0 (#174) shipped without numbers.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { findException } from "./rule-exceptions.mjs";

const RULE = "changeset-issue-ref";
const ENTRY_FORMAT = /^\*\*[^*\n]+\*\*：\S/;
const ISSUE_REF = /（#\d+）。?\s*$/;
// Entries before this version were written before the rule existed.
const CHANGELOG_FIRST_CHECKED = [0, 12, 0];

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** @returns {string[]} problems for one changeset file's text. */
export function checkChangesetText(name, text, today = new Date()) {
  const problems = [];
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(
    text.replace(/\r\n/g, "\n"),
  );
  if (!m) return [`${name}: missing YAML front matter`];
  if (!/^"kalamos":\s*(patch|minor)\s*$/m.test(m[1])) {
    problems.push(
      `${name}: front matter must be "kalamos": patch|minor (quote "kalamos")`,
    );
  }
  const lines = m[2].split("\n");
  const body = lines
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("<!--"));
  if (body.length === 0) return [...problems, `${name}: empty changeset`];
  if (body.length > 1) {
    problems.push(
      `${name}: one change per changeset file (found ${body.length} lines); split it so CHANGELOG.md has no nested lists`,
    );
  }
  if (!ENTRY_FORMAT.test(body[0])) {
    problems.push(`${name}: summary must look like **標題**：說明（#編號）`);
  }
  if (!ISSUE_REF.test(body[0])) {
    const idx = lines.findIndex((l) => l.trim() === body[0]);
    const ex = findException(lines, idx, RULE, today);
    if (!ex) {
      problems.push(
        `${name}: summary must end with the issue number as （#123）. Use the issue this change closes (the PR number if there is no issue); the maintainer only adds the PR number afterwards`,
      );
    } else if (!ex.valid) problems.push(`${name}: ${ex.problem}`);
  }
  return problems;
}

/** @returns {string[]} problems for CHANGELOG.md entries from 0.12.0 on. */
export function checkChangelogText(text) {
  const problems = [];
  let version = null;
  for (const line of text.split(/\r?\n/)) {
    const h = /^## (\d+)\.(\d+)\.(\d+)/.exec(line);
    if (h) {
      version = [Number(h[1]), Number(h[2]), Number(h[3])];
      continue;
    }
    if (
      version &&
      compareVersions(version, CHANGELOG_FIRST_CHECKED) >= 0 &&
      line.startsWith("- ") &&
      !/（#\d+）/.test(line)
    ) {
      problems.push(
        `CHANGELOG.md ${version.join(".")}: entry without （#編號）: ${line.slice(0, 40)}…`,
      );
    }
  }
  return problems;
}

export function checkChangesets(root = ".", today = new Date()) {
  const dir = join(root, ".changeset");
  const problems = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".md") || f.toLowerCase() === "readme.md") continue;
    problems.push(
      ...checkChangesetText(
        `.changeset/${f}`,
        readFileSync(join(dir, f), "utf8"),
        today,
      ),
    );
  }
  problems.push(
    ...checkChangelogText(readFileSync(join(root, "CHANGELOG.md"), "utf8")),
  );
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = checkChangesets();
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) process.exit(1);
  console.log("changesets: ok");
}
