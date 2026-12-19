#!/usr/bin/env node
// One-command runner for the save-safety TLA+ model.
//   node formal/save-safety/run.mjs            run every case (about 15 s)
//   node formal/save-safety/run.mjs --trace    also print the counterexample of each expected failure
//   node formal/save-safety/run.mjs <case>     run one case by name
// Needs Java 11+. tla2tools.jar is downloaded once to .tools/ (git-ignored) and its SHA-256 is checked.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const TLA_VERSION = "1.8.0";
const TLA_SHA256 =
  "f2f243b0a8207e164e7291ef14d0c1fae7be9c7ff00f3b613a72fc407ac4e22a";
const TLA_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar`;
const jar = join(root, ".tools", `tla2tools-${TLA_VERSION}.jar`);

const ALL = [
  "NoSilentOverwrite",
  "HistoryBeforeOverwrite",
  "NoAutosaveWhileConflict",
  "NoLostUnsavedEdit",
  "NoSpuriousExternalChange",
];
const OFF = {
  MaxId: 4,
  AllowRaceInWrite: false,
  AllowRecoveredStart: false,
  MutRecoveredNoBaseline: false,
  MutNoExpectedHash: false,
  MutNoPreRenameRecheck: false,
  MutNoHistory: false,
  MutNoSavingGuard: false,
  MutNoAutosaveGuard: false,
  MutNoDirtyRecheck: false,
};

// kind "pass": must hold. "mutant": a deliberately broken copy of the code, must fail on `inv`.
// "finding": the current code does break it (see SKILL.md), must fail on `inv` until the code is fixed.
const CASES = [
  { name: "base", kind: "pass", set: {}, inv: ALL },
  {
    name: "mutant-no-expected-hash",
    kind: "mutant",
    set: { MutNoExpectedHash: true },
    inv: ["NoSilentOverwrite"],
  },
  {
    name: "mutant-no-history-snapshot",
    kind: "mutant",
    set: { MutNoHistory: true },
    inv: ["HistoryBeforeOverwrite"],
  },
  {
    name: "mutant-no-saving-guard",
    kind: "mutant",
    set: { MutNoSavingGuard: true },
    inv: ["NoSpuriousExternalChange"],
  },
  {
    name: "mutant-no-autosave-guard",
    kind: "mutant",
    set: { MutNoAutosaveGuard: true },
    inv: ["NoAutosaveWhileConflict"],
  },
  {
    name: "mutant-no-dirty-recheck",
    kind: "mutant",
    set: { MutNoDirtyRecheck: true },
    inv: ["NoLostUnsavedEdit"],
  },
  {
    // #200: restoreRecovery carries the recovery entry's disk hash, so the first autosave is checked.
    name: "recovered-tab-checked-save",
    kind: "pass",
    set: { AllowRecoveredStart: true },
    inv: ALL,
  },
  {
    name: "mutant-recovered-tab-no-baseline",
    kind: "mutant",
    set: { AllowRecoveredStart: true, MutRecoveredNoBaseline: true },
    inv: ["NoSilentOverwrite"],
  },
  {
    name: "mutant-recovered-tab-no-baseline-history",
    kind: "mutant",
    set: { AllowRecoveredStart: true, MutRecoveredNoBaseline: true },
    inv: ["HistoryBeforeOverwrite"],
  },
  {
    // #201: save_file_checked re-verifies on-disk bytes right before fs::rename,
    // so external edits/deletes during temp-file I/O or history snapshot conflict.
    name: "rust-check-then-write-rechecked",
    kind: "pass",
    set: { AllowRaceInWrite: true },
    inv: ALL,
  },
  {
    name: "mutant-no-pre-rename-recheck",
    kind: "mutant",
    set: { AllowRaceInWrite: true, MutNoPreRenameRecheck: true },
    inv: ["NoSilentOverwrite"],
  },
];

function findJava() {
  const candidates = [
    process.env.JAVA,
    "java",
    "/opt/homebrew/opt/openjdk/bin/java",
    "/usr/local/opt/openjdk/bin/java",
  ].filter(Boolean);
  for (const c of candidates) {
    const r = spawnSync(c, ["-version"], { encoding: "utf8" });
    if (r.status === 0) return c;
  }
  console.error(
    "Java not found. Install it (macOS: brew install openjdk) or set JAVA=/path/to/java.",
  );
  process.exit(2);
}

async function ensureJar() {
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  if (existsSync(jar) && sha(readFileSync(jar)) === TLA_SHA256) return;
  mkdirSync(dirname(jar), { recursive: true });
  const res = await fetch(TLA_URL, { redirect: "follow" });
  if (!res.ok) throw new Error(`download failed: ${res.status} ${TLA_URL}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== TLA_SHA256)
    throw new Error(`tla2tools.jar SHA-256 mismatch (got ${sha(buf)})`);
  writeFileSync(jar, buf);
}

