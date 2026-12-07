import type { SyntaxNode } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { cjkEmphasisExtension } from "./cjk-emphasis";
import { footnoteExtension } from "./footnotes";
import { frontMatterExtension } from "./front-matter";
import { createMarkdownSupport } from "./markdown-lang";
import { mathMarkdownExtension } from "./math";
import { convertHtmlToMarkdown } from "./smart-paste-convert";
import { parseTableFromLines } from "./tables";

// ---------------------------------------------------------------------------
// Load all HTML fixtures from src/editor/__fixtures__/smart-paste/
// ---------------------------------------------------------------------------

interface FixtureEntry {
  name: string;
  html: string;
}

async function loadFixtures(): Promise<FixtureEntry[]> {
  const fsModule = "node:fs";
  const pathModule = "node:path";
  const urlModule = "node:url";
  const [
    { readdirSync, readFileSync },
    { dirname, resolve },
    { fileURLToPath },
  ] = (await Promise.all([
    import(/* @vite-ignore */ fsModule),
    import(/* @vite-ignore */ pathModule),
    import(/* @vite-ignore */ urlModule),
  ])) as [
    {
      readdirSync: (path: string) => string[];
      readFileSync: (path: string, encoding: "utf8") => string;
    },
    {
      dirname: (p: string) => string;
      resolve: (...paths: string[]) => string;
    },
    { fileURLToPath: (url: string) => string },
  ];
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const fixturesDir = resolve(currentDir, "__fixtures__/smart-paste");
  const files = readdirSync(fixturesDir)
    .filter((name) => name.endsWith(".html"))
    .sort();
  return files.map((name) => ({
    name,
    html: readFileSync(resolve(fixturesDir, name), "utf8"),
  }));
}

const FIXTURES = await loadFixtures();

// ---------------------------------------------------------------------------
// Kalamos Markdown parser (same createMarkdownSupport() used by the editor)
// ---------------------------------------------------------------------------

const kalamosMarkdownSupport = createMarkdownSupport({
  extensions: [
    mathMarkdownExtension,
    cjkEmphasisExtension,
    frontMatterExtension,
    footnoteExtension,
  ],
  pasteURLAsLink: false,
});

function parseKalamosMarkdown(markdown: string) {
  return kalamosMarkdownSupport.language.parser.parse(markdown);
}

// ---------------------------------------------------------------------------
// Shared text normalization helpers
// ---------------------------------------------------------------------------

