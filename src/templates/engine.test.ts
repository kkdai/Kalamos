import { describe, expect, it } from "vitest";
import {
  buildTemplateVariables,
  cursorOffsetAfterFrontMatter,
  extractFrontMatterFilename,
  findNonConflictingFilename,
  renderTemplate,
  sanitizeTemplateFilename,
  slugifyTitle,
  substituteTemplateVariables,
} from "./engine";
import enSample from "./samples/en.md?raw";
import zhTwSample from "./samples/zh-TW.md?raw";

describe("slugifyTitle", () => {
  it("converts ASCII titles to lowercase hyphenated slugs", () => {
    expect(slugifyTitle("Hello World")).toBe("hello-world");
    expect(slugifyTitle("  Hello,   World!  ")).toBe("hello-world");
    expect(slugifyTitle("TypeScript 5.6 & Tauri 2.0")).toBe(
      "typescript-5-6-tauri-2-0",
    );
  });

  it("strips Latin accents without breaking CJK characters", () => {
    expect(slugifyTitle("Café Résumé")).toBe("cafe-resume");
    expect(slugifyTitle("我的第一篇部落格文章")).toBe("我的第一篇部落格文章");
    expect(slugifyTitle("使用 Rust 與 Tauri：打造編輯器（上）")).toBe(
      "使用-rust-與-tauri-打造編輯器-上",
    );
    expect(slugifyTitle("ＡＢＣ　１２３")).toBe("abc-123");
  });

  it("falls back to untitled when no letters or digits remain", () => {
    expect(slugifyTitle("")).toBe("untitled");
    expect(slugifyTitle("   ")).toBe("untitled");
    expect(slugifyTitle("!!! --- ???")).toBe("untitled");
    expect(slugifyTitle("🎉🚀")).toBe("untitled");
  });

  it("truncates overly long slugs cleanly", () => {
    const longTitle = `${"word-".repeat(30)}end`;
    const slug = slugifyTitle(longTitle);
    expect(Array.from(slug).length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("template variable substitution", () => {
  const fixedDate = new Date(2026, 11, 6, 9, 5, 42); // 2026-12-06 09:05:42 local

  it("builds all date, time, title, and slug variables", () => {
    const vars = buildTemplateVariables("  Hello World  ", fixedDate);
    expect(vars).toEqual({
      title: "Hello World",
      slug: "hello-world",
      date: "2026-12-06",
      datetime: "2026-12-06T09:05:42",
      year: "2026",
      month: "12",
      day: "06",
    });
  });

  it("replaces known variables and leaves unknown or prototype keys verbatim", () => {
    const vars = buildTemplateVariables("Hello World", fixedDate);
    const input =
      "{{title}} | {{slug}} | {{date}} | {{datetime}} | {{year}}/{{month}}/{{day}} | {{unknown}} | {{toString}} | {{constructor}} | {{ title }}";
    expect(substituteTemplateVariables(input, vars)).toBe(
      "Hello World | hello-world | 2026-12-06 | 2026-12-06T09:05:42 | 2026/12/06 | {{unknown}} | {{toString}} | {{constructor}} | {{ title }}",
    );
  });
});

describe("extractFrontMatterFilename", () => {
  it("extracts quoted and unquoted kalamos-filename and removes that line", () => {
    const raw = [
      "---",
      'title: "{{title}}"',
      'kalamos-filename: "{{date}}-{{slug}}.md"',
      "tags: []",
      "---",
      "",
      "# {{title}}",
      "",
    ].join("\n");

    const extracted = extractFrontMatterFilename(raw);
    expect(extracted.filenameTemplate).toBe("{{date}}-{{slug}}.md");
    expect(extracted.contentWithoutDirective).toBe(
      [
        "---",
        'title: "{{title}}"',
        "tags: []",
        "---",
        "",
        "# {{title}}",
        "",
      ].join("\n"),
    );
  });

  it("supports single-quoted values and unquoted values with inline comments", () => {
    const singleQuoted =
      "---\nkalamos-filename: '{{date}}-{{slug}}.md'\ntitle: test\n---\n";
    expect(extractFrontMatterFilename(singleQuoted).filenameTemplate).toBe(
      "{{date}}-{{slug}}.md",
    );

    const unquoted =
      "---\nkalamos-filename: {{date}}-note.md # auto name\ntitle: test\n---\n";
    expect(extractFrontMatterFilename(unquoted).filenameTemplate).toBe(
      "{{date}}-note.md",
    );
  });

  it("removes empty front matter block when kalamos-filename was the only field", () => {
    const raw = [
      "---",
      'kalamos-filename: "{{date}}-{{slug}}.md"',
      "---",
      "",
      "# {{title}}",
      "",
    ].join("\n");
    const extracted = extractFrontMatterFilename(raw);
    expect(extracted.filenameTemplate).toBe("{{date}}-{{slug}}.md");
    expect(extracted.contentWithoutDirective).toBe("# {{title}}\n");
  });

  it("ignores kalamos-filename outside leading front matter", () => {
    const raw = [
      "# Note",
      "",
      'kalamos-filename: "not-front-matter.md"',
      "",
    ].join("\n");
    const extracted = extractFrontMatterFilename(raw);
    expect(extracted.filenameTemplate).toBeNull();
    expect(extracted.contentWithoutDirective).toBe(raw);
  });

  it("preserves CRLF line endings when removing kalamos-filename", () => {
    const raw =
      '---\r\ntitle: "{{title}}"\r\nkalamos-filename: "{{date}}-{{slug}}.md"\r\n---\r\n\r\nBody\r\n';
    const extracted = extractFrontMatterFilename(raw);
    expect(extracted.filenameTemplate).toBe("{{date}}-{{slug}}.md");
    expect(extracted.contentWithoutDirective).toBe(
      '---\r\ntitle: "{{title}}"\r\n---\r\n\r\nBody\r\n',
    );
  });
});

describe("sanitizeTemplateFilename", () => {
  it("keeps safe Markdown filenames and adds .md when missing", () => {
    expect(sanitizeTemplateFilename("2026-12-06-hello-world.md")).toBe(
      "2026-12-06-hello-world.md",
    );
    expect(sanitizeTemplateFilename("2026-12-06-我的文章.md")).toBe(
      "2026-12-06-我的文章.md",
    );
    expect(sanitizeTemplateFilename("2026-12-06-post")).toBe(
      "2026-12-06-post.md",
    );
    expect(sanitizeTemplateFilename("notes.markdown")).toBe("notes.markdown");
  });

  it("sanitizes path traversal, illegal Windows chars, and reserved device names", () => {
    expect(sanitizeTemplateFilename("../../etc/passwd.md")).toBe(
      "etc-passwd.md",
    );
    expect(sanitizeTemplateFilename('a:b*c?"d<e>f|g.md')).toBe(
      "a-b-c-d-e-f-g.md",
    );
    expect(sanitizeTemplateFilename("CON.md")).toBe("_CON.md");
    expect(sanitizeTemplateFilename("nul")).toBe("_nul.md");
    expect(sanitizeTemplateFilename("   ...   ")).toBe("untitled.md");
  });
});

describe("cursorOffsetAfterFrontMatter", () => {
  it("places cursor at the first body line after front matter", () => {
    const doc = '---\ntitle: "Hello"\n---\n\n# Hello\n';
    const offset = cursorOffsetAfterFrontMatter(doc);
    expect(doc.slice(offset)).toBe("# Hello\n");
  });

  it("handles immediate body line, blank-only body, and no front matter", () => {
    const tight = "---\ntitle: Hi\n---\nFirst line";
    expect(tight.slice(cursorOffsetAfterFrontMatter(tight))).toBe("First line");

    const blankBody = "---\ntitle: Hi\n---\n\n";
    expect(cursorOffsetAfterFrontMatter(blankBody)).toBe(blankBody.length);

    expect(cursorOffsetAfterFrontMatter("# Plain doc\n")).toBe(0);
  });
});

describe("findNonConflictingFilename", () => {
  it("suggests -2, -3, ... skipping existing files", async () => {
    const existing = new Set([
      "/tmp/kalamos-test/blog/2026-12-06-hello-world.md",
      "/tmp/kalamos-test/blog/2026-12-06-hello-world-2.md",
    ]);
    const suggested = await findNonConflictingFilename(
      "/tmp/kalamos-test/blog",
      "2026-12-06-hello-world.md",
      async (p) => existing.has(p),
    );
    expect(suggested).toBe("2026-12-06-hello-world-3.md");

    const incremented = await findNonConflictingFilename(
      "/tmp/kalamos-test/blog",
      "post-2.md",
      async () => false,
    );
    expect(incremented).toBe("post-3.md");
  });
});

describe("renderTemplate with built-in sample templates", () => {
  it("renders zh-TW and en sample templates per #187 acceptance criteria", () => {
    const fixedDate = new Date(2026, 11, 6, 14, 30, 0);
    for (const sample of [zhTwSample, enSample]) {
      const rendered = renderTemplate(sample, "Hello World", fixedDate);
      expect(rendered.filename).toBe("2026-12-06-hello-world.md");
      expect(rendered.content).toContain('title: "Hello World"');
      expect(rendered.content).toContain("date: 2026-12-06");
      expect(rendered.content).not.toContain("kalamos-filename");
      expect(rendered.content.slice(rendered.cursorOffset)).toBe(
        "# Hello World\n\n",
      );
    }
  });
});