function cfgText(c) {
  const consts = { ...OFF, ...c.set };
  const lines = ["SPECIFICATION Spec", "CONSTANTS"];
  for (const [k, v] of Object.entries(consts))
    lines.push(`  ${k} = ${v === true ? "TRUE" : v === false ? "FALSE" : v}`);
  lines.push(
    "INVARIANTS",
    ...c.inv.map((i) => `  ${i}`),
    "CHECK_DEADLOCK FALSE",
  );
  return `${lines.join("\n")}\n`;
}

const args = process.argv.slice(2);
const showTrace = args.includes("--trace");
const only = args.filter((a) => !a.startsWith("--"));
const cases = only.length ? CASES.filter((c) => only.includes(c.name)) : CASES;
if (cases.length === 0) {
  console.error(
    `unknown case; choose from: ${CASES.map((c) => c.name).join(", ")}`,
  );
  process.exit(2);
}

const java = findJava();
await ensureJar();
const work = mkdtempSync(join(tmpdir(), "kalamos-tlc-"));
let bad = 0;
for (const c of cases) {
  const cfg = join(work, `${c.name}.cfg`);
  writeFileSync(cfg, cfgText(c));
  const t0 = Date.now();
  const r = spawnSync(
    java,
    [
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-nowarning",
      "-metadir",
      join(work, `m-${c.name}`),
      "-workers",
      "auto",
      "-config",
      cfg,
      join(here, "SaveSafety.tla"),
    ],
    { encoding: "utf8", cwd: here },
  );
  const out = `${r.stdout}${r.stderr}`;
  const violated = out.match(/Invariant (\w+) is violated/)?.[1] ?? null;
  const ok = out.includes("Model checking completed. No error has been found.");
  const states = out.match(/(\d+) distinct states found/)?.[1] ?? "?";
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  let verdict;
  if (c.kind === "pass")
    verdict = ok ? "PASS" : `FAIL (${violated ?? "tool error"})`;
  else
    verdict =
      violated && c.inv.includes(violated)
        ? `fails as expected on ${violated}`
        : ok
          ? "FAIL (should have been violated)"
          : `FAIL (${violated ?? "tool error"})`;
  const good =
    c.kind === "pass" ? ok : Boolean(violated && c.inv.includes(violated));
  if (!good) bad++;
  console.log(
    `${good ? "ok  " : "BAD "} ${c.name.padEnd(42)} ${c.kind.padEnd(8)} ${states.padStart(8)} states ${secs.padStart(5)}s  ${verdict}`,
  );
  if (!good && !violated) console.log(out.split("\n").slice(-20).join("\n"));
  if (showTrace && violated) {
    for (const l of out.split("\n"))
      if (/^State \d+:|^Error:/.test(l))
        console.log(
          `      ${l.replace(/ line \d+, col \d+ to line \d+, col \d+ of module SaveSafety/, "")}`,
        );
  }
}
rmSync(work, { recursive: true, force: true });
for (const f of ["SaveSafety_TTrace"]) void f;
process.exit(bad ? 1 : 0);