function normalizeLineText(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .replace(/[\u200B\uFEFF]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function normalizeMultilineCell(lines: string[]): string {
  const cleaned = lines
    .map((line) => normalizeLineText(line))
    .filter((line) => line.length > 0);
  return cleaned.join("\n");
}

function decodeHtmlEntity(entity: string): string {
  if (entity === "&lt;") return "<";
  if (entity === "&gt;") return ">";
  if (entity === "&amp;") return "&";
  if (entity === "&quot;") return '"';
  if (entity === "&apos;" || entity === "&#39;") return "'";
  if (entity === "&nbsp;") return " ";
  const doc = new DOMParser().parseFromString(entity, "text/html");
  return doc.body.textContent ?? entity;
}

// ---------------------------------------------------------------------------
// Invariant 1: No HTML tags other than <br>
// ---------------------------------------------------------------------------

function findDisallowedHtmlNodes(markdown: string): string[] {
  const tree = parseKalamosMarkdown(markdown);
  const disallowed: string[] = [];
  tree.iterate({
    enter(node) {
      if (node.name === "HTMLBlock") {
        disallowed.push(
          `HTMLBlock(${JSON.stringify(markdown.slice(node.from, node.to))})`,
        );
      } else if (node.name === "HTMLTag") {
        const raw = markdown.slice(node.from, node.to);
        if (raw !== "<br>") {
          disallowed.push(`HTMLTag(${JSON.stringify(raw)})`);
        }
      }
    },
  });
  return disallowed;
}

// ---------------------------------------------------------------------------
// Invariant 2: Table 2D grid equivalence (HTML oracle vs Kalamos MD parser)
// ---------------------------------------------------------------------------

const NOISE_SELECTOR = [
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
  "colgroup",
  "col",
  "clipboard-copy",
  ".zeroclipboard-container",
  '[data-testid="copy-button"]',
  "br.Apple-interchange-newline",
].join(",");

function createCleanedHtmlRoot(html: string): HTMLElement {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const root = doc.body;
  const commentWalker = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const comments: Comment[] = [];
  let c = commentWalker.nextNode();
  while (c) {
    comments.push(c as Comment);
    c = commentWalker.nextNode();
  }
  for (const node of comments) {
    node.parentNode?.removeChild(node);
  }
  for (const el of Array.from(root.querySelectorAll(NOISE_SELECTOR))) {
    el.remove();
  }
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (el.tagName.includes(":")) {
      if (normalizeLineText(el.textContent ?? "").length === 0) {
        el.remove();
      } else {
        while (el.firstChild) el.parentNode?.insertBefore(el.firstChild, el);
        el.remove();
      }
    }
  }
  return root;
}

function isWordListP(el: Element): boolean {
  if (el.tagName !== "P") return false;
  const style = el.getAttribute("style") ?? "";
  const cls = el.getAttribute("class") ?? "";
  return /mso-list\s*:/i.test(style) || /\bMsoListParagraph/i.test(cls);
}

function parseWordListMeta(el: Element): {
  level: number;
  ordered: boolean;
  text: string;
} {
  const style = el.getAttribute("style") ?? "";
  const msoMatch = /mso-list\s*:\s*l\d+\s+level(\d+)/i.exec(style);
  const level = msoMatch ? Math.max(1, Number.parseInt(msoMatch[1], 10)) : 1;

  const clone = el.cloneNode(true) as Element;
  let marker = "";
  const ignoreSpans = Array.from(clone.querySelectorAll("span")).filter((s) =>
    /mso-list\s*:\s*ignore/i.test(s.getAttribute("style") ?? ""),
  );
  if (ignoreSpans.length > 0) {
    marker = ignoreSpans.map((s) => s.textContent ?? "").join("");
    for (const s of ignoreSpans) s.remove();
  } else {
    const raw = (clone.textContent ?? "").replace(/\u00A0/g, " ");
    const m = /^(\s*(?:(?:\d+|[a-zA-Z]|[ivxlcdm]+)[.)]|[·•o▪\-–—*])\s+)/.exec(
      raw,
    );
    if (m) {
      marker = m[1];
      clone.textContent = raw.slice(m[1].length);
    }
  }
  const cleanMarker = marker.replace(/[\s\u00A0\u200B\uFEFF]+/g, "");
  const ordered = /^(?:\d+|[a-zA-Z]|[ivxlcdm]+)[.)]$/.test(cleanMarker);
  return {
    level,
    ordered,
    text: normalizeLineText(clone.textContent ?? ""),
  };
}

function collectOrderedTableRows(table: Element): HTMLTableRowElement[] {
  const head: HTMLTableRowElement[] = [];
  const body: HTMLTableRowElement[] = [];
  const foot: HTMLTableRowElement[] = [];
  for (const child of Array.from(table.children)) {
    if (child.tagName === "THEAD") {
      for (const r of Array.from(child.children)) {
        if (r.tagName === "TR") head.push(r as HTMLTableRowElement);
      }
    } else if (child.tagName === "TBODY") {
      for (const r of Array.from(child.children)) {
        if (r.tagName === "TR") body.push(r as HTMLTableRowElement);
      }
    } else if (child.tagName === "TFOOT") {
      for (const r of Array.from(child.children)) {
        if (r.tagName === "TR") foot.push(r as HTMLTableRowElement);
      }
    } else if (child.tagName === "TR") {
      body.push(child as HTMLTableRowElement);
    }
  }
  return [...head, ...body, ...foot].filter((tr) =>
    Array.from(tr.children).some(
      (c) => c.tagName === "TD" || c.tagName === "TH",
    ),
  );
}

const CELL_BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "PRE",
]);

