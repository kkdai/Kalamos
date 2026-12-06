/**
 * #187: Document template engine — variable substitution, slug generation,
 * `kalamos-filename` front-matter extraction, safe filename sanitization,
 * non-conflicting suffix suggestions, and post-front-matter cursor placement.
 */
import { isMarkdownFilePath } from "../platform";

export interface TemplateVariables {
  title: string;
  slug: string;
  date: string;
  datetime: string;
  year: string;
  month: string;
  day: string;
}

export interface RenderedTemplate {
  content: string;
  /** Sanitized target filename if `kalamos-filename` was set in front matter, else `null`. */
  filename: string | null;
  /** Character offset of the first body line after leading front matter (or 0). */
  cursorOffset: number;
  vars: TemplateVariables;
}

export interface ExtractedFrontMatterFilename {
  contentWithoutDirective: string;
  filenameTemplate: string | null;
}

const OPEN_FENCE_RE = /^---[ \t]*$/;
const CLOSE_FENCE_RE = /^(?:---|\.\.\.)[ \t]*$/;
const FILENAME_KEY_RE = /^kalamos-filename[ \t]*:(.*)$/;
const VAR_RE = /\{\{([a-z]+)\}\}/g;
const MAX_SLUG_CODEPOINTS = 80;
const WINDOWS_RESERVED_STEM_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/**
 * Generates a URL- and filesystem-safe slug from `rawTitle`.
 *
 * Strategy:
 * - Normalizes with NFKC (so fullwidth ASCII / spaces fold cleanly).
 * - Strips diacritics from Latin letters only (preserving CJK / Kana / Hangul intact).
 * - Retains Unicode letters (`\p{L}`) and digits (`\p{N}`), including Traditional /
 *   Simplified Chinese, replacing punctuation and whitespace runs with `-`.
 * - Truncates to 80 code points and falls back to `"untitled"` when nothing remains.
 */
export function slugifyTitle(rawTitle: string): string {
  const normalized = rawTitle
    .normalize("NFKC")
    // Strip combining accents on Latin characters without decomposing Hangul/Kana.
    .replace(/[\u00C0-\u024F\u1E00-\u1EFF]/g, (ch) =>
      ch.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
    )
    .toLowerCase();

  let slug = normalized
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

  if (slug.length > 0) {
    const cps = Array.from(slug);
    if (cps.length > MAX_SLUG_CODEPOINTS) {
      slug = cps.slice(0, MAX_SLUG_CODEPOINTS).join("").replace(/-+$/g, "");
    }
  }

  return slug || "untitled";
}

/** Builds local-time template variables from `rawTitle` and `now`. */
export function buildTemplateVariables(
  rawTitle: string,
  now: Date = new Date(),
): TemplateVariables {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const seconds = String(now.getSeconds()).padStart(2, "0");
  const date = `${year}-${month}-${day}`;
  const datetime = `${date}T${hours}:${minutes}:${seconds}`;
  const title = rawTitle.trim();
  const slug = slugifyTitle(title);
  return { title, slug, date, datetime, year, month, day };
}

/** Replaces known `{{var}}` placeholders; unknown placeholders remain untouched. */
export function substituteTemplateVariables(
  text: string,
  vars: TemplateVariables,
): string {
  return text.replace(VAR_RE, (match, key: string) => {
    if (Object.hasOwn(vars, key)) {
      return vars[key as keyof TemplateVariables];
    }
    return match;
  });
}

function parseYamlLineValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith('"')) {
    let out = "";
    let escaped = false;
    for (let i = 1; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (escaped) {
        if (ch === "n") out += "\n";
        else if (ch === "t") out += "\t";
        else out += ch;
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        return out.trim();
      } else {
        out += ch;
      }
    }
    return out.trim();
  }

  if (trimmed.startsWith("'")) {
    let out = "";
    for (let i = 1; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === "'") {
        if (trimmed[i + 1] === "'") {
          out += "'";
          i++;
        } else {
          return out.trim();
        }
      } else {
        out += ch;
      }
    }
    return out.trim();
  }

  // Unquoted YAML scalar: strip trailing ` # comment` if preceded by whitespace.
  return trimmed.replace(/[ \t]+#.*$/, "").trim();
}

