// Ratchet on the JavaScript loaded at startup (dist/index.html: the entry
// `index` chunk plus every modulepreload). #146 cut the main chunk to ~340 kB;
// by 0.15 it had crept back to ~455 kB because nothing checked.
//
// scripts/bundle-budget.json holds, per budget, the accepted size
// (`baselineBytes`) and how much growth is tolerated (`allowedGrowthBytes`,
// covers build noise across macOS/Windows). A deliberate increase must change
// `baselineBytes` AND add a `history` entry with the reason in the same PR;
// the check fails when the two disagree.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BUDGET_FILE = "scripts/bundle-budget.json";

/** `/assets/index-n3XTFTLa.js` -> "index" */
export function chunkName(href) {
  const file = href.split("/").pop() ?? href;
  return file.replace(/-[A-Za-z0-9_-]{8}\.js$/, "");
}

/** Startup chunk hrefs referenced by dist/index.html. */
export function startupChunks(indexHtml) {
  const hrefs = new Set();
  for (const m of indexHtml.matchAll(/<script[^>]*\ssrc="([^"]+\.js)"/g))
    hrefs.add(m[1]);
  for (const m of indexHtml.matchAll(
    /<link[^>]*rel="modulepreload"[^>]*\shref="([^"]+\.js)"/g,
  ))
    hrefs.add(m[1]);
  return [...hrefs];
}

/**
 * @param {{ [name: string]: number }} sizes bytes by chunk name, plus `startupTotal`
 * @param {{ budgets: Record<string, { baselineBytes: number, allowedGrowthBytes: number, history: { bytes: number, reason: string }[] }> }} budget
 */
export function checkBudget(sizes, budget) {
  const problems = [];
  const notes = [];
  for (const [name, b] of Object.entries(budget.budgets)) {
    const last = b.history.at(-1);
    if (!last?.reason?.trim() || last.bytes !== b.baselineBytes) {
      problems.push(
        `${BUDGET_FILE}: "${name}" baselineBytes (${b.baselineBytes}) must equal the last history entry's bytes (${last?.bytes}) and that entry needs a reason. When raising the budget on purpose, add a history entry explaining why`,
      );
    }
    const size = sizes[name];
    if (size === undefined) {
      problems.push(
        `startup chunk "${name}" not found in dist/index.html; update ${BUDGET_FILE} if it was renamed`,
      );
      continue;
    }
    const limit = b.baselineBytes + b.allowedGrowthBytes;
    if (size > limit) {
      problems.push(
        `startup chunk "${name}" is ${size} bytes, over its budget of ${limit} (${b.baselineBytes} + ${b.allowedGrowthBytes}). Load the new code lazily with import() (see src/ for MathJax/Mermaid) — or, if the growth is intended, raise baselineBytes in ${BUDGET_FILE} and add a history entry saying why`,
      );
    } else if (size < b.baselineBytes - b.allowedGrowthBytes) {
      notes.push(
        `"${name}" shrank to ${size}: lower baselineBytes in ${BUDGET_FILE} to keep the win`,
      );
    }
  }
  return { problems, notes };
}

export function measureDist(distDir = "dist") {
  const html = readFileSync(join(distDir, "index.html"), "utf8");
  const sizes = {};
  let total = 0;
  for (const href of startupChunks(html)) {
    const bytes = statSync(join(distDir, href.replace(/^\//, ""))).size;
    sizes[chunkName(href)] = bytes;
    total += bytes;
  }
  sizes.startupTotal = total;
  return sizes;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    readdirSync("dist");
  } catch {
    console.error("✗ dist/ not found: run `npm run build` first");
    process.exit(1);
  }
  const budget = JSON.parse(readFileSync(BUDGET_FILE, "utf8"));
  const sizes = measureDist();
  const { problems, notes } = checkBudget(sizes, budget);
  for (const [name, bytes] of Object.entries(sizes))
    console.log(`  ${name}: ${bytes} bytes`);
  for (const n of notes) console.log(`ℹ ${n}`);
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) process.exit(1);
  console.log("bundle budget: ok");
}
