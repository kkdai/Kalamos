import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const VIRTUAL_EXPORT_FONTS_ID = "virtual:kalamos-export-fonts";
const RESOLVED_VIRTUAL_EXPORT_FONTS_ID = `\0${VIRTUAL_EXPORT_FONTS_ID}`;

/**
 * Fontsource CSS files included in the export font manifest.
 *
 * Includes regular (400) and real bold (700) WOFF2 weights (no italics:
 * browser-synthesized italics render cleanly in macOS/Windows PDFs, whereas
 * WebKit synthetic bold stamps glyph runs 4x into the PDF text layer, breaking
 * copy/search and multi-page PDF bookmarks):
 * - Body (`.k-export`): Source Serif 4 (400/700) + Noto Serif TC (400/700)
 * - Headings (`h1`–`h6`, UA bold 700): Inter (700) + Noto Sans TC (700)
 * - Code (`code`/`pre`, keywords 600→700, bold code 700): JetBrains Mono (400/700)
 */
export const EXPORT_FONT_SPECS = [
  { pkg: "@fontsource/source-serif-4", css: "400.css" },
  { pkg: "@fontsource/source-serif-4", css: "700.css" },
  { pkg: "@fontsource/noto-serif-tc", css: "400.css" },
  { pkg: "@fontsource/noto-serif-tc", css: "700.css" },
  { pkg: "@fontsource/inter", css: "700.css" },
  { pkg: "@fontsource/noto-sans-tc", css: "700.css" },
  { pkg: "@fontsource/jetbrains-mono", css: "400.css" },
  { pkg: "@fontsource/jetbrains-mono", css: "700.css" },
];

