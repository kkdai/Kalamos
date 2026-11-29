/**
 * #157: Embed built-in `@fontsource/*` WOFF2 font subsets into exported HTML
 * (for both PDF export and standalone HTML) as `data:font/woff2;base64,...`
 * `@font-face` rules.
 *
 * Uses regular (400) and real bold (700) weights (no italics: synthetic italic
 * renders cleanly in PDFs, whereas macOS WebKit synthetic bold stamps glyphs 4x
 * into the PDF text layer, breaking copy/search and multi-page PDF bookmarks).
 *
 * Only subsets whose `unicode-range` actually intersects the characters used
 * in each typographic slot (body 400/700, headings 700, code 400/700) are
 * included. Secondary CJK fonts (Noto Serif TC, Noto Sans TC) are only matched
 * against code points not already covered by the primary Latin font (Source
 * Serif 4, Inter), so pure-English documents carry zero CJK subsets.
 *
 * This module is loaded lazily by `buildExportHtml` so neither app startup nor
 * Copy as Rich Text pulls in the font manifest.
 */
import {
  EXPORT_FONT_FACES,
  UNICODE_RANGES,
  type VirtualExportFontFace,
} from "virtual:kalamos-export-fonts";

export type FontSlot = "body" | "heading" | "code";
export type FontStyle = "normal" | "italic";
export type FontWeight = 400 | 700;

export interface ExportFontFace {
  readonly family: string;
  readonly weight: number;
  readonly style: FontStyle;
  readonly unicodeRange: string;
  readonly url: string;
}

export type CodePointRange = readonly [start: number, end: number];

export type FontDataUriLoader = (url: string) => Promise<string | null>;

export interface BuildEmbeddedFontCssOptions {
  /** Override the font face manifest (primarily for unit tests). */
  faces?: readonly ExportFontFace[];
  /** Override how a WOFF2 asset URL is turned into a `data:font/woff2;base64,…` URI. */
  loadFontDataUri?: FontDataUriLoader;
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const BASIC_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

const parsedRangeCache = new Map<string, readonly CodePointRange[]>();
const dataUriCache = new Map<string, string>();

let entityDecoderEl: HTMLTextAreaElement | null = null;

/**
 * Parse a CSS `unicode-range` descriptor (e.g. `U+0000-00FF, U+4??, U+3002`)
 * into sorted, merged `[start, end]` inclusive code-point intervals.
 */
export function parseUnicodeRange(rangeStr: string): readonly CodePointRange[] {
  const cached = parsedRangeCache.get(rangeStr);
  if (cached) return cached;

  const raw: Array<[number, number]> = [];
  for (const token of rangeStr.split(",")) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const body = trimmed.replace(/^U\+/i, "");
    if (!body) continue;

    if (body.includes("-")) {
      const [loHex, hiHex] = body.split("-");
      const lo = Number.parseInt(loHex, 16);
      const hi = Number.parseInt(hiHex, 16);
      if (Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi) {
        raw.push([lo, hi]);
      }
    } else if (body.includes("?")) {
      const lo = Number.parseInt(body.replace(/\?/g, "0"), 16);
      const hi = Number.parseInt(body.replace(/\?/g, "F"), 16);
      if (Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi) {
        raw.push([lo, hi]);
      }
    } else {
      const cp = Number.parseInt(body, 16);
      if (Number.isFinite(cp)) {
        raw.push([cp, cp]);
      }
    }
  }

  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [lo, hi] of raw) {
    const prev = merged[merged.length - 1];
    if (prev && lo <= prev[1] + 1) {
      if (hi > prev[1]) prev[1] = hi;
    } else {
      merged.push([lo, hi]);
    }
  }

  parsedRangeCache.set(rangeStr, merged);
  return merged;
}

/** Binary-search whether `codePoint` falls in a sorted, merged range list. */
export function codePointInRanges(
  codePoint: number,
  ranges: readonly CodePointRange[],
): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const [start, end] = ranges[mid];
    if (codePoint < start) {
      hi = mid - 1;
    } else if (codePoint > end) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

function decodeHtmlEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
    (match, body: string) => {
      if (body.startsWith("#x") || body.startsWith("#X")) {
        const cp = Number.parseInt(body.slice(2), 16);
        if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (body.startsWith("#")) {
        const cp = Number.parseInt(body.slice(1), 10);
        if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      const basic = BASIC_ENTITIES[body.toLowerCase()];
      if (basic !== undefined) return basic;
      if (typeof document !== "undefined") {
        if (!entityDecoderEl) {
          entityDecoderEl = document.createElement("textarea");
        }
        entityDecoderEl.innerHTML = match;
        return entityDecoderEl.value;
      }
      return match;
    },
  );
}

