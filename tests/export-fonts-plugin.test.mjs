import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  createExportFontsPlugin,
  createStripFontsourceWoffPlugin,
  EXPORT_FONT_SPECS,
  generateExportFontsModule,
  parseFontsourceCss,
  stripFontsourceWoffCss,
  VIRTUAL_EXPORT_FONTS_ID,
} from "../scripts/export-fonts-plugin.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));

test("parseFontsourceCss extracts family, weight, style, woff2 specifier, and unicode-range", () => {
  const sample = `
/* source-serif-4-latin-400-normal */
@font-face {
  font-family: 'Source Serif 4';
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url(./files/source-serif-4-latin-400-normal.woff2) format('woff2'), url(./files/source-serif-4-latin-400-normal.woff) format('woff');
  unicode-range: U+0000-00FF,U+2000-206F;
}
`;
  const faces = parseFontsourceCss(sample, "@fontsource/source-serif-4");
  assert.equal(faces.length, 1);
  assert.deepEqual(faces[0], {
    family: "Source Serif 4",
    weight: 400,
    style: "normal",
    specifier:
      "@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2?url",
    file: "source-serif-4-latin-400-normal.woff2",
    unicodeRange: "U+0000-00FF,U+2000-206F",
  });
});

test("stripFontsourceWoffCss removes legacy .woff fallbacks while preserving .woff2", () => {
  const input =
    "src: url(./files/inter-latin-400-normal.woff2) format('woff2'), url(./files/inter-latin-400-normal.woff) format('woff');";
  const output = stripFontsourceWoffCss(input);
  assert.equal(
    output,
    "src: url(./files/inter-latin-400-normal.woff2) format('woff2');",
  );
});

test("createStripFontsourceWoffPlugin only transforms @fontsource CSS files", () => {
  const plugin = createStripFontsourceWoffPlugin();
  const sample =
    "src: url(./files/a.woff2) format('woff2'), url(./files/a.woff) format('woff');";

  assert.equal(plugin.enforce, "pre");
  assert.equal(plugin.transform(sample, "/repo/src/styles/editor.css"), null);
  assert.equal(
    plugin.transform(sample, "/repo/node_modules/@fontsource/inter/index.js"),
    null,
  );

  const transformed = plugin.transform(
    sample,
    "/repo/node_modules/@fontsource/inter/index.css",
  );
  assert.ok(transformed);
  assert.equal(transformed.code, "src: url(./files/a.woff2) format('woff2');");
});

test("generateExportFontsModule builds manifest for all 5 families (400/700 normal WOFF2 only)", () => {
  const code = generateExportFontsModule(rootDir);

  assert.match(code, /export const UNICODE_RANGES = \[/);
  assert.match(code, /export const EXPORT_FONT_FACES = \[/);

  for (const family of [
    "Source Serif 4",
    "Noto Serif TC",
    "Inter",
    "Noto Sans TC",
    "JetBrains Mono",
  ]) {
    assert.ok(
      code.includes(`family: ${JSON.stringify(family)}`),
      `expected manifest to include ${family}`,
    );
  }

  // Only WOFF2 assets for normal 400 / 700 weights (never legacy WOFF1 or italics).
  assert.ok(!code.includes('.woff?url"'), "must not import legacy .woff files");
  assert.ok(!code.includes('style: "italic"'), "must not include italic faces");
  const imports = [...code.matchAll(/^import u\d+ from "([^"]+)";$/gm)].map(
    (m) => m[1],
  );
  assert.equal(
    imports.length,
    355,
    `expected 355 normal 400/700 woff2 imports, got ${imports.length}`,
  );
  for (const spec of imports) {
    assert.match(
      spec,
      /^@fontsource\/[a-z0-9-]+\/files\/[^/]+-(?:400|700)-normal\.woff2\?url$/,
      `unexpected import specifier: ${spec}`,
    );
  }

  // Deduplication: Noto Serif TC 400/700 and Noto Sans TC 700 share identical 108 subset ranges.
  const rangesMatch = /export const UNICODE_RANGES = (\[[\s\S]*?\]);/.exec(
    code,
  );
  assert.ok(rangesMatch, "UNICODE_RANGES array must be present");
  const ranges = JSON.parse(rangesMatch[1]);
  assert.ok(
    ranges.length > 100 && ranges.length < 150,
    `expected deduplicated ranges (~127), got ${ranges.length}`,
  );
});

test("generateExportFontsModule throws on missing fontsource CSS", () => {
  const emptyDir = mkdtempSync(join(tmpdir(), "kalamos-fonts-plugin-"));
  try {
    assert.throws(
      () => generateExportFontsModule(emptyDir, EXPORT_FONT_SPECS.slice(0, 1)),
      /Missing fontsource CSS/,
    );
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("createExportFontsPlugin resolves and loads the virtual module id only", () => {
  const plugin = createExportFontsPlugin(rootDir);
  const resolved = plugin.resolveId(VIRTUAL_EXPORT_FONTS_ID);
  assert.ok(resolved, "must resolve virtual module id");
  assert.equal(plugin.resolveId("virtual:other"), null);

  const loaded = plugin.load(resolved);
  assert.equal(typeof loaded, "string");
  assert.ok(loaded.includes("EXPORT_FONT_FACES"));
  assert.equal(plugin.load("other"), null);
});

test("#160 src/main.ts imports 700.css for every bundled fontsource family without extra weights", () => {
  const mainTs = readFileSync(join(rootDir, "src/main.ts"), "utf8");
  const families = [...new Set(EXPORT_FONT_SPECS.map((s) => s.pkg))];

  for (const pkg of families) {
    assert.ok(
      mainTs.includes(`import "${pkg}";`) ||
        mainTs.includes(`import "${pkg}/400.css";`),
      `expected src/main.ts to import 400 weight for ${pkg}`,
    );
    assert.ok(
      mainTs.includes(`import "${pkg}/700.css";`),
      `expected src/main.ts to import 700.css for ${pkg}`,
    );
  }

  // Only 400 + 700 normal weights are shared with EXPORT_FONT_SPECS;
  // importing 600 or italic would bundle megabytes of extra WOFF2 files.
  assert.doesNotMatch(
    mainTs,
    /@fontsource\/[^"']+\/(?:[1235689]00|.*italic)\.css/,
    "src/main.ts must not import unbundled weights or italic fontsource CSS",
  );

  // Strip-woff pre-plugin must also strip legacy .woff URLs from 700.css imports.
  const plugin = createStripFontsourceWoffPlugin();
  const sample =
    "src: url(./files/noto-serif-tc-0-700-normal.woff2) format('woff2'), url(./files/noto-serif-tc-0-700-normal.woff) format('woff');";
  const transformed = plugin.transform(
    sample,
    "/repo/node_modules/@fontsource/noto-serif-tc/700.css",
  );
  assert.ok(transformed);
  assert.equal(
    transformed.code,
    "src: url(./files/noto-serif-tc-0-700-normal.woff2) format('woff2');",
  );
});