/**
 * Extracts `kalamos-filename` from leading YAML front matter (if present) and
 * removes that directive line from the template content. Lines in the body
 * outside front matter are never modified.
 */
export function extractFrontMatterFilename(
  rawTemplate: string,
): ExtractedFrontMatterFilename {
  const hasBom = rawTemplate.startsWith("\uFEFF");
  const source = hasBom ? rawTemplate.slice(1) : rawTemplate;
  const segments = source.match(/[^\n]*\n|[^\n]+/g);
  if (!segments || segments.length < 2) {
    return { contentWithoutDirective: rawTemplate, filenameTemplate: null };
  }

  const stripEol = (s: string) => s.replace(/\r?\n$/, "");
  if (!OPEN_FENCE_RE.test(stripEol(segments[0]))) {
    return { contentWithoutDirective: rawTemplate, filenameTemplate: null };
  }

  let closeIndex = -1;
  for (let i = 1; i < segments.length; i++) {
    if (CLOSE_FENCE_RE.test(stripEol(segments[i]))) {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex < 0) {
    return { contentWithoutDirective: rawTemplate, filenameTemplate: null };
  }

  let filenameTemplate: string | null = null;
  let removedAny = false;
  const keptFmLines: string[] = [];

  for (let i = 1; i < closeIndex; i++) {
    const lineBody = stripEol(segments[i]);
    const match = FILENAME_KEY_RE.exec(lineBody);
    if (match) {
      removedAny = true;
      const parsed = parseYamlLineValue(match[1]);
      if (parsed && filenameTemplate === null) {
        filenameTemplate = parsed;
      }
    } else {
      keptFmLines.push(segments[i]);
    }
  }

  if (!removedAny) {
    return { contentWithoutDirective: rawTemplate, filenameTemplate: null };
  }

  const rest = segments.slice(closeIndex + 1);
  const fmIsNowEmpty = keptFmLines.every((l) => stripEol(l).trim() === "");

  let rebuilt: string;
  if (fmIsNowEmpty) {
    // Drop the now-empty front matter fences and leading blank separator lines.
    let bodyStart = 0;
    while (bodyStart < rest.length && stripEol(rest[bodyStart]).trim() === "") {
      bodyStart++;
    }
    rebuilt = rest.slice(bodyStart).join("");
  } else {
    rebuilt = [segments[0], ...keptFmLines, segments[closeIndex], ...rest].join(
      "",
    );
  }

  return {
    contentWithoutDirective: hasBom ? `\uFEFF${rebuilt}` : rebuilt,
    filenameTemplate,
  };
}

function replaceControlCharsWithHyphen(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code < 0x20 || code === 0x7f ? "-" : input[i];
  }
  return out;
}

/**
 * Sanitizes a resolved template filename into a safe single basename valid on
 * both macOS and Windows, ensuring a Markdown file extension.
 */
export function sanitizeTemplateFilename(raw: string): string {
  // Replace path separators, Windows-illegal chars, control chars, and `..`.
  let cleaned = replaceControlCharsWithHyphen(raw.replace(/\r?\n/g, " ").trim())
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[.\s-]+/, "")
    .replace(/[\s.]+$/, "");

  if (!cleaned) {
    return "untitled.md";
  }

  if (!isMarkdownFilePath(cleaned)) {
    cleaned = `${cleaned.replace(/-+$/, "") || "untitled"}.md`;
  }

  const dot = cleaned.lastIndexOf(".");
  const stem = dot > 0 ? cleaned.slice(0, dot) : cleaned;
  const ext = dot > 0 ? cleaned.slice(dot) : ".md";
  const safeStem = WINDOWS_RESERVED_STEM_RE.test(stem) ? `_${stem}` : stem;

  return `${safeStem}${ext}`;
}