function extractHtmlCellText(cell: Element): string {
  const lines: string[] = [];
  let current = "";

  const flush = () => {
    const trimmed = normalizeLineText(current);
    if (trimmed.length > 0) lines.push(trimmed);
    current = "";
  };

  const walkList = (listEl: Element) => {
    flush();
    const isOrdered = listEl.tagName === "OL";
    const startAttr = Number.parseInt(listEl.getAttribute("start") ?? "1", 10);
    let idx = Number.isFinite(startAttr) ? startAttr : 1;
    for (const child of Array.from(listEl.children)) {
      if (child.tagName === "LI") {
        const prefix = isOrdered ? `${idx}. ` : "• ";
        idx += 1;
        // Collect own text of <li> before nested lists.
        const itemClone = child.cloneNode(true) as Element;
        for (const nested of Array.from(
          itemClone.querySelectorAll(":scope > ul, :scope > ol"),
        )) {
          nested.remove();
        }
        const itemText = normalizeLineText(itemClone.textContent ?? "");
        if (itemText) lines.push(`${prefix}${itemText}`);
        for (const nested of Array.from(child.children)) {
          if (nested.tagName === "UL" || nested.tagName === "OL") {
            walkList(nested);
          }
        }
      } else if (child.tagName === "UL" || child.tagName === "OL") {
        walkList(child);
      }
    }
  };

  const walkNode = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      current += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName;
    if (tag === "BR") {
      flush();
      return;
    }
    if (tag === "UL" || tag === "OL") {
      walkList(el);
      return;
    }
    if (isWordListP(el)) {
      flush();
      const meta = parseWordListMeta(el);
      if (meta.text) {
        const prefix = meta.ordered ? "1. " : "• ";
        lines.push(`${prefix}${meta.text}`);
      }
      return;
    }
    if (CELL_BLOCK_TAGS.has(tag)) {
      flush();
      for (const child of Array.from(el.childNodes)) {
        walkNode(child);
      }
      flush();
      return;
    }
    for (const child of Array.from(el.childNodes)) {
      walkNode(child);
    }
  };

  // Handle consecutive Word ordered list paragraphs inside a cell with sequential numbering.
  let wordOrdCounter = 0;
  for (const child of Array.from(cell.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE && isWordListP(child as Element)) {
      flush();
      const meta = parseWordListMeta(child as Element);
      if (meta.ordered) {
        wordOrdCounter += 1;
        if (meta.text) lines.push(`${wordOrdCounter}. ${meta.text}`);
      } else {
        wordOrdCounter = 0;
        if (meta.text) lines.push(`• ${meta.text}`);
      }
    } else {
      wordOrdCounter = 0;
      walkNode(child);
    }
  }
  flush();

  return normalizeMultilineCell(lines);
}

function parsePositiveSpan(raw: string | null, maxRemaining: number): number {
  if (raw === null) return 1;
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(n)) return 1;
  if (n === 0) return Math.max(1, maxRemaining);
  if (n < 1) return 1;
  return Math.min(n, Math.max(1, maxRemaining));
}

function extractHtmlTableGrids(html: string): string[][][] {
  const root = createCleanedHtmlRoot(html);
  const tables = Array.from(root.querySelectorAll("table")).filter(
    (t) => t.parentElement?.closest("table") === null,
  );

  return tables.map((table) => {
    const rows = collectOrderedTableRows(table);
    const grid: Array<Array<string | undefined>> = Array.from(
      { length: rows.length },
      () => [],
    );

    for (let r = 0; r < rows.length; r++) {
      const tr = rows[r];
      const cells = Array.from(tr.children).filter(
        (c) => c.tagName === "TH" || c.tagName === "TD",
      );
      let c = 0;
      for (const cell of cells) {
        while (grid[r][c] !== undefined) {
          c += 1;
        }
        const colspan = parsePositiveSpan(cell.getAttribute("colspan"), 100);
        const rowspan = parsePositiveSpan(
          cell.getAttribute("rowspan"),
          rows.length - r,
        );
        const text = extractHtmlCellText(cell);
        for (let dr = 0; dr < rowspan; dr++) {
          for (let dc = 0; dc < colspan; dc++) {
            grid[r + dr][c + dc] = dr === 0 && dc === 0 ? text : "";
          }
        }
        c += colspan;
      }
    }

    const colCount = grid.reduce((max, row) => Math.max(max, row.length), 0);
    return grid.map((row) =>
      Array.from({ length: colCount }, (_, i) => row[i] ?? ""),
    );
  });
}

const SKIPPED_MARK_NODES = new Set([
  "EmphasisMark",
  "StrikethroughMark",
  "CodeMark",
  "LinkMark",
  "URL",
  "LinkTitle",
  "LinkLabel",
  "ListMark",
  "TaskMarker",
]);

