/**
 * #174: Lazy-loaded HTML → Markdown converter for Smart Paste.
 *
 * Kept in its own module so `turndown` is code-split into a separate chunk and
 * only loaded on the first HTML paste. Security invariant: parses HTML via an
 * inert `DOMParser`, strips active/non-content elements and dangerous URL
 * schemes, and emits only pure Markdown text (never raw HTML or scripts).
 */
import TurndownService from "turndown";

const STRIP_ELEMENTS_SELECTOR = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "applet",
  "svg",
  "canvas",
  "form",
  "button",
  "select",
  "textarea",
  "meta",
  "link",
  "title",
  "base",
  "audio",
  "video",
  "source",
  "track",
  "map",
  "area",
  "colgroup",
  "col",
  "clipboard-copy",
  ".zeroclipboard-container",
  '[data-testid="copy-button"]',
  "br.Apple-interchange-newline",
].join(",");

const TRACKING_PARAM_EXACT = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "twclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "si",
  "ref_src",
  "ref_url",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "oly_enc_id",
  "oly_anon_id",
  "vero_id",
  "spm",
  "scm",
]);

const MONOSPACE_FONT_RE =
  /\b(?:monospace|courier(?:\s+new)?|consolas|monaco|menlo|roboto\s+mono|source\s+code(?:\s+pro)?|fira\s+code|jetbrains\s+mono|sf\s*mono|dejavu\s+sans\s+mono|ubuntu\s+mono|liberation\s+mono)\b/i;

const GITHUB_LANG_MAP: Record<string, string> = {
  js: "js",
  javascript: "js",
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  jsx: "jsx",
  python: "python",
  py: "python",
  shell: "sh",
  bash: "bash",
  sh: "sh",
  zsh: "zsh",
  "c++": "cpp",
  cpp: "cpp",
  c: "c",
  cs: "csharp",
  csharp: "csharp",
  "html-basic": "html",
  html: "html",
  xml: "xml",
  css: "css",
  scss: "scss",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  md: "markdown",
  markdown: "markdown",
  gfm: "markdown",
  rust: "rust",
  rs: "rust",
  go: "go",
  golang: "go",
  java: "java",
  kotlin: "kotlin",
  swift: "swift",
  ruby: "ruby",
  rb: "ruby",
  php: "php",
  sql: "sql",
  diff: "diff",
  dockerfile: "dockerfile",
  graphql: "graphql",
};

const DANGEROUS_SCHEME_RE = /^(?:javascript|vbscript|data|file):/i;

const GOOGLE_REDIRECT_HOSTS = new Set(["www.google.com", "google.com"]);

function stripControlChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

/**
 * Clean and validate a URL from pasted HTML:
 * - Rejects `javascript:`, `vbscript:`, `data:`, `file:` schemes.
 * - Unwraps Google Docs redirect links (`https://www.google.com/url?q=...`).
 * - Strips common tracking query parameters (`utm_*`, `fbclid`, `gclid`, ...).
 */