interface StyleFrame {
  tag: string;
  slot: FontSlot;
  weight: FontWeight;
}

export interface FontUsageBucket {
  slot: FontSlot;
  weight: FontWeight;
  codePoints: Set<number>;
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const CLASS_ATTR_RE = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

function extractClasses(attrs: string): string[] {
  const match = CLASS_ATTR_RE.exec(attrs);
  const value = match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  return value ? value.trim().split(/\s+/) : [];
}

/**
 * Scan the rendered HTML body (from `renderMarkdownBody`) and collect the set
 * of non-whitespace Unicode code points rendered under each `(slot, weight)`
 * bucket (`body:400`, `body:700`, `heading:700`, `code:400`, `code:700`).
 *
 * Inline `<svg>` subtrees (MathJax formulas, Mermaid diagrams) are skipped
 * because MathJax renders paths and diagrams use their own system-font theme.
 */
export function collectExportFontUsage(
  bodyHtml: string,
): Map<string, FontUsageBucket> {
  const buckets = new Map<string, FontUsageBucket>();
  const stack: StyleFrame[] = [{ tag: "", slot: "body", weight: 400 }];
  let svgDepth = 0;

  const recordText = (raw: string) => {
    if (svgDepth > 0 || !raw) return;
    const text = decodeHtmlEntities(raw);
    const top = stack[stack.length - 1];
    const key = `${top.slot}:${top.weight}`;
    let bucket = buckets.get(key);
    for (const ch of text) {
      if (/\s/.test(ch)) continue;
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      if (!bucket) {
        bucket = {
          slot: top.slot,
          weight: top.weight,
          codePoints: new Set<number>(),
        };
        buckets.set(key, bucket);
      }
      bucket.codePoints.add(cp);
    }
  };

  let cursor = 0;
  TAG_RE.lastIndex = 0;
  for (
    let match = TAG_RE.exec(bodyHtml);
    match !== null;
    match = TAG_RE.exec(bodyHtml)
  ) {
    if (match.index > cursor) {
      recordText(bodyHtml.slice(cursor, match.index));
    }
    cursor = match.index + match[0].length;

    const isClose = match[1] === "/";
    const tag = match[2].toLowerCase();
    const attrs = match[3] ?? "";
    const isSelfClosing = /\/\s*$/.test(attrs) || VOID_TAGS.has(tag);

    if (tag === "svg") {
      if (isClose) {
        if (svgDepth > 0) svgDepth--;
      } else if (!isSelfClosing) {
        svgDepth++;
      }
      continue;
    }
    if (svgDepth > 0) continue;

    if (isClose) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (isSelfClosing) continue;

    const parent = stack[stack.length - 1];
    let slot = parent.slot;
    let weight: FontWeight = parent.weight;

    if (HEADING_TAGS.has(tag)) {
      slot = "heading";
      weight = 700;
    } else if (tag === "code" || tag === "pre") {
      slot = "code";
    } else if (tag === "strong" || tag === "b" || tag === "th") {
      weight = 700;
    }

    if (attrs.includes("class")) {
      const classes = extractClasses(attrs);
      // `.k-tok-keyword` uses `font-weight: 600`; CSS Fonts 4 maps 600 to 700
      // when 400 and 700 are available, avoiding WebKit synthetic bold.
      if (classes.includes("k-tok-keyword")) weight = 700;
    }

    stack.push({ tag, slot, weight });
  }

  if (cursor < bodyHtml.length) {
    recordText(bodyHtml.slice(cursor));
  }

  return buckets;
}

interface FaceQuery {
  family: string;
  weight: FontWeight;
}

function queriesForBucket(bucket: FontUsageBucket): {
  primary: FaceQuery;
  secondary?: FaceQuery;
} {
  if (bucket.slot === "heading") {
    return {
      primary: { family: "Inter", weight: 700 },
      secondary: { family: "Noto Sans TC", weight: 700 },
    };
  }
  if (bucket.slot === "code") {
    return {
      primary: { family: "JetBrains Mono", weight: bucket.weight },
    };
  }
  return {
    primary: { family: "Source Serif 4", weight: bucket.weight },
    secondary: { family: "Noto Serif TC", weight: bucket.weight },
  };
}

let defaultManifest: readonly ExportFontFace[] | null = null;

/** Return the built-in export font manifest generated by `export-fonts-plugin`. */
export function getDefaultExportFontFaces(): readonly ExportFontFace[] {
  if (!defaultManifest) {
    defaultManifest = EXPORT_FONT_FACES.map(
      (entry: VirtualExportFontFace): ExportFontFace => ({
        family: entry.family,
        weight: entry.weight,
        style: entry.style,
        unicodeRange: UNICODE_RANGES[entry.rangeIndex],
        url: entry.url,
      }),
    );
  }
  return defaultManifest;
}

function faceGroupKey(family: string, weight: number): string {
  return `${family}\0${weight}`;
}

/**
 * Select the minimal list of `@font-face` subsets needed to render `bodyHtml`.
 *
 * Output order follows `faces` order so generated CSS is deterministic.
 */
export function selectExportFontFaces(
  bodyHtml: string,
  faces: readonly ExportFontFace[] = getDefaultExportFontFaces(),
): ExportFontFace[] {
  const buckets = collectExportFontUsage(bodyHtml);
  if (buckets.size === 0 || faces.length === 0) return [];

  const byGroup = new Map<
    string,
    Array<{
      index: number;
      face: ExportFontFace;
      ranges: readonly CodePointRange[];
    }>
  >();
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    const key = faceGroupKey(face.family, face.weight);
    const list = byGroup.get(key);
    const item = {
      index: i,
      face,
      ranges: parseUnicodeRange(face.unicodeRange),
    };
    if (list) list.push(item);
    else byGroup.set(key, [item]);
  }

