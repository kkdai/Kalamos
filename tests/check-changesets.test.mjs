import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkChangelogText,
  checkChangesets,
  checkChangesetText,
} from "../scripts/check-changesets.mjs";

const TODAY = new Date("2026-12-12T00:00:00Z");

// Verbatim from commit 081c8c7 (.changeset/reopen-closed-tab.md): shipped in
// 0.12.0 without (#170); the number was added afterwards in #173.
const PAST_MISTAKE_170 = `---
"kalamos": minor
---

**重新開啟剛關閉的分頁（⇧⌘T）**：新增「檔案 > 重新開啟關閉的分頁」，以最後關閉最先重開的順序還原最近關閉的分頁。
`;

// 0.13.0's smart paste entry (#174) before #178 backfilled the number.
const PAST_MISTAKE_174 = `---
"kalamos": minor
---

**智慧貼上與貼上純文字**：從網頁、Google Docs、Word 或 GitHub 複製內容貼入時自動轉為乾淨的 Markdown。
`;

test("past mistakes: changesets without an issue number fail, naming the fix", () => {
  for (const [name, text] of [
    ["170", PAST_MISTAKE_170],
    ["174", PAST_MISTAKE_174],
  ]) {
    const problems = checkChangesetText(name, text, TODAY);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0], /（#123）/);
  }
});

test("the same changesets pass once the number is there", () => {
  const fixed = PAST_MISTAKE_170.replace("分頁。", "分頁（#170）。");
  assert.deepEqual(checkChangesetText("170", fixed, TODAY), []);
});

test("changesets reject several changes per file and wrong front matter", () => {
  const two = `---\n"kalamos": patch\n---\n\n**甲**：說明（#1）。\n**乙**：說明（#2）。\n`;
  assert.match(
    checkChangesetText("x", two, TODAY).join("\n"),
    /one change per/,
  );
  const unquoted = `---\nkalamos: patch\n---\n\n**甲**：說明（#1）\n`;
  assert.match(
    checkChangesetText("x", unquoted, TODAY).join("\n"),
    /patch\|minor/,
  );
  assert.match(
    checkChangesetText("x", `---\n"kalamos": patch\n---\n`, TODAY).join(),
    /empty/,
  );
});

test("exceptions need reason, expiry and a human approver", () => {
  const base = (c) =>
    `---\n"kalamos": patch\n---\n\n<!-- ${c} -->\n**甲**：說明\n`;
  const ok = `rule-exception(changeset-issue-ref): reason="no issue" expires=2027-01-01 approved-by="Dana Maintainer"`;
  assert.deepEqual(checkChangesetText("x", base(ok), TODAY), []);
  const empty = ok.replace('"Dana Maintainer"', '""');
  assert.match(
    checkChangesetText("x", base(empty), TODAY).join(),
    /human maintainer/,
  );
  const agent = ok.replace("Dana Maintainer", "Claude");
  assert.match(
    checkChangesetText("x", base(agent), TODAY).join(),
    /not a human/,
  );
  const expired = ok.replace("2027-01-01", "2026-01-01");
  assert.match(checkChangesetText("x", base(expired), TODAY).join(), /expired/);
});

test("CHANGELOG entries from 0.12.0 on need a number; older ones are exempt", () => {
  const log = `## 0.13.0\n\n- **智慧貼上**：說明\n\n## 0.11.0\n\n- **舊功能**：說明\n`;
  const problems = checkChangelogText(log);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /0\.13\.0/);
});

test("this repo's pending changesets and CHANGELOG pass", () => {
  assert.deepEqual(checkChangesets(".", TODAY), []);
});