/**
 * Computes the character offset of the first line after leading YAML front
 * matter (skipping blank separator lines right after the closing fence), or `0`
 * if the document has no front matter.
 */
export function cursorOffsetAfterFrontMatter(content: string): number {
  const offsetBase = content.startsWith("\uFEFF") ? 1 : 0;
  const source = offsetBase ? content.slice(1) : content;
  const segments = source.match(/[^\n]*\n|[^\n]+/g);
  if (!segments || segments.length < 2) return 0;

  const stripEol = (s: string) => s.replace(/\r?\n$/, "");
  if (!OPEN_FENCE_RE.test(stripEol(segments[0]))) return 0;

  let closeIndex = -1;
  let pos = segments[0].length;
  for (let i = 1; i < segments.length; i++) {
    pos += segments[i].length;
    if (CLOSE_FENCE_RE.test(stripEol(segments[i]))) {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex < 0) return 0;

  // Skip blank lines immediately separating front matter from the body.
  let idx = closeIndex + 1;
  while (idx < segments.length && stripEol(segments[idx]).trim() === "") {
    pos += segments[idx].length;
    idx++;
  }

  return Math.min(content.length, offsetBase + pos);
}

/** Renders a raw template string with the given title and timestamp. */
export function renderTemplate(
  rawTemplate: string,
  rawTitle: string,
  now: Date = new Date(),
): RenderedTemplate {
  const vars = buildTemplateVariables(rawTitle, now);
  const { contentWithoutDirective, filenameTemplate } =
    extractFrontMatterFilename(rawTemplate);
  const content = substituteTemplateVariables(contentWithoutDirective, vars);
  const filename = filenameTemplate
    ? sanitizeTemplateFilename(
        substituteTemplateVariables(filenameTemplate, vars),
      )
    : null;
  const cursorOffset = cursorOffsetAfterFrontMatter(content);
  return { content, filename, cursorOffset, vars };
}

/** Splits `"2026-12-06-post.md"` into `{ base: "2026-12-06-post", startNum: 2, ext: ".md" }`. */
function parseConflictStem(filename: string): {
  base: string;
  startNum: number;
  ext: string;
} {
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : ".md";
  const suffixMatch = /^(.*)-([2-9]|[1-9]\d+)$/.exec(stem);
  if (suffixMatch && suffixMatch[1].length > 0) {
    return {
      base: suffixMatch[1],
      startNum: Number(suffixMatch[2]) + 1,
      ext,
    };
  }
  return { base: stem, startNum: 2, ext };
}

/** Joins a slash-normalized directory path and a single filename. */
export function joinDirAndFilename(dir: string, filename: string): string {
  const base = dir.replace(/\/+$/, "");
  return base ? `${base}/${filename}` : filename;
}

/** Returns the parent directory of a slash-normalized path (or `""`). */
export function parentDirOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  if (slash < 0) return "";
  if (slash === 0) return "/";
  return filePath.slice(0, slash);
}

/** Returns the filename portion of a slash-normalized path. */
export function basenameOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(slash + 1) : filePath;
}

/**
 * Finds the first non-conflicting filename by appending `-2`, `-3`, … (or
 * incrementing an existing `-N` suffix).
 */
export async function findNonConflictingFilename(
  dir: string,
  filename: string,
  exists: (fullPath: string) => Promise<boolean>,
): Promise<string> {
  const { base, startNum, ext } = parseConflictStem(filename);
  for (let n = startNum; n < startNum + 1000; n++) {
    const candidate = `${base}-${n}${ext}`;
    if (!(await exists(joinDirAndFilename(dir, candidate)))) {
      return candidate;
    }
  }
  return `${base}-${Date.now()}${ext}`;
}