function extractPlainTextFromLezerNode(
  node: SyntaxNode,
  source: string,
  fromBound = node.from,
  toBound = node.to,
): string {
  let out = "";
  let cursor = fromBound;

  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.to <= fromBound || child.from >= toBound) continue;
    const childFrom = Math.max(fromBound, child.from);
    const childTo = Math.min(toBound, child.to);
    if (childFrom > cursor) {
      out += source.slice(cursor, childFrom);
    }

    if (SKIPPED_MARK_NODES.has(child.name)) {
      // Skip syntax markers
    } else if (
      child.name === "HTMLTag" &&
      /^<br\s*\/?>$/i.test(source.slice(childFrom, childTo))
    ) {
      out += "\n";
    } else if (child.name === "Escape") {
      out +=
        child.to - child.from >= 2
          ? source.slice(child.from + 1, child.to)
          : source.slice(childFrom, childTo);
    } else if (child.name === "Entity") {
      out += decodeHtmlEntity(source.slice(childFrom, childTo));
    } else if (child.name === "InlineCode") {
      const marks = child.getChildren("CodeMark");
      if (marks.length >= 2) {
        out += source.slice(marks[0].to, marks[marks.length - 1].from);
      } else {
        out += source.slice(childFrom, childTo);
      }
    } else if (child.name === "Link") {
      const linkMarks = child.getChildren("LinkMark");
      if (linkMarks.length >= 2) {
        out += extractPlainTextFromLezerNode(
          child,
          source,
          Math.max(childFrom, linkMarks[0].to),
          Math.min(childTo, linkMarks[1].from),
        );
      } else {
        out += extractPlainTextFromLezerNode(child, source, childFrom, childTo);
      }
    } else if (child.name === "Image") {
      out += extractPlainTextFromLezerNode(child, source, childFrom, childTo);
    } else {
      out += extractPlainTextFromLezerNode(child, source, childFrom, childTo);
    }

    cursor = Math.max(cursor, childTo);
  }

  if (cursor < toBound) {
    out += source.slice(cursor, toBound);
  }
  return out;
}

function extractTableCellPlainTextFromTree(
  tableNode: SyntaxNode,
  markdown: string,
  from: number,
  to: number,
): string {
  if (from >= to) return "";
  const raw = extractPlainTextFromLezerNode(tableNode, markdown, from, to);
  // In GFM tables, `\|` inside inline code spans is also unescaped to `|`.
  const unescaped = raw.replace(/\\\|/g, "|");
  return normalizeMultilineCell(unescaped.split("\n"));
}

function extractMarkdownTableGrids(markdown: string): string[][][] {
  const tree = parseKalamosMarkdown(markdown);
  const grids: string[][][] = [];
  const docLines = markdown.split("\n");
  const lineOffsets: number[] = [];
  let off = 0;
  for (const line of docLines) {
    lineOffsets.push(off);
    off += line.length + 1;
  }

  const findLineIndex = (pos: number): number => {
    for (let i = 0; i < docLines.length; i++) {
      const start = lineOffsets[i];
      const end = start + docLines[i].length;
      if (pos >= start && pos <= end + 1) return i;
    }
    return docLines.length - 1;
  };

  tree.iterate({
    enter(node) {
      if (node.name !== "Table") return;
      const tableNode = node.node;
      const startLine = findLineIndex(node.from);
      const endLine = findLineIndex(Math.max(node.from, node.to - 1));
      const lines = [];
      for (let i = startLine; i <= endLine; i++) {
        lines.push({
          text: docLines[i],
          from: lineOffsets[i],
          to: lineOffsets[i] + docLines[i].length,
          lineNumber: i + 1,
        });
      }
      const parsed = parseTableFromLines(lines);
      if (!parsed) {
        grids.push([]);
        return false;
      }
      const allDataRows = [parsed.headerRow, ...parsed.bodyRows];
      const grid = allDataRows.map((row) => [
        ...row.cells.map((cell) =>
          extractTableCellPlainTextFromTree(
            tableNode,
            markdown,
            cell.contentFrom,
            cell.contentTo,
          ),
        ),
        ...row.overflowCellTexts.map((text) =>
          normalizeMultilineCell(
            text.replace(/\\\|/g, "|").split(/<br\s*\/?>/i),
          ),
        ),
      ]);
      grids.push(grid);
      return false;
    },
  });

  return grids;
}

// ---------------------------------------------------------------------------
// Invariant 3: List structure equivalence (count, depth, ordered/unordered, text)
// ---------------------------------------------------------------------------

interface ListItemSummary {
  ordered: boolean;
  depth: number;
  text: string;
}

const PSEUDO_UNORDERED_RE = /^(?:[-*+]\s+|(?:[・•●○▪■□◦‣⁃])\s*)(.+)$/;
const PSEUDO_ORDERED_RE = /^(?:(\d+)(?:[.)]\s+|[、．]\s*))(.+)$/;

interface PseudoLineMatch {
  ordered: boolean;
  number?: number;
  text: string;
}