const FONT_FACE_BLOCK_RE = /@font-face\s*\{([^}]+)\}/g;
const FAMILY_RE = /font-family:\s*['"]([^'"]+)['"]/;
const WEIGHT_RE = /font-weight:\s*(\d+)/;
const STYLE_RE = /font-style:\s*(normal|italic|oblique)/;
const WOFF2_FILE_RE = /url\(['"]?\.\/files\/([^)'"]+\.woff2)['"]?\)/;
const UNICODE_RANGE_RE = /unicode-range:\s*([^;]+);/;
const LEGACY_WOFF_SRC_RE =
  /,\s*url\(['"]?[^)'"]+\.woff['"]?\)\s*format\(['"]woff['"]\)/g;

/**
 * Remove legacy `.woff` fallback URLs from `@fontsource/*` CSS so Vite only
 * bundles `.woff2` assets (both macOS WKWebView and Windows WebView2 support
 * WOFF2 natively).
 *
 * @param {string} cssText Raw `@fontsource/*` stylesheet text.
 */
export function stripFontsourceWoffCss(cssText) {
  return cssText.replace(LEGACY_WOFF_SRC_RE, "");
}

/**
 * Vite pre-plugin that strips legacy `.woff` URLs from `@fontsource/*` CSS
 * before Vite's CSS asset pipeline resolves them, keeping `dist/` free of
 * unused WOFF1 files (~7.1 MB saved).
 */
export function createStripFontsourceWoffPlugin() {
  return {
    name: "kalamos-strip-fontsource-woff",
    enforce: "pre",
    transform(code, id) {
      const cleanId = id.split("?")[0].replace(/\\/g, "/");
      if (
        !cleanId.includes("/node_modules/@fontsource/") ||
        !cleanId.endsWith(".css")
      ) {
        return null;
      }
      const stripped = stripFontsourceWoffCss(code);
      if (stripped === code) return null;
      return { code: stripped, map: null };
    },
  };
}

/**
 * Parse `@font-face` entries from a single `@fontsource/*` stylesheet.
 *
 * @param {string} cssText Raw CSS contents.
 * @param {string} pkg Package specifier (e.g. `@fontsource/source-serif-4`).
 * @param {string} [sourceLabel] Label for error messages.
 */
export function parseFontsourceCss(cssText, pkg, sourceLabel = pkg) {
  const faces = [];
  for (const match of cssText.matchAll(FONT_FACE_BLOCK_RE)) {
    const body = match[1];
    const family = FAMILY_RE.exec(body)?.[1];
    const weightStr = WEIGHT_RE.exec(body)?.[1];
    const style = STYLE_RE.exec(body)?.[1];
    const file = WOFF2_FILE_RE.exec(body)?.[1];
    const unicodeRange = UNICODE_RANGE_RE.exec(body)?.[1]?.trim();

    if (!family || !weightStr || !style || !file || !unicodeRange) {
      throw new Error(
        `[kalamos-export-fonts] Failed to parse @font-face block in ${sourceLabel}`,
      );
    }

    faces.push({
      family,
      weight: Number.parseInt(weightStr, 10),
      style,
      specifier: `${pkg}/files/${file}?url`,
      file,
      unicodeRange,
    });
  }
  return faces;
}

/**
 * Build the JS source of `virtual:kalamos-export-fonts`, deduplicating shared
 * `unicode-range` strings (Noto Serif TC 400/700 and Noto Sans TC 700 share
 * identical 108-subset ranges) and importing each `.woff2` via `?url`.
 *
 * @param {string} rootDir Project root containing `node_modules`.
 * @param {ReadonlyArray<{ pkg: string, css: string }>} specs Fontsource specs.
 */
export function generateExportFontsModule(rootDir, specs = EXPORT_FONT_SPECS) {
  const rangeIndexByText = new Map();
  const unicodeRanges = [];
  const entries = [];

  for (const spec of specs) {
    const pkgDir = resolve(rootDir, "node_modules", spec.pkg);
    const cssPath = resolve(pkgDir, spec.css);
    if (!existsSync(cssPath)) {
      throw new Error(
        `[kalamos-export-fonts] Missing fontsource CSS: ${spec.pkg}/${spec.css}`,
      );
    }
    const cssText = readFileSync(cssPath, "utf8");
    const parsed = parseFontsourceCss(
      cssText,
      spec.pkg,
      `${spec.pkg}/${spec.css}`,
    );
    if (parsed.length === 0) {
      throw new Error(
        `[kalamos-export-fonts] No @font-face rules found in ${spec.pkg}/${spec.css}`,
      );
    }
    for (const face of parsed) {
      const filePath = resolve(pkgDir, "files", face.file);
      if (!existsSync(filePath)) {
        throw new Error(
          `[kalamos-export-fonts] Missing woff2 file: ${spec.pkg}/files/${face.file}`,
        );
      }
      let rangeIndex = rangeIndexByText.get(face.unicodeRange);
      if (rangeIndex === undefined) {
        rangeIndex = unicodeRanges.length;
        rangeIndexByText.set(face.unicodeRange, rangeIndex);
        unicodeRanges.push(face.unicodeRange);
      }
      entries.push({
        family: face.family,
        weight: face.weight,
        style: face.style,
        rangeIndex,
        specifier: face.specifier,
      });
    }
  }

  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    lines.push(`import u${i} from ${JSON.stringify(entries[i].specifier)};`);
  }
  lines.push(`export const UNICODE_RANGES = ${JSON.stringify(unicodeRanges)};`);
  lines.push("export const EXPORT_FONT_FACES = [");
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    lines.push(
      `  { family: ${JSON.stringify(e.family)}, weight: ${e.weight}, style: ${JSON.stringify(e.style)}, rangeIndex: ${e.rangeIndex}, url: u${i} },`,
    );
  }
  lines.push("];");
  return `${lines.join("\n")}\n`;
}

/**
 * Vite plugin exposing `virtual:kalamos-export-fonts` (lazy-loaded only when
 * building export HTML for PDF/HTML output; never imported by startup code or
 * Copy as Rich Text).
 *
 * @param {string} rootDir Project root containing `node_modules`.
 */
export function createExportFontsPlugin(rootDir) {
  let cachedCode = null;
  return {
    name: "kalamos-export-fonts",
    resolveId(id) {
      if (id === VIRTUAL_EXPORT_FONTS_ID) {
        return RESOLVED_VIRTUAL_EXPORT_FONTS_ID;
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_EXPORT_FONTS_ID) {
        if (cachedCode === null) {
          cachedCode = generateExportFontsModule(rootDir);
        }
        return cachedCode;
      }
      return null;
    },
  };
}
