import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  checkBudget,
  chunkName,
  startupChunks,
} from "../scripts/check-bundle-size.mjs";

const budget = JSON.parse(readFileSync("scripts/bundle-budget.json", "utf8"));

test("chunk names drop the content hash", () => {
  assert.equal(chunkName("/assets/index-n3XTFTLa.js"), "index");
  assert.equal(chunkName("/assets/markdown-lang-J9XZC0k_.js"), "markdown-lang");
});

test("startup chunks come from the entry script and modulepreload links", () => {
  const html = `<script type="module" crossorigin src="/assets/index-n3XTFTLa.js"></script>
<link rel="modulepreload" crossorigin href="/assets/codemirror-Cr_Fg_tK.js">
<link rel="stylesheet" href="/assets/index-abc.css">`;
  assert.deepEqual(startupChunks(html), [
    "/assets/index-n3XTFTLa.js",
    "/assets/codemirror-Cr_Fg_tK.js",
  ]);
});

test("past mistake (#146 -> 0.15): the main chunk creeping from ~340 kB to ~455 kB fails", () => {
  // The #146 budget, applied to the size 0.15.2 actually shipped.
  const after146 = structuredClone(budget);
  after146.budgets.index = {
    baselineBytes: 340_000,
    allowedGrowthBytes: 8192,
    history: [{ bytes: 340_000, reason: "after #146" }],
  };
  const { problems } = checkBudget(
    { index: 464_734, startupTotal: 913_972 },
    after146,
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /import\(\)/);
});

test("current size passes; tolerated build noise passes; real growth fails", () => {
  const at = (index, total) =>
    checkBudget({ index, startupTotal: total }, budget).problems;
  // Read the current baselines so raising them (with a history reason) does
  // not require editing this test.
  const idx = budget.budgets.index.baselineBytes;
  const total = budget.budgets.startupTotal.baselineBytes;
  assert.deepEqual(at(idx, total), []);
  assert.deepEqual(at(idx + 2_000, total + 2_000), []);
  assert.equal(at(idx + 9_000, total + 9_000).length, 1);
});

test("raising a baseline without a history reason fails", () => {
  const raised = structuredClone(budget);
  raised.budgets.index.baselineBytes += 50_000;
  const { problems } = checkBudget(
    { index: 464_734, startupTotal: 913_972 },
    raised,
  );
  assert.match(problems.join(), /history entry/);
});

test("a shrink is reported so the baseline can be lowered", () => {
  const { problems, notes } = checkBudget(
    { index: 300_000, startupTotal: 913_972 },
    budget,
  );
  assert.deepEqual(problems, []);
  assert.match(notes[0], /lower baselineBytes/);
});