function matchPseudoListLine(rawLine: string): PseudoLineMatch | null {
  const line = normalizeLineText(rawLine);
  if (!line) return null;
  const u = PSEUDO_UNORDERED_RE.exec(line);
  if (u) {
    const text = normalizeLineText(u[1]);
    return text ? { ordered: false, text } : null;
  }
  const o = PSEUDO_ORDERED_RE.exec(line);
  if (o) {
    const text = normalizeLineText(o[2]);
    const num = Number.parseInt(o[1], 10);
    return text && Number.isFinite(num)
      ? { ordered: true, number: num, text }
      : null;
  }
  return null;
}

function isConsistentPseudoRun(matches: PseudoLineMatch[]): boolean {
  if (matches.length < 2) return false;
  const ordered = matches[0].ordered;
  if (!matches.every((m) => m.ordered === ordered)) return false;
  if (ordered) {
    const nums = matches.map((m) => m.number ?? 0);
    const allOnes = nums.every((n) => n === 1);
    const sequential = nums.every(
      (n, idx) => idx === 0 || n === nums[idx - 1] + 1,
    );
    if (!allOnes && !sequential) return false;
  }
  return true;
}

function hasNestedBlock(el: Element): boolean {
  return (
    el.querySelector(
      "p, div, ul, ol, li, table, pre, blockquote, h1, h2, h3, h4, h5, h6, hr",
    ) !== null
  );
}

function splitElementLinesByBr(el: Element): string[] {
  const lines: string[] = [];
  let cur = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      cur += node.nodeValue ?? "";
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const childEl = node as Element;
      if (childEl.tagName === "BR") {
        lines.push(cur);
        cur = "";
      } else {
        for (const c of Array.from(childEl.childNodes)) walk(c);
      }
    }
  };
  for (const c of Array.from(el.childNodes)) walk(c);
  lines.push(cur);
  return lines.map((l) => normalizeLineText(l)).filter((l) => l.length > 0);
}

function extractOwnLiText(li: Element): string {
  const clone = li.cloneNode(true) as Element;
  for (const nested of Array.from(
    clone.querySelectorAll(":scope > ul, :scope > ol"),
  )) {
    nested.remove();
  }
  for (const input of Array.from(clone.querySelectorAll("input"))) {
    input.remove();
  }
  return normalizeLineText(clone.textContent ?? "");
}

function extractHtmlLists(html: string): ListItemSummary[] {
  const root = createCleanedHtmlRoot(html);
  const items: ListItemSummary[] = [];

  const walkSemanticList = (listEl: Element, depth: number) => {
    const ordered = listEl.tagName === "OL";
    for (const child of Array.from(listEl.children)) {
      if (child.tagName === "LI") {
        items.push({
          ordered,
          depth,
          text: extractOwnLiText(child),
        });
        for (const sub of Array.from(child.children)) {
          if (sub.tagName === "UL" || sub.tagName === "OL") {
            walkSemanticList(sub, depth + 1);
          }
        }
      } else if (child.tagName === "UL" || child.tagName === "OL") {
        // Google Docs invalid sibling nested list
        walkSemanticList(child, depth + 1);
      }
    }
  };

  const walkContainer = (container: Element) => {
    const children = Array.from(container.children);
    let i = 0;
    while (i < children.length) {
      const el = children[i];
      const tag = el.tagName;
      if (tag === "TABLE" || tag === "PRE") {
        i += 1;
        continue;
      }
      if (tag === "UL" || tag === "OL") {
        walkSemanticList(el, 1);
        i += 1;
        continue;
      }
      if (isWordListP(el)) {
        const meta = parseWordListMeta(el);
        items.push({
          ordered: meta.ordered,
          depth: meta.level,
          text: meta.text,
        });
        i += 1;
        continue;
      }

      // Check <br>-separated pseudo-list inside a single simple <p>/<div>.
      if ((tag === "P" || tag === "DIV") && !hasNestedBlock(el)) {
        const lines = splitElementLinesByBr(el);
        if (lines.length >= 2) {
          const parsed = lines.map(matchPseudoListLine);
          if (
            parsed.every((p): p is PseudoLineMatch => p !== null) &&
            isConsistentPseudoRun(parsed)
          ) {
            for (const p of parsed) {
              items.push({ ordered: p.ordered, depth: 1, text: p.text });
            }
            i += 1;
            continue;
          }
        }

        // Check consecutive sibling <p>/<div> single-line pseudo-list items.
        if (lines.length === 1) {
          const firstMatch = matchPseudoListLine(lines[0]);
          if (firstMatch) {
            const run: PseudoLineMatch[] = [firstMatch];
            let j = i + 1;
            while (j < children.length) {
              const sib = children[j];
              if (
                (sib.tagName !== "P" && sib.tagName !== "DIV") ||
                hasNestedBlock(sib)
              ) {
                break;
              }
              const sibLines = splitElementLinesByBr(sib);
              if (sibLines.length !== 1) break;
              const sibMatch = matchPseudoListLine(sibLines[0]);
              if (!sibMatch || sibMatch.ordered !== firstMatch.ordered) break;
              run.push(sibMatch);
              j += 1;
            }
            if (isConsistentPseudoRun(run)) {
              for (const p of run) {
                items.push({ ordered: p.ordered, depth: 1, text: p.text });
              }
              i = j;
              continue;
            }
          }
        }
      }

      walkContainer(el);
      i += 1;
    }
  };

  walkContainer(root);
  return items;
}