export function cleanUrl(
  rawUrl: string | null | undefined,
  allowRelativeOrMailto: boolean,
): string | null {
  if (!rawUrl) return null;
  let trimmed = stripControlChars(rawUrl.trim());
  if (!trimmed) return null;

  // Reject dangerous schemes (including whitespace-obfuscated variants).
  const schemeProbe = trimmed.replace(/\s+/g, "");
  if (DANGEROUS_SCHEME_RE.test(schemeProbe)) return null;

  if (allowRelativeOrMailto) {
    if (trimmed.startsWith("#") || trimmed.startsWith("/")) {
      return trimmed;
    }
    if (/^mailto:/i.test(trimmed)) {
      return trimmed;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    // Allow relative links for <a href="page.html"> if no colon scheme is present.
    if (allowRelativeOrMailto && !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  // Unwrap Google Docs redirect links: https://www.google.com/url?q=https://...
  if (
    GOOGLE_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase()) &&
    parsed.pathname === "/url"
  ) {
    const target =
      parsed.searchParams.get("q") ?? parsed.searchParams.get("url");
    if (target && /^https?:\/\//i.test(target.trim())) {
      trimmed = target.trim();
      try {
        parsed = new URL(trimmed);
      } catch {
        return null;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
    }
  }

  // Strip tracking parameters while preserving real query params.
  const keysToDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAM_EXACT.has(lower)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  // Preserve original clean string if nothing changed to avoid adding trailing
  // slashes to bare origins when unnecessary, or return normalized href.
  let result = parsed.toString();
  // Remove redundant trailing "?" if all params were stripped.
  result = result.replace(/\?(?=#|$)/, "");
  // Avoid adding trailing slash to bare domain links if input didn't have one.
  if (
    parsed.pathname === "/" &&
    !parsed.search &&
    !parsed.hash &&
    !/\/(?:[?#]|$)/.test(trimmed)
  ) {
    result = result.replace(/\/$/, "");
  }
  return result;
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

function replaceTag(doc: Document, el: Element, newTag: string): HTMLElement {
  const replacement = doc.createElement(newTag);
  while (el.firstChild) {
    replacement.appendChild(el.firstChild);
  }
  el.parentNode?.replaceChild(replacement, el);
  return replacement;
}

function isVisuallyEmptyText(text: string): boolean {
  return text.replace(/[\s\u00A0\u200B\uFEFF]+/g, "").length === 0;
}

function isBoldWeight(weight: string): boolean {
  const lower = weight.trim().toLowerCase();
  if (!lower) return false;
  if (lower === "bold" || lower === "bolder") return true;
  const num = Number.parseInt(lower, 10);
  return Number.isFinite(num) && num >= 600;
}

function isNormalWeight(weight: string): boolean {
  const lower = weight.trim().toLowerCase();
  if (!lower) return false;
  if (lower === "normal" || lower === "lighter") return true;
  const num = Number.parseInt(lower, 10);
  return Number.isFinite(num) && num > 0 && num < 500;
}

function getInlineStyleValue(styleAttr: string, prop: string): string {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i");
  return re.exec(styleAttr)?.[1]?.trim() ?? "";
}

function hasBlockChild(el: Element): boolean {
  return (
    el.querySelector(
      "p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, table, pre, blockquote, hr",
    ) !== null
  );
}

function isInsideTag(el: Element, selector: string): boolean {
  return el.parentElement?.closest(selector) !== null;
}

interface WordListInfo {
  level: number;
  ordered: boolean;
}

function parseWordListParagraph(p: Element): WordListInfo | null {
  const style = p.getAttribute("style") ?? "";
  const className = p.getAttribute("class") ?? "";
  const msoMatch = /mso-list\s*:\s*l\d+\s+level(\d+)/i.exec(style);
  const isMsoListClass = /\bMsoListParagraph/i.test(className);
  if (!msoMatch && !isMsoListClass) return null;

  const level = msoMatch ? Math.max(1, Number.parseInt(msoMatch[1], 10)) : 1;

  // Inspect the bullet/number marker span (usually style="mso-list:Ignore").
  let markerText = "";
  const ignoreSpans = Array.from(p.querySelectorAll("span")).filter((span) =>
    /mso-list\s*:\s*ignore/i.test(span.getAttribute("style") ?? ""),
  );
  if (ignoreSpans.length > 0) {
    markerText = ignoreSpans.map((s) => s.textContent ?? "").join("");
    for (const s of ignoreSpans) {
      s.remove();
    }
  } else {
    // Fallback: inspect leading text before first space/nbsp.
    const rawText = (p.textContent ?? "").replace(/\u00A0/g, " ");
    const leadingMatch =
      /^(\s*(?:(?:\d+|[a-zA-Z]|[ivxlcdm]+)[.)]|[·•o▪\-–—*])\s+)/.exec(rawText);
    if (leadingMatch) {
      markerText = leadingMatch[1];
      stripLeadingMarkerFromNode(p, leadingMatch[1].length);
    }
  }

  const cleanMarker = markerText.replace(/[\s\u00A0\u200B\uFEFF]+/g, "");
  const ordered = /^(?:\d+|[a-zA-Z]|[ivxlcdm]+)[.)]$/.test(cleanMarker);
  return { level, ordered };
}

function stripLeadingMarkerFromNode(root: Element, count: number): void {
  let remaining = count;
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
  );
  let node = walker.nextNode() as Text | null;
  while (node && remaining > 0) {
    const val = node.nodeValue ?? "";
    if (val.length <= remaining) {
      remaining -= val.length;
      node.nodeValue = "";
    } else {
      node.nodeValue = val.slice(remaining);
      remaining = 0;
    }
    node = walker.nextNode() as Text | null;
  }
}

function convertWordListParagraphs(doc: Document, root: HTMLElement): void {
  // Process every parent that directly owns Word list paragraphs.
  const parents = new Set<Element>();
  for (const p of Array.from(root.querySelectorAll("p"))) {
    const style = p.getAttribute("style") ?? "";
    const cls = p.getAttribute("class") ?? "";
    if (/mso-list\s*:/i.test(style) || /\bMsoListParagraph/i.test(cls)) {
      if (p.parentElement) parents.add(p.parentElement);
    }
  }

  for (const parent of parents) {
    const children = Array.from(parent.children);
    let i = 0;
    while (i < children.length) {
      const child = children[i];
      if (child.tagName !== "P") {
        i++;
        continue;
      }
      const firstInfo = parseWordListParagraph(child);
      if (!firstInfo) {
        i++;
        continue;
      }

      // Collect consecutive Word list paragraphs.
      const run: Array<{ el: Element; info: WordListInfo }> = [
        { el: child, info: firstInfo },
      ];
      let j = i + 1;
      while (j < children.length && children[j].tagName === "P") {
        const nextInfo = parseWordListParagraph(children[j]);
        if (!nextInfo) break;
        run.push({ el: children[j], info: nextInfo });
        j++;
      }

      // Build nested <ul>/<ol> structure.
      const stack: Array<{
        list: HTMLElement;
        level: number;
        ordered: boolean;
      }> = [];
      const rootList = doc.createElement(firstInfo.ordered ? "ol" : "ul");
      parent.insertBefore(rootList, child);
      stack.push({
        list: rootList,
        level: firstInfo.level,
        ordered: firstInfo.ordered,
      });

      for (const item of run) {
        const { level, ordered } = item.info;
        while (stack.length > 1 && stack[stack.length - 1].level > level) {
          stack.pop();
        }
        const top = stack[stack.length - 1];
        if (level > top.level) {
          const nested = doc.createElement(ordered ? "ol" : "ul");
          const prevLi = top.list.lastElementChild;
          if (prevLi && prevLi.tagName === "LI") {
            prevLi.appendChild(nested);
          } else {
            top.list.appendChild(nested);
          }
          stack.push({ list: nested, level, ordered });
        } else if (top.ordered !== ordered && stack.length === 1) {
          // Top-level switch between unordered and ordered lists.
          const nextRoot = doc.createElement(ordered ? "ol" : "ul");
          top.list.parentNode?.insertBefore(nextRoot, top.list.nextSibling);
          stack[0] = { list: nextRoot, level, ordered };
        }

        const li = doc.createElement("li");
        while (item.el.firstChild) {
          li.appendChild(item.el.firstChild);
        }
        stack[stack.length - 1].list.appendChild(li);
        item.el.remove();
      }

      i = j;
    }
  }
}

function normalizeDom(doc: Document, root: HTMLElement): void {
  // 1. Strip HTML comments (StartFragment, Word conditional comments, etc.).
  const commentWalker = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const comments: Comment[] = [];
  let commentNode = commentWalker.nextNode();
  while (commentNode) {
    comments.push(commentNode as Comment);
    commentNode = commentWalker.nextNode();
  }
  for (const c of comments) {
    c.parentNode?.removeChild(c);
  }

  // 2. Strip active, dangerous, and UI-chrome elements.
  for (const el of Array.from(root.querySelectorAll(STRIP_ELEMENTS_SELECTOR))) {
    el.remove();
  }
  for (const input of Array.from(root.querySelectorAll("input"))) {
    const isTaskCheckbox =
      input.getAttribute("type")?.toLowerCase() === "checkbox" &&
      input.closest("li") !== null;
    if (!isTaskCheckbox) {
      input.remove();
    }
  }

  // 3. Remove or unwrap Word Office XML namespace tags like <o:p>.
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (el.tagName.includes(":")) {
      if (
        isVisuallyEmptyText(el.textContent ?? "") &&
        !el.querySelector("img")
      ) {
        el.remove();
      } else {
        unwrapElement(el);
      }
    }
  }

  // 4. Unwrap Google Docs root <b id="docs-internal-guid-..."> or normal-weight <b>/<strong>.
  for (const b of Array.from(root.querySelectorAll("b, strong"))) {
    const id = b.getAttribute("id") ?? "";
    const style = b.getAttribute("style") ?? "";
    const fontWeight = getInlineStyleValue(style, "font-weight");
    if (id.startsWith("docs-internal-guid-") || isNormalWeight(fontWeight)) {
      unwrapElement(b);
    }
  }

  // 5. Convert Word MsoListParagraph / mso-list paragraphs into semantic <ul>/<ol>.
  convertWordListParagraphs(doc, root);

  // 6. Convert role="heading" and Word MsoTitle / MsoHeadingN paragraphs to <h1>-<h6>.
  for (const el of Array.from(root.querySelectorAll("p, div"))) {
    const role = el.getAttribute("role")?.toLowerCase();
    const ariaLevel = el.getAttribute("aria-level");
    const cls = el.getAttribute("class") ?? "";
    let headingLevel = 0;
    if (role === "heading" && ariaLevel) {
      const n = Number.parseInt(ariaLevel, 10);
      if (n >= 1 && n <= 6) headingLevel = n;
    } else if (/\bMsoTitle\b/i.test(cls)) {
      headingLevel = 1;
    } else if (/\bMsoSubtitle\b/i.test(cls)) {
      headingLevel = 2;
    } else {
      const m = /\bMsoHeading([1-6])\b/i.exec(cls);
      if (m) headingLevel = Number.parseInt(m[1], 10);
    }
    if (headingLevel > 0) {
      replaceTag(doc, el, `h${headingLevel}`);
    }
  }

  // 7. Convert inline CSS styling on <span> / <font> to semantic elements,
  //    then unwrap the wrapper so no <span>, style, or class survives.
  const styledInlines = Array.from(
    root.querySelectorAll("span, font"),
  ).reverse();
  for (const span of styledInlines) {
    if (!span.isConnected) continue;
    if (span.closest("pre")) {
      // Preserve raw code text cleanly inside <pre>.
      continue;
    }
    const style = span.getAttribute("style") ?? "";
    if (
      style &&
      !hasBlockChild(span) &&
      !isVisuallyEmptyText(span.textContent ?? "")
    ) {
      const fontWeight = getInlineStyleValue(style, "font-weight");
      const fontStyle = getInlineStyleValue(style, "font-style").toLowerCase();
      const textDeco =
        `${getInlineStyleValue(style, "text-decoration")} ${getInlineStyleValue(style, "text-decoration-line")}`.toLowerCase();
      const fontFamily = getInlineStyleValue(style, "font-family");

      const wantCode =
        MONOSPACE_FONT_RE.test(fontFamily) && !isInsideTag(span, "code, pre");
      const wantStrike =
        textDeco.includes("line-through") &&
        !isInsideTag(span, "del, s, strike");
      const wantItalic =
        (fontStyle === "italic" || fontStyle === "oblique") &&
        !isInsideTag(span, "em, i");
      const wantBold =
        isBoldWeight(fontWeight) &&
        !isInsideTag(span, "strong, b, h1, h2, h3, h4, h5, h6, th");

      const tags: string[] = [];
      if (wantBold) tags.push("strong");
      if (wantItalic) tags.push("em");
      if (wantStrike) tags.push("del");
      if (wantCode) tags.push("code");

      if (tags.length > 0) {
        let outer: HTMLElement | null = null;
        let inner: HTMLElement | null = null;
        for (const tag of tags) {
          const created = doc.createElement(tag);
          if (!outer) outer = created;
          if (inner) inner.appendChild(created);
          inner = created;
        }
        if (outer && inner) {
          while (span.firstChild) {
            inner.appendChild(span.firstChild);
          }
          span.parentNode?.replaceChild(outer, span);
        }
        continue;
      }
    }
    unwrapElement(span);
  }

  // 8. Strip redundant <b>/<strong> inside headings (Google Docs wraps heading text in bold).
  for (const h of Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6"))) {
    for (const b of Array.from(h.querySelectorAll("b, strong"))) {
      unwrapElement(b);
    }
  }

  // 9. Fix invalid sibling nested lists from Google Docs:
  //    <ul><li>A</li><ul><li>B</li></ul></ul> -> <ul><li>A<ul><li>B</li></ul></li></ul>
  for (const list of Array.from(root.querySelectorAll("ul, ol"))) {
    for (const child of Array.from(list.children)) {
      if (child.tagName === "UL" || child.tagName === "OL") {
        const prev = child.previousElementSibling;
        if (prev && prev.tagName === "LI") {
          prev.appendChild(child);
        }
      }
    }
  }

  // 10. Unwrap single <p> inside <li> so Google Docs / Word lists stay tight.
  for (const li of Array.from(root.querySelectorAll("li"))) {
    const directParagraphs = Array.from(li.children).filter(
      (c) => c.tagName === "P",
    );
    if (directParagraphs.length === 1) {
      unwrapElement(directParagraphs[0]);
    }
  }

  // 11. Drop empty anchor links (e.g. GitHub heading permalinks after SVG removal).
  for (const a of Array.from(root.querySelectorAll("a"))) {
    if (isVisuallyEmptyText(a.textContent ?? "") && !a.querySelector("img")) {
      a.remove();
    }
  }

  // 12. Remove empty paragraphs / headings (common Google Docs & Word spacers).
  for (const el of Array.from(
    root.querySelectorAll("p, h1, h2, h3, h4, h5, h6"),
  )) {
    if (el.closest("pre, td, th")) continue;
    if (
      isVisuallyEmptyText(el.textContent ?? "") &&
      !el.querySelector("img, hr, table, pre, input")
    ) {
      el.remove();
    }
  }
}

function normalizeLanguageName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^highlight-(?:source|text)-/, "")
    .replace(/^(?:language|lang)-/, "")
    .replace(/[^a-z0-9+#._-]/g, "");
  if (!cleaned) return "";
  return GITHUB_LANG_MAP[cleaned] ?? cleaned;
}

function extractCodeLanguage(pre: HTMLElement): string {
  const code = pre.querySelector("code");

  const matchClass = (cls: string | null): string => {
    if (!cls) return "";
    const langMatch = /(?:^|\s)(?:language|lang)-([^\s]+)/i.exec(cls);
    if (langMatch) return normalizeLanguageName(langMatch[1]);
    return "";
  };

  if (code) {
    const fromCodeClass = matchClass(code.getAttribute("class"));
    if (fromCodeClass) return fromCodeClass;
    const fromCodeAttr =
      code.getAttribute("data-lang") ??
      code.getAttribute("data-language") ??
      code.getAttribute("lang");
    if (fromCodeAttr) return normalizeLanguageName(fromCodeAttr);
  }

  const fromPreAttr =
    pre.getAttribute("data-lang") ??
    pre.getAttribute("data-language") ??
    pre.getAttribute("lang");
  if (fromPreAttr) return normalizeLanguageName(fromPreAttr);

  const fromPreClass = matchClass(pre.getAttribute("class"));
  if (fromPreClass) return fromPreClass;

  // GitHub: <div class="highlight highlight-source-ts"><pre>...</pre></div>
  const highlightParent = pre.closest('[class*="highlight-"]');
  if (highlightParent) {
    const cls = highlightParent.getAttribute("class") ?? "";
    const ghMatch = /(?:^|\s)highlight-(?:source|text)-([^\s]+)/i.exec(cls);
    if (ghMatch) return normalizeLanguageName(ghMatch[1]);
  }

  return "";
}

function detectCellAlignment(
  cell: Element,
): "left" | "center" | "right" | null {
  const alignAttr = cell.getAttribute("align")?.trim().toLowerCase();
  if (alignAttr === "left" || alignAttr === "center" || alignAttr === "right") {
    return alignAttr;
  }
  const styleVal = getInlineStyleValue(
    cell.getAttribute("style") ?? "",
    "text-align",
  ).toLowerCase();
  if (styleVal === "left" || styleVal === "center" || styleVal === "right") {
    return styleVal;
  }
  const firstBlock = cell.querySelector("p, div");
  if (firstBlock) {
    const innerAlign = firstBlock.getAttribute("align")?.trim().toLowerCase();
    if (
      innerAlign === "left" ||
      innerAlign === "center" ||
      innerAlign === "right"
    ) {
      return innerAlign;
    }
    const innerStyle = getInlineStyleValue(
      firstBlock.getAttribute("style") ?? "",
      "text-align",
    ).toLowerCase();
    if (
      innerStyle === "left" ||
      innerStyle === "center" ||
      innerStyle === "right"
    ) {
      return innerStyle;
    }
  }
  return null;
}

function alignmentSeparator(align: "left" | "center" | "right" | null): string {
  if (align === "left") return ":---";
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  return "---";
}

function collectDirectTableRows(table: Element): HTMLTableRowElement[] {
  const headRows: HTMLTableRowElement[] = [];
  const bodyRows: HTMLTableRowElement[] = [];
  const footRows: HTMLTableRowElement[] = [];

  for (const child of Array.from(table.children)) {
    const tag = child.tagName;
    if (tag === "THEAD") {
      for (const r of Array.from(child.children)) {
        if (r.tagName === "TR") headRows.push(r as HTMLTableRowElement);
      }
    } else if (tag === "TBODY") {
      for (const r of Array.from(child.children)) {
        if (r.tagName === "TR") bodyRows.push(r as HTMLTableRowElement);
      }
    } else if (tag === "TFOOT") {
      for (const r of Array.from(child.children)) {
        if (r.tagName === "TR") footRows.push(r as HTMLTableRowElement);
      }
    } else if (tag === "TR") {
      bodyRows.push(child as HTMLTableRowElement);
    }
  }

  return [...headRows, ...bodyRows, ...footRows];
}

function escapeTableCellText(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/\|/g, "\\|");
}

function escapeTitleAttr(title: string): string {
  return title.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function createTurndownService(): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "*",
    strongDelimiter: "**",
    linkStyle: "inlined",
    // Never emit raw HTML for kept/unknown nodes.
    keepReplacement: (content) => content,
  });

  // Strikethrough: GFM ~~text~~ (Turndown already handles flanking whitespace).
  service.addRule("gfmStrikethrough", {
    filter: (node) =>
      node.nodeName === "DEL" ||
      node.nodeName === "S" ||
      node.nodeName === "STRIKE",
    replacement: (content) => {
      if (!content.trim()) return "";
      return `~~${content}~~`;
    },
  });

  // Clean list items with 1-space marker (`- ` / `1. `) and GFM task checkboxes.
  service.addRule("cleanListItem", {
    filter: "li",
    replacement: (content, node, options) => {
      const parent = node.parentNode as HTMLElement | null;
      let prefix = `${options.bulletListMarker ?? "-"} `;
      if (parent && parent.nodeName === "OL") {
        const startAttr = parent.getAttribute("start");
        const index = Array.prototype.indexOf.call(parent.children, node);
        const num = startAttr ? Number(startAttr) + index : index + 1;
        prefix = `${num}. `;
      }

      // Check for direct or leading task list checkbox.
      const checkbox = node.querySelector<HTMLInputElement>(
        ':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]',
      );
      let taskPrefix = "";
      if (checkbox) {
        taskPrefix = checkbox.checked ? "[x] " : "[ ] ";
      }

      let normalized = content
        .replace(/^\n+/, "")
        .replace(/\n+$/, "\n")
        .replace(/\n/gm, `\n${" ".repeat(prefix.length)}`);

      if (taskPrefix) {
        normalized = `${taskPrefix}${normalized.replace(/^[ \t]+/, "")}`;
      }

      const trailingNewline =
        node.nextSibling && !/\n$/.test(normalized) ? "\n" : "";
      return `${prefix}${normalized}${trailingNewline}`;
    },
  });

  // Ignore checkbox inputs themselves (already rendered by cleanListItem).
  service.addRule("taskCheckboxInput", {
    filter: (node) =>
      node.nodeName === "INPUT" &&
      node.getAttribute("type")?.toLowerCase() === "checkbox",
    replacement: () => "",
  });

  // Fenced code blocks (supports GitHub .highlight, <pre lang>, <pre><code class="lang-*">, plain <pre>).
  service.addRule("smartFencedCodeBlock", {
    filter: (node) => node.nodeName === "PRE",
    replacement: (_content, node) => {
      const lang = extractCodeLanguage(node);
      const codeEl = node.querySelector("code");
      const raw = (codeEl ?? node).textContent ?? "";
      const code = raw
        .replace(/\r\n?/g, "\n")
        .replace(/\u00A0/g, " ")
        .replace(/\n$/, "");

      let fenceSize = 3;
      const fenceMatches = code.match(/^`{3,}/gm);
      if (fenceMatches) {
        for (const m of fenceMatches) {
          if (m.length >= fenceSize) fenceSize = m.length + 1;
        }
      }
      const fence = "`".repeat(fenceSize);
      return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
    },
  });

  // Clean links: strip tracking params, unwrap Google redirects, drop javascript:/empty links.
  service.addRule("cleanLink", {
    filter: "a",
    replacement: (content, node) => {
      const href = cleanUrl(node.getAttribute("href"), true);
      if (!href) return content;
      if (!content.trim()) return "";
      const title = node.getAttribute("title")?.trim();
      const titlePart = title ? ` "${escapeTitleAttr(title)}"` : "";
      return `[${content}](${href}${titlePart})`;
    },
  });

  // Remote images only (`http:` / `https:`), stripping tracking params; never embed local/data/js URLs.
  service.addRule("remoteImage", {
    filter: "img",
    replacement: (_content, node) => {
      const src = cleanUrl(node.getAttribute("src"), false);
      if (!src) return "";
      const alt = (node.getAttribute("alt") ?? "")
        .replace(/\r?\n/g, " ")
        .replace(/[[\]]/g, "\\$&")
        .trim();
      const title = node.getAttribute("title")?.trim();
      const titlePart = title ? ` "${escapeTitleAttr(title)}"` : "";
      return `![${alt}](${src}${titlePart})`;
    },
  });

  // GFM tables (supports standard <thead>/<th> AND Google Docs / Word headerless <tbody><tr><td> tables).
  service.addRule("gfmTable", {
    filter: "table",
    replacement: (_content, node) => {
      const rows = collectDirectTableRows(node);
      if (rows.length === 0) return "";

      const parsedRows: Array<{
        cells: string[];
        aligns: Array<"left" | "center" | "right" | null>;
      }> = [];

      for (const tr of rows) {
        const cellEls = Array.from(tr.children).filter(
          (c) => c.tagName === "TH" || c.tagName === "TD",
        );
        if (cellEls.length === 0) continue;
        const cells: string[] = [];
        const aligns: Array<"left" | "center" | "right" | null> = [];
        for (const cell of cellEls) {
          const cellClone = cell.cloneNode(true) as HTMLElement;
          // Convert cell's inner DOM using a dedicated pass so inline formatting survives.
          const cellMd = service.turndown(cellClone);
          cells.push(escapeTableCellText(cellMd));
          aligns.push(detectCellAlignment(cell));
        }
        parsedRows.push({ cells, aligns });
      }

      if (parsedRows.length === 0) return "";
      const colCount = Math.max(...parsedRows.map((r) => r.cells.length));
      if (colCount === 0) return "";

      const header = parsedRows[0];
      const body = parsedRows.slice(1);

      const alignments: Array<"left" | "center" | "right" | null> = [];
      for (let c = 0; c < colCount; c++) {
        alignments.push(header.aligns[c] ?? body[0]?.aligns[c] ?? null);
      }

      const formatRow = (cells: string[]): string => {
        const padded = Array.from(
          { length: colCount },
          (_, i) => cells[i] ?? "",
        );
        return `| ${padded.join(" | ")} |`;
      };

      const lines = [
        formatRow(header.cells),
        `| ${alignments.map(alignmentSeparator).join(" | ")} |`,
        ...body.map((r) => formatRow(r.cells)),
      ];

      return `\n\n${lines.join("\n")}\n\n`;
    },
  });

  return service;
}

let cachedService: TurndownService | null = null;

function getService(): TurndownService {
  if (!cachedService) {
    cachedService = createTurndownService();
  }
  return cachedService;
}

/**
 * Convert clipboard `text/html` into clean GFM Markdown text.
 * Never executes scripts or emits raw HTML.
 */
export function convertHtmlToMarkdown(html: string): string {
  if (!html?.trim()) return "";
  if (typeof DOMParser === "undefined") return "";

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  normalizeDom(doc, doc.body);

  const raw = getService().turndown(doc.body);
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+$/gm, (m) => (m.length >= 2 ? "  " : ""))
    .replace(/\n[ \t]+\n/g, "\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}
