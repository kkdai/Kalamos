import { describe, expect, it } from "vitest";
import { buildExportHtml } from "./html";
import { PRINT_CSS } from "./print-css";

/**
 * Vitest stubs `.css` imports (even with `?raw`), so load `tokens.css` directly
 * from disk via `node:fs` (dynamic specifier avoids requiring `@types/node`).
 */
async function loadTokensCss(): Promise<string> {
  const fsModule = "node:fs";
  const pathModule = "node:path";
  const urlModule = "node:url";
  const [{ readFileSync }, { dirname, resolve }, { fileURLToPath }] =
    (await Promise.all([
      import(/* @vite-ignore */ fsModule),
      import(/* @vite-ignore */ pathModule),
      import(/* @vite-ignore */ urlModule),
    ])) as [
      { readFileSync: (path: string, encoding: "utf8") => string },
      {
        dirname: (p: string) => string;
        resolve: (...paths: string[]) => string;
      },
      { fileURLToPath: (url: string) => string },
    ];
  const currentDir = dirname(fileURLToPath(import.meta.url));
  return readFileSync(resolve(currentDir, "../styles/tokens.css"), "utf8");
}

const tokensCss = await loadTokensCss();

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseFontList(value: string): string[] {
  const fonts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      fonts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) fonts.push(current);
  return fonts.map((entry) => {
    const trimmed = entry.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed.slice(1, -1);
    }
    return trimmed;
  });
}

function extractTokenFontList(css: string, varName: string): string[] {
  const cleaned = stripCssComments(css);
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `(?:^|[;{\\s])${escaped}\\s*:\\s*([^;}]+)(?:;|})`,
  ).exec(cleaned);
  if (!match) {
    throw new Error(`CSS custom property ${varName} not found in tokens.css`);
  }
  return parseFontList(match[1]);
}

function extractRuleFontList(css: string, targetSelector: string): string[] {
  const cleaned = stripCssComments(css);
  const want = normalizeSelector(targetSelector);
  const matches: string[][] = [];
  for (const block of cleaned.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = normalizeSelector(block[1]);
    if (sel.startsWith("@") || sel !== want) continue;
    const fontMatch = /(?:^|;|\s)font-family\s*:\s*([^;]+)(?:;|$)/.exec(
      block[2],
    );
    if (fontMatch) {
      matches.push(parseFontList(fontMatch[1]));
    }
  }
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 font-family rule for "${want}", found ${matches.length}`,
    );
  }
  return matches[0];
}

describe("PRINT_CSS font-family alignment (#156)", () => {
  it("matches --k-font-body in .k-export (including Windows fallbacks)", () => {
    const tokenFonts = extractTokenFontList(tokensCss, "--k-font-body");
    const printFonts = extractRuleFontList(PRINT_CSS, ".k-export");
    expect(tokenFonts.length).toBeGreaterThan(0);
    expect(printFonts).toEqual(tokenFonts);
    expect(printFonts.indexOf("Noto Serif TC")).toBeLessThan(
      printFonts.indexOf("Songti TC"),
    );
    expect(printFonts.indexOf("Georgia")).toBeLessThan(
      printFonts.indexOf("Songti TC"),
    );
    expect(printFonts).toContain("Microsoft JhengHei UI");
    expect(printFonts).toContain("Microsoft JhengHei");
  });

  it("matches --k-font-ui in headings (h1-h6, including Windows fallbacks)", () => {
    const tokenFonts = extractTokenFontList(tokensCss, "--k-font-ui");
    const printFonts = extractRuleFontList(PRINT_CSS, "h1, h2, h3, h4, h5, h6");
    expect(tokenFonts.length).toBeGreaterThan(0);
    expect(printFonts).toEqual(tokenFonts);
    expect(printFonts).toContain("Segoe UI");
    expect(printFonts).toContain("Microsoft JhengHei UI");
    expect(printFonts).toContain("Microsoft JhengHei");
  });

  it("matches --k-font-mono in code and pre (including Windows fallbacks)", () => {
    const tokenFonts = extractTokenFontList(tokensCss, "--k-font-mono");
    const printFonts = extractRuleFontList(PRINT_CSS, "code, pre");
    expect(tokenFonts.length).toBeGreaterThan(0);
    expect(printFonts).toEqual(tokenFonts);
    expect(printFonts).toContain("Cascadia Mono");
    expect(printFonts).toContain("Cascadia Code");
    expect(printFonts).toContain("Consolas");
  });

  it("embeds matching font stacks in buildExportHtml output", async () => {
    const { html } = await buildExportHtml("# 標題\n\n內文 `code`\n", {
      title: "doc",
      docPath: null,
    });
    const styleMatch = /<style>\s*([\s\S]*?)\s*<\/style>/.exec(html);
    expect(styleMatch).not.toBeNull();
    const embeddedCss = styleMatch![1];
    expect(extractRuleFontList(embeddedCss, ".k-export")).toEqual(
      extractTokenFontList(tokensCss, "--k-font-body"),
    );
    expect(extractRuleFontList(embeddedCss, "h1, h2, h3, h4, h5, h6")).toEqual(
      extractTokenFontList(tokensCss, "--k-font-ui"),
    );
    expect(extractRuleFontList(embeddedCss, "code, pre")).toEqual(
      extractTokenFontList(tokensCss, "--k-font-mono"),
    );
  });
});