function extractMarkdownLists(markdown: string): ListItemSummary[] {
  const tree = parseKalamosMarkdown(markdown);
  const items: ListItemSummary[] = [];

  const extractListItemOwnText = (liNode: SyntaxNode): string => {
    const parts: string[] = [];
    for (let child = liNode.firstChild; child; child = child.nextSibling) {
      if (
        child.name === "ListMark" ||
        child.name === "BulletList" ||
        child.name === "OrderedList"
      ) {
        continue;
      }
      parts.push(extractPlainTextFromLezerNode(child, markdown));
    }
    return normalizeLineText(parts.join(" "));
  };

  const walkNode = (node: SyntaxNode, depth: number) => {
    if (node.name === "BulletList" || node.name === "OrderedList") {
      const ordered = node.name === "OrderedList";
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.name === "ListItem") {
          items.push({
            ordered,
            depth: depth + 1,
            text: extractListItemOwnText(child),
          });
          for (let sub = child.firstChild; sub; sub = sub.nextSibling) {
            if (sub.name === "BulletList" || sub.name === "OrderedList") {
              walkNode(sub, depth + 1);
            }
          }
        }
      }
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      walkNode(child, depth);
    }
  };

  walkNode(tree.topNode, 0);
  return items;
}

// ---------------------------------------------------------------------------
// Unified structural invariant assertion
// ---------------------------------------------------------------------------

function assertStructuralInvariants(
  html: string,
  markdown: string,
  contextLabel: string,
): void {
  const diag = `\n--- Context: ${contextLabel} ---\nHTML:\n${html}\n\nMarkdown:\n${markdown}\n`;

  // 1. No HTML tags except <br>.
  const disallowedHtml = findDisallowedHtmlNodes(markdown);
  expect(disallowedHtml, `Disallowed HTML in output${diag}`).toEqual([]);

  // 2. Table 2D grid equivalence (rows, columns, and every cell's plain text + line breaks).
  const expectedTables = extractHtmlTableGrids(html);
  const actualTables = extractMarkdownTableGrids(markdown);
  expect(actualTables.length, `Table count mismatch${diag}`).toBe(
    expectedTables.length,
  );
  for (let t = 0; t < expectedTables.length; t++) {
    const expGrid = expectedTables[t];
    const actGrid = actualTables[t];
    expect(actGrid.length, `Table #${t} row count mismatch${diag}`).toBe(
      expGrid.length,
    );
    for (let r = 0; r < expGrid.length; r++) {
      expect(
        actGrid[r]?.length,
        `Table #${t} row ${r} column count mismatch${diag}`,
      ).toBe(expGrid[r].length);
    }
    expect(actGrid, `Table #${t} 2D grid content mismatch${diag}`).toEqual(
      expGrid,
    );
  }

  // 3. List item count, nesting depth, ordered/unordered kind, and text equivalence.
  const expectedLists = extractHtmlLists(html);
  const actualLists = extractMarkdownLists(markdown);
  expect(actualLists, `List structure mismatch${diag}`).toEqual(expectedLists);
}

// ---------------------------------------------------------------------------
// 1. Fixture corpus tests (all 8 sources x table & list)
// ---------------------------------------------------------------------------

describe("#194 Smart Paste structural invariants on real-world fixtures", () => {
  it("covers all 8 required sources with both table and list fixtures", () => {
    const names = new Set(FIXTURES.map((f) => f.name));
    const requiredSources = [
      "google-docs",
      "google-sheets",
      "excel",
      "word",
      "notion",
      "confluence",
      "web",
      "github",
    ];
    for (const src of requiredSources) {
      expect(names.has(`${src}-table.html`), `missing ${src}-table.html`).toBe(
        true,
      );
      expect(names.has(`${src}-list.html`), `missing ${src}-list.html`).toBe(
        true,
      );
    }
  });

  for (const fixture of FIXTURES) {
    it(`preserves structure and emits no disallowed HTML for ${fixture.name}`, () => {
      const md = convertHtmlToMarkdown(fixture.html);
      assertStructuralInvariants(fixture.html, md, `fixture:${fixture.name}`);
    });
  }
});

