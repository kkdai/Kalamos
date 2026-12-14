/**
 * #216: rewrite the relative links of a Markdown text after a file or folder
 * was renamed or moved.
 *
 * Parsing and resolution are shared with link navigation and broken-link
 * detection (`classifyMarkdownLink`, `resolveRelativeMarkdownPath`,
 * `resolveImageSrc`), so a link is "affected" exactly when those would resolve
 * it to the moved path. Code blocks and inline code never contain `Link`,
 * `Image` or `LinkReference` nodes, so they are left alone.
 *
 * Not handled, on purpose: external URLs (not files), absolute paths (`/x.md`,
 * `C:/x.md`, `file://`; they do not depend on where the note lives and an
 * image-root-relative `/x.png` would need the setting), and `<img src>` HTML.
 */
import { isDrivePath } from "../platform";
import { resolveImageSrc } from "./images";
import {
  computeRelativePath,
  encodeMarkdownLinkPath,
  isSameFilePath,
  normalizeSlashPath,
} from "./link-autocomplete";
import { resolveRelativeMarkdownPath } from "./lists";
import { classifyMarkdownLink } from "./live-preview";
import { createMarkdownSupport } from "./markdown-lang";

/** A rename or move of one file or one folder, both paths `/`-separated. */
export interface PathMove {
  from: string;
  to: string;
}

export interface LinkEdit {
  /** Range of the destination in the text (`<...>` included). */
  from: number;
  to: number;
  insert: string;
  oldDest: string;
  newDest: string;
  /** 1-based line of the link. */
  line: number;
}

function isUnderDir(path: string, dir: string): boolean {
  return (
    path.length > dir.length &&
    path[dir.length] === "/" &&
    isSameFilePath(path.slice(0, dir.length), dir)
  );
}

/** Where `path` is after the move, or null when the move does not touch it. */
export function mapMovedPath(path: string, move: PathMove): string | null {
  const p = normalizeSlashPath(path);
  const from = normalizeSlashPath(move.from);
  const to = normalizeSlashPath(move.to);
  if (isSameFilePath(p, from)) return to;
  if (isUnderDir(p, from)) return `${to}${p.slice(from.length)}`;
  return null;
}

/** Where `path` was before the move (inverse of `mapMovedPath`). */
export function unmapMovedPath(path: string, move: PathMove): string | null {
  return mapMovedPath(path, { from: move.to, to: move.from });
}

let parser: ReturnType<typeof createMarkdownSupport>["language"]["parser"];

function parse(text: string) {
  parser ??= createMarkdownSupport().language.parser;
  return parser.parse(text);
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg)$/i;

function unwrapAngle(raw: string): string {
  const t = raw.trim();
  return t.startsWith("<") && t.endsWith(">") ? t.slice(1, -1).trim() : t;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The local file a link destination points to from `docPath`, or null. */
export function resolveLocalLinkTarget(
  raw: string,
  docPath: string,
): string | null {
  const url = unwrapAngle(raw);
  if (!url || url.startsWith("#")) return null;
  if (SCHEME_RE.test(url) || isDrivePath(url)) return null;
  const decoded = safeDecode(url.replace(/[?#].*$/, "")).replace(/\\/g, "/");
  if (decoded.startsWith("/") || isDrivePath(decoded)) return null;

  const classified = classifyMarkdownLink(raw);
  if (classified.kind === "relative-markdown") {
    return normalizeSlashPath(
      resolveRelativeMarkdownPath(docPath, classified.pathPart),
    );
  }
  if (classified.kind === "other" && IMAGE_EXT_RE.test(decoded)) {
    const resolved = resolveImageSrc(raw, docPath, (p) => p, null);
    if (resolved.kind === "local") return normalizeSlashPath(resolved.path);
  }
  return null;
}

/** Builds the new destination text, keeping the original style (#216). */
function formatDestination(raw: string, relPath: string): string {
  const angle = raw.trim().startsWith("<") && raw.trim().endsWith(">");
  const url = unwrapAngle(raw);
  const hashIndex = url.indexOf("#");
  const fragment = hashIndex >= 0 ? url.slice(hashIndex) : "";
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = beforeHash.indexOf("?");
  const query = queryIndex >= 0 ? beforeHash.slice(queryIndex) : "";
  const oldPath =
    queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;

  let path: string;
  if (/%[89a-f][0-9a-f]/i.test(oldPath)) {
    // Fully percent-encoded (CJK etc.): keep encoding every non-ASCII segment.
    path = relPath
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
  } else if (/%[0-9a-f]{2}/i.test(oldPath)) {
    path = encodeMarkdownLinkPath(relPath);
  } else if (angle && !/[<>\r\n]|%[0-9a-f]{2}/i.test(relPath)) {
    path = relPath;
  } else {
    path = encodeMarkdownLinkPath(relPath);
  }
  if (oldPath.startsWith("./") && !path.startsWith("../")) path = `./${path}`;
  const dest = `${path}${query}${fragment}`;
  return angle ? `<${dest}>` : dest;
}

export interface PlanLinkRewriteOptions {
  /** Where the text lives before the move. */
  oldDocPath: string;
  /** Where it lives after the move (equal to `oldDocPath` when it stayed). */
  newDocPath: string;
  move: PathMove;
}

/**
 * Edits that keep every link that pointed at a moved path pointing at it, and
 * every relative link of a moved note pointing at the same file. A link that
 * already resolves to the right place is not touched, so unrelated links stay
 * byte-for-byte identical.
 */
export function planLinkRewrites(
  text: string,
  options: PlanLinkRewriteOptions,
): LinkEdit[] {
  const oldDoc = normalizeSlashPath(options.oldDocPath);
  const newDoc = normalizeSlashPath(options.newDocPath);
  const edits: LinkEdit[] = [];
  const tree = parse(text);
  tree.iterate({
    enter: (node) => {
      if (
        node.name !== "Link" &&
        node.name !== "Image" &&
        node.name !== "LinkReference"
      ) {
        return;
      }
      const urlNode = node.node.getChild("URL");
      if (!urlNode) return;
      const raw = text.slice(urlNode.from, urlNode.to);
      const target = resolveLocalLinkTarget(raw, oldDoc);
      if (target === null) return;
      const newTarget = mapMovedPath(target, options.move) ?? target;
      const stillResolves = resolveLocalLinkTarget(raw, newDoc);
      if (stillResolves !== null && isSameFilePath(stillResolves, newTarget)) {
        return;
      }
      const rel = computeRelativePath(newDoc, newTarget);
      if (rel === null) return;
      const insert = formatDestination(raw, rel);
      if (insert === raw) return;
      let line = 1;
      for (let i = text.indexOf("\n"); i >= 0 && i < urlNode.from; ) {
        line++;
        i = text.indexOf("\n", i + 1);
      }
      edits.push({
        from: urlNode.from,
        to: urlNode.to,
        insert,
        oldDest: raw,
        newDest: insert,
        line,
      });
    },
  });
  return edits;
}

/** Applies non-overlapping edits (as returned by `planLinkRewrites`). */
export function applyLinkEdits(
  text: string,
  edits: readonly LinkEdit[],
): string {
  let out = "";
  let pos = 0;
  for (const e of [...edits].sort((a, b) => a.from - b.from)) {
    out += text.slice(pos, e.from) + e.insert;
    pos = e.to;
  }
  return out + text.slice(pos);
}