  const selectedIndices = new Set<number>();

  for (const bucket of buckets.values()) {
    const { primary, secondary } = queriesForBucket(bucket);
    const primaryGroup =
      byGroup.get(faceGroupKey(primary.family, primary.weight)) ?? [];

    const uncovered = new Set<number>();
    for (const cp of bucket.codePoints) {
      let coveredByPrimary = false;
      for (const item of primaryGroup) {
        if (codePointInRanges(cp, item.ranges)) {
          selectedIndices.add(item.index);
          coveredByPrimary = true;
        }
      }
      if (!coveredByPrimary) {
        uncovered.add(cp);
      }
    }

    if (secondary && uncovered.size > 0) {
      const secondaryGroup =
        byGroup.get(faceGroupKey(secondary.family, secondary.weight)) ?? [];
      for (const cp of uncovered) {
        for (const item of secondaryGroup) {
          if (codePointInRanges(cp, item.ranges)) {
            selectedIndices.add(item.index);
          }
        }
      }
    }
  }

  return [...selectedIndices]
    .sort((a, b) => a - b)
    .map((index) => faces[index]);
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(chunks.join(""));
}

function normalizeWoff2DataUri(dataUri: string): string {
  const comma = dataUri.indexOf(",");
  if (comma < 0) return dataUri;
  const header = dataUri.slice(0, comma);
  if (/^data:font\/woff2;base64$/i.test(header)) return dataUri;
  if (/;base64$/i.test(header)) {
    return `data:font/woff2;base64${dataUri.slice(comma)}`;
  }
  return dataUri;
}

/** Load a `.woff2` asset URL as a `data:font/woff2;base64,…` URI (cached in memory). */
export async function loadWoff2DataUri(url: string): Promise<string | null> {
  if (url.startsWith("data:")) {
    return normalizeWoff2DataUri(url);
  }
  const cached = dataUriCache.get(url);
  if (cached) return cached;
  if (typeof fetch !== "function") return null;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) return null;
    const dataUri = `data:font/woff2;base64,${bytesToBase64(new Uint8Array(buf))}`;
    dataUriCache.set(url, dataUri);
    return dataUri;
  } catch {
    return null;
  }
}

/** Clear the in-memory font data-URI cache (for tests). */
export function clearEmbeddedFontCache(): void {
  dataUriCache.clear();
}

/**
 * Build the `@font-face` CSS block embedding only the WOFF2 font subsets
 * actually needed by `bodyHtml`.
 */
export async function buildEmbeddedFontCss(
  bodyHtml: string,
  options?: BuildEmbeddedFontCssOptions,
): Promise<string> {
  const selected = selectExportFontFaces(bodyHtml, options?.faces);
  if (selected.length === 0) return "";

  const loader = options?.loadFontDataUri ?? loadWoff2DataUri;
  const loaded = await Promise.all(
    selected.map(async (face) => ({
      face,
      dataUri: await loader(face.url),
    })),
  );

  const rules: string[] = [];
  for (const { face, dataUri } of loaded) {
    if (!dataUri) continue;
    rules.push(
      `@font-face {\n` +
        `  font-family: ${JSON.stringify(face.family)};\n` +
        `  font-style: ${face.style};\n` +
        `  font-weight: ${face.weight};\n` +
        `  font-display: block;\n` +
        `  src: url(${JSON.stringify(dataUri)}) format("woff2");\n` +
        `  unicode-range: ${face.unicodeRange};\n` +
        `}`,
    );
  }

  return rules.join("\n");
}