// ---------------------------------------------------------------------------
// 2. Deterministic fixed-seed property-based tests (tables & lists)
// ---------------------------------------------------------------------------

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

const SAMPLE_TOKENS = [
  "Alpha",
  "Beta",
  "Gamma",
  "Delta",
  "項目",
  "數值",
  "備註",
  "確認",
  "進度",
  "現場",
  "連絡",
  "手順",
  "Item1",
  "Row2",
  "Col3",
] as const;

function randomPhrase(rng: () => number, allowPipe: boolean): string {
  const count = randInt(rng, 1, 2);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    parts.push(pick(rng, SAMPLE_TOKENS));
  }
  if (allowPipe && rng() < 0.35) {
    return `${parts[0]} | ${pick(rng, SAMPLE_TOKENS)}`;
  }
  return parts.join(" ");
}

function randomInlineHtml(rng: () => number, allowPipe: boolean): string {
  const phrase = randomPhrase(rng, allowPipe);
  const style = randInt(rng, 0, 5);
  if (style === 1) return `<strong>${phrase}</strong>`;
  if (style === 2) return `<em>${phrase}</em>`;
  if (style === 3) return `<code>${randomPhrase(rng, false)}</code>`;
  if (style === 4) return `<a href="https://example.com/item">${phrase}</a>`;
  return phrase;
}

function randomCellInnerHtml(rng: () => number, isHeader: boolean): string {
  const roll = rng();
  if (roll < 0.14) {
    // Empty cell (or nbsp)
    return rng() < 0.5 ? "" : "&nbsp;";
  }
  if (roll < 0.36) {
    // Multi-line with <br>
    const lineCount = randInt(rng, 2, 3);
    return Array.from({ length: lineCount }, () =>
      randomInlineHtml(rng, true),
    ).join("<br>");
  }
  if (roll < 0.52) {
    // Multiple <p> paragraphs
    const pCount = randInt(rng, 2, 3);
    return Array.from(
      { length: pCount },
      () => `<p>${randomInlineHtml(rng, true)}</p>`,
    ).join("");
  }
  if (!isHeader && roll < 0.68) {
    // Unordered or ordered list inside cell
    const tag = rng() < 0.5 ? "ul" : "ol";
    const startAttr = tag === "ol" && rng() < 0.3 ? ' start="3"' : "";
    const count = randInt(rng, 2, 3);
    const lis = Array.from(
      { length: count },
      () => `<li>${randomPhrase(rng, true)}</li>`,
    ).join("");
    return `<${tag}${startAttr}>${lis}</${tag}>`;
  }
  return randomInlineHtml(rng, true);
}

function generateRandomTableHtml(seed: number): string {
  const rng = createPrng(seed);
  const rows = randInt(rng, 2, 5);
  const cols = randInt(rng, 2, 5);
  const useThead = rng() < 0.6;
  const occupied: boolean[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => false),
  );
  const alignments = Array.from({ length: cols }, () =>
    pick(rng, ["", "left", "center", "right"] as const),
  );

  const rowHtmls: string[] = [];
  for (let r = 0; r < rows; r++) {
    const cellTag = useThead && r === 0 ? "th" : "td";
    const parts: string[] = [];
    let c = 0;
    while (c < cols) {
      if (occupied[r][c]) {
        c += 1;
        continue;
      }
      // Compute max available colspan from (r, c)
      let maxColSpan = 1;
      while (
        c + maxColSpan < cols &&
        !occupied[r][c + maxColSpan] &&
        maxColSpan < 3
      ) {
        maxColSpan += 1;
      }
      const colspan = rng() < 0.3 ? randInt(rng, 1, maxColSpan) : 1;

      // Compute max available rowspan across [c, c + colspan)
      // Do not span across <thead> into <tbody> when useThead is true.
      const maxRowLimit = useThead && r === 0 ? 1 : Math.min(3, rows - r);
      let maxRowSpan = 1;
      while (maxRowSpan < maxRowLimit) {
        let free = true;
        for (let dc = 0; dc < colspan; dc++) {
          if (occupied[r + maxRowSpan][c + dc]) free = false;
        }
        if (!free) break;
        maxRowSpan += 1;
      }
      const rowspan = rng() < 0.3 ? randInt(rng, 1, maxRowSpan) : 1;

      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          occupied[r + dr][c + dc] = true;
        }
      }

      const attrs: string[] = [];
      if (colspan > 1) attrs.push(`colspan="${colspan}"`);
      if (rowspan > 1) attrs.push(`rowspan="${rowspan}"`);
      if (r === 0 && alignments[c]) attrs.push(`align="${alignments[c]}"`);
      const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
      const inner = randomCellInnerHtml(rng, r === 0);
      parts.push(`<${cellTag}${attrStr}>${inner}</${cellTag}>`);
      c += colspan;
    }
    rowHtmls.push(`<tr>${parts.join("")}</tr>`);
  }

  if (useThead) {
    return `<table><thead>${rowHtmls[0]}</thead><tbody>${rowHtmls.slice(1).join("")}</tbody></table>`;
  }
  return `<table><tbody>${rowHtmls.join("")}</tbody></table>`;
}

function generateRandomSemanticListHtml(
  rng: () => number,
  depth: number,
  maxDepth: number,
): string {
  const tag = rng() < 0.5 ? "ul" : "ol";
  const startAttr =
    tag === "ol" && depth === 1 && rng() < 0.25 ? ' start="2"' : "";
  const count = randInt(rng, 1, 3);
  const useSiblingNesting = depth === 1 && rng() < 0.25;
  const wrapP = rng() < 0.35;

  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const content = randomInlineHtml(rng, false);
    const body = wrapP ? `<p>${content}</p>` : content;
    const shouldNest = depth < maxDepth && rng() < 0.45;
    if (shouldNest) {
      const sub = generateRandomSemanticListHtml(rng, depth + 1, maxDepth);
      if (useSiblingNesting) {
        parts.push(`<li>${body}</li>${sub}`);
      } else {
        parts.push(`<li>${body}${sub}</li>`);
      }
    } else {
      parts.push(`<li>${body}</li>`);
    }
  }
  return `<${tag}${startAttr}>${parts.join("")}</${tag}>`;
}

function generateRandomPseudoListHtml(rng: () => number): string {
  const count = randInt(rng, 2, 4);
  const mode = randInt(rng, 0, 2);
  const useBr = rng() < 0.5;
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    const phrase = randomPhrase(rng, false);
    if (mode === 0) {
      const marker = pick(rng, ["- ", "* "] as const);
      lines.push(`${marker}${phrase}`);
    } else if (mode === 1) {
      const marker = pick(rng, ["・", "• ", "● "] as const);
      lines.push(`${marker}${phrase}`);
    } else {
      lines.push(`${i + 1}. ${phrase}`);
    }
  }
  if (useBr) {
    return `<div>${lines.join("<br>")}</div>`;
  }
  return lines.map((line) => `<p>${line}</p>`).join("");
}

function generateRandomListHtml(seed: number): string {
  const rng = createPrng(seed);
  if (rng() < 0.35) {
    return generateRandomPseudoListHtml(rng);
  }
  const maxDepth = randInt(rng, 1, 4);
  return generateRandomSemanticListHtml(rng, 1, maxDepth);
}

describe("#194 Smart Paste fixed-seed property-based structural invariants", () => {
  const TABLE_BASE_SEED = 0x194a0001;
  const TABLE_CASES = 60;

  it(`satisfies all table invariants across ${TABLE_CASES} seeded random tables (base seed=${TABLE_BASE_SEED})`, () => {
    for (let i = 0; i < TABLE_CASES; i++) {
      const caseSeed = TABLE_BASE_SEED + i;
      const html = generateRandomTableHtml(caseSeed);
      const md = convertHtmlToMarkdown(html);
      assertStructuralInvariants(
        html,
        md,
        `property:table case=${i} seed=${caseSeed}`,
      );
    }
  });

  const LIST_BASE_SEED = 0x194b0001;
  const LIST_CASES = 60;

  it(`satisfies all list invariants across ${LIST_CASES} seeded random lists (base seed=${LIST_BASE_SEED})`, () => {
    for (let i = 0; i < LIST_CASES; i++) {
      const caseSeed = LIST_BASE_SEED + i;
      const html = generateRandomListHtml(caseSeed);
      const md = convertHtmlToMarkdown(html);
      assertStructuralInvariants(
        html,
        md,
        `property:list case=${i} seed=${caseSeed}`,
      );
    }
  });
});
