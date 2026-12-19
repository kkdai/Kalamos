import { beforeEach, describe, expect, it } from "vitest";
import {
  type AppError,
  clearRecovery,
  createFile,
  DEFAULT_SETTINGS,
  type FsChangedPayload,
  getMockAssetFiles,
  getSettings,
  importImageBytes,
  listFiles,
  listMarkdownPaths,
  listRecovery,
  listSourcePaths,
  listThemes,
  MAX_SNIPPET_SOURCE_BYTES,
  onFsChanged,
  openFile,
  readSourceFile,
  readThemeCss,
  readTree,
  renamePath,
  resetMockState,
  saveFile,
  seedMockCustomTheme,
  seedMockDir,
  seedMockFile,
  seedMockUploadSettings,
  setSettings,
  trashPath,
  triggerMockFsChanged,
  watchFolder,
  writeRecovery,
} from "./ipc";

describe("ipc in-memory mock (api.yaml contract)", () => {
  beforeEach(() => {
    resetMockState();
  });

  it("saves and opens files preserving exact CRLF, no trailing newline, and Chinese UTF-8 bytes", async () => {
    const content = "# 蘆葦筆 Kalamos\r\n\r\n中英混寫 **粗體**，最後一行無換行";
    const expectedBytes = new TextEncoder().encode(content).byteLength;

    const meta = await saveFile("/tmp/notes/a.md", content);
    expect(meta.path).toBe("/tmp/notes/a.md");
    expect(meta.size).toBe(expectedBytes);
    expect(meta.mtimeMs).toBeGreaterThan(0);

    const loaded = await openFile("/tmp/notes/a.md");
    expect(loaded).toBe(content);
  });

  it("rejects open_file and save_file with AppError matching api.yaml", async () => {
    await expect(openFile("/tmp/missing.md")).rejects.toMatchObject({
      kind: "NotFound",
    } satisfies Partial<AppError>);

    await expect(openFile("")).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);

    await expect(saveFile("   ", "hello")).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);
  });

  it("manages recovery entries sorted newest-first and clears them", async () => {
    expect(await listRecovery()).toEqual([]);

    await writeRecovery("doc-1", "# Untitled 1", null);
    await writeRecovery("doc-2", "# Named 2\r\nLine 2", "/tmp/notes/b.md");

    const list = await listRecovery();
    expect(list).toHaveLength(2);
    expect(list[0].docId).toBe("doc-2");
    expect(list[0].path).toBe("/tmp/notes/b.md");
    expect(list[0].content).toBe("# Named 2\r\nLine 2");
    expect(list[1].docId).toBe("doc-1");
    expect(list[1].path).toBeNull();
    expect(list[0].savedAtMs).toBeGreaterThan(list[1].savedAtMs);

    await clearRecovery("doc-2");
    const afterClear = await listRecovery();
    expect(afterClear).toHaveLength(1);
    expect(afterClear[0].docId).toBe("doc-1");
  });

  it("reads default settings and persists updated settings", async () => {
    const initial = await getSettings();
    expect(initial).toEqual(DEFAULT_SETTINGS);

    const updated = {
      theme: "melan",
      lastFolder: "/tmp/kalamos-test/Notes",
      sidebarVisible: true,
      sidebarTab: "outline" as const,
      sourceMode: true,
      codeLineNumbers: true,
      mathAutoNumber: true,
      imageRootDir: "/tmp/kalamos-test/blog",
    };
    await setSettings(updated);
    // Fields absent from older settings files get their defaults.
    expect(await getSettings()).toEqual({
      ...updated,
      imageSaveDir: "",
      systemDarkTheme: "melan",
      focusMode: false,
      typewriterMode: false,
      uploadCommand: null,
      uploadArgs: [],
      uploadOnInsert: false,
      autoPairBrackets: true,
      autoPairMarkdown: true,
      smartPaste: true,
      slashMenu: true,
      startupBehavior: "restoreFolder",
      autoSave: true,
      autoCheckUpdates: true,
      fontSize: 17,
      contentWidth: 720,
      recentFiles: [],
      historyEnabled: true,
      historyMaxVersions: 50,
      historyMaxTotalMb: 200,
      welcomeShown: true,
      openTabs: [],
      activeTab: null,
      templatesDir: null,
      seenNotices: ["auto-pair-markdown", "image-save-dir-overrides-upload"],
    });

    await setSettings({ ...updated, focusMode: true, typewriterMode: true });
    expect(await getSettings()).toMatchObject({
      focusMode: true,
      typewriterMode: true,
    });

    // #104: listMarkdownPaths lists only Markdown files and skips hidden/node_modules.
    seedMockDir("/tmp/kalamos-test/qo");
    seedMockFile("/tmp/kalamos-test/qo/a.md", "# A");
    seedMockFile("/tmp/kalamos-test/qo/sub/b.markdown", "# B");
    seedMockFile("/tmp/kalamos-test/qo/.hidden/c.md", "# Hidden");
    seedMockFile("/tmp/kalamos-test/qo/node_modules/pkg/d.md", "# Pkg");
    seedMockFile("/tmp/kalamos-test/qo/notes.txt", "txt");
    const listed = await listMarkdownPaths("/tmp/kalamos-test/qo");
    expect(listed).toEqual({
      paths: [
        "/tmp/kalamos-test/qo/a.md",
        "/tmp/kalamos-test/qo/sub/b.markdown",
      ],
      truncated: false,
    });

    // IM-05: the app can never set the upload command / args (only the file can)…
    await setSettings({
      ...updated,
      uploadCommand: "/bin/sh",
      uploadArgs: ["-c", "touch /tmp/kalamos-test/pwned"],
      uploadOnInsert: true,
    });
    expect(await getSettings()).toMatchObject({
      uploadCommand: null,
      uploadArgs: [],
      uploadOnInsert: true,
    });
    // …and app writes keep what the user put in the file.
    seedMockUploadSettings("/tmp/kalamos-test/bin/picgo", ["upload"]);
    await setSettings({
      ...(await getSettings()),
      uploadCommand: null,
      uploadArgs: [],
      theme: "papyros",
    });
    expect(await getSettings()).toMatchObject({
      theme: "papyros",
      uploadCommand: "/tmp/kalamos-test/bin/picgo",
      uploadArgs: ["upload"],
    });
  });

  it("preloads /demo folder with mixed CJK/English, H1-H6 headings, and a subfolder", async () => {
    const tree = await readTree("/demo");
    expect(tree.kind).toBe("dir");
    expect(tree.path).toBe("/demo");
    expect(tree.children).toBeDefined();

    // First child is subfolder "guides", followed by markdown files
    expect(tree.children![0].kind).toBe("dir");
    expect(tree.children![0].name).toBe("guides");
    expect(tree.children![0].children).toHaveLength(1);
    expect(tree.children![0].children![0].path).toBe(
      "/demo/guides/shortcuts.md",
    );

    const welcomeContent = await openFile("/demo/welcome.md");
    for (const prefix of ["# ", "## ", "### ", "#### ", "##### ", "###### "]) {
      expect(welcomeContent).toContain(prefix);
    }
  });

  it("readTree filters hidden, .git, node_modules, non-md files and sorts dirs first then case-insensitive", async () => {
    seedMockDir("/work/.git");
    seedMockFile("/work/.git/config.md", "# git");
    seedMockFile("/work/node_modules/pkg/readme.md", "# npm");
    seedMockFile("/work/.hidden.md", "# hidden");
    seedMockFile("/work/photo.png", "binary");
    seedMockDir("/work/zeta");
    seedMockDir("/work/Alpha");
    seedMockFile("/work/Alpha/doc.MARKDOWN", "# Doc");
    seedMockFile("/work/beta.md", "# Beta");
    seedMockFile("/work/apple.md", "# Apple");
    seedMockFile("/work/Banana.markdown", "# Banana");

    const tree = await readTree("/work");
    expect(tree.children?.map((c) => `${c.kind}:${c.name}`)).toEqual([
      "dir:Alpha",
      "dir:zeta",
      "file:apple.md",
      "file:Banana.markdown",
      "file:beta.md",
    ]);
  });

  it("listFiles sorts by mtimeMs desc and truncates excerpt to 120 chars without breaking CJK", async () => {
    const longCjk = `\n\n  # ${"蘆葦筆莎草紙".repeat(25)}結尾`;
    seedMockFile("/vault/older.md", "# 舊筆記\n第二行", 1000);
    seedMockFile("/vault/sub/newer.md", longCjk, 2000);

    const files = await listFiles("/vault");
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("/vault/sub/newer.md");
    expect(Array.from(files[0].excerpt)).toHaveLength(120);
    expect(files[1].path).toBe("/vault/older.md");
    expect(files[1].excerpt).toBe("# 舊筆記");
  });

  it("supports createFile (with AlreadyExists error), renamePath, trashPath, watchFolder, and onFsChanged", async () => {
    const created = await createFile("/demo/created.md");
    expect(created.path).toBe("/demo/created.md");
    expect(created.size).toBe(0);

    await expect(createFile("/demo/created.md")).rejects.toMatchObject({
      kind: "AlreadyExists",
    } satisfies Partial<AppError>);

    await renamePath("/demo/created.md", "/demo/renamed.md");
    await expect(openFile("/demo/created.md")).rejects.toMatchObject({
      kind: "NotFound",
    } satisfies Partial<AppError>);
    expect(await openFile("/demo/renamed.md")).toBe("");

    await trashPath("/demo/renamed.md");
    await expect(openFile("/demo/renamed.md")).rejects.toMatchObject({
      kind: "NotFound",
    } satisfies Partial<AppError>);

    await watchFolder("/demo");
    const received: FsChangedPayload[] = [];
    const unlisten = await onFsChanged((payload) => {
      received.push(payload);
    });
    await triggerMockFsChanged({ root: "/demo", paths: ["/demo/welcome.md"] });
    expect(received).toEqual([{ root: "/demo", paths: ["/demo/welcome.md"] }]);
    unlisten();
  });

  it("lists built-in and custom themes and reads custom theme CSS with path validation", async () => {
    const themes = await listThemes();
    expect(themes).toEqual([
      { id: "papyros", name: "Papyros", builtin: true },
      { id: "melan", name: "Melan", builtin: true },
      { id: "nyx", name: "Nyx", builtin: true },
      { id: "custom:night", name: "night", builtin: false },
    ]);

    const nightCss = await readThemeCss("custom:night");
    expect(nightCss).toContain("--k-bg");

    seedMockCustomTheme("amber", ":root { --k-accent: #d98a63; }");
    const updatedThemes = await listThemes();
    expect(updatedThemes.map((t) => t.id)).toEqual([
      "papyros",
      "melan",
      "nyx",
      "custom:amber",
      "custom:night",
    ]);

    await expect(readThemeCss("papyros")).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);
    await expect(readThemeCss("nyx")).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);
    await expect(readThemeCss("custom:../escape")).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);
    await expect(readThemeCss("custom:missing")).rejects.toMatchObject({
      kind: "NotFound",
    } satisfies Partial<AppError>);
  });

  it("#225 reads a source file for a snippet: text, missing, binary, too large, unreadable", async () => {
    seedMockFile("/tmp/kalamos-test/s/a.go", "package main\n");
    seedMockFile("/tmp/kalamos-test/s/bin.dat", "ab\u0000cd");
    seedMockFile(
      "/tmp/kalamos-test/s/edge.txt",
      "a".repeat(MAX_SNIPPET_SOURCE_BYTES),
    );
    seedMockFile(
      "/tmp/kalamos-test/s/big.txt",
      "a".repeat(MAX_SNIPPET_SOURCE_BYTES + 1),
    );
    const ok = await readSourceFile("/tmp/kalamos-test/s/a.go");
    expect(ok.status).toBe("ok");
    expect(ok.content).toBe("package main\n");
    expect((await readSourceFile("/tmp/kalamos-test/s/none.go")).status).toBe(
      "missing",
    );
    const bin = await readSourceFile("/tmp/kalamos-test/s/bin.dat");
    expect(bin.status).toBe("binary");
    expect(bin.content).toBeUndefined();
    expect((await readSourceFile("/tmp/kalamos-test/s/edge.txt")).status).toBe(
      "ok",
    );
    const big = await readSourceFile("/tmp/kalamos-test/s/big.txt");
    expect(big.status).toBe("tooLarge");
    expect(big.content).toBeUndefined();
  });

  it("#225 lists the files a snippet can quote (no Markdown, no hidden)", async () => {
    seedMockFile("/tmp/kalamos-test/l/src/main.go", "x");
    seedMockFile("/tmp/kalamos-test/l/notes.md", "# n");
    seedMockFile("/tmp/kalamos-test/l/.git/config", "x");
    seedMockFile("/tmp/kalamos-test/l/node_modules/p/i.js", "x");
    const listed = await listSourcePaths("/tmp/kalamos-test/l");
    expect(listed.paths).toEqual(["/tmp/kalamos-test/l/src/main.go"]);
    expect(listed.truncated).toBe(false);
  });

  it("#248 validates imageSaveDir and imports images into relative, absolute, and default folders", async () => {
    const doc = "/tmp/kalamos-test/site/_posts/x.md";
    seedMockFile(doc, "# Post\n");
    seedMockFile("/tmp/kalamos-test/not-a-dir.txt", "file");

    // Default (empty) saves to <doc dir>/assets/
    const def = await importImageBytes(doc, "AAAA", "png");
    expect(def.relativePath).toMatch(/^assets\/pasted-\d{8}-\d{6}\.png$/);
    expect(getMockAssetFiles()).toContain(
      `/tmp/kalamos-test/site/_posts/${def.relativePath}`,
    );

    // Invalid values (NUL or existing file) reject without mutating settings.
    const current = await getSettings();
    await expect(
      setSettings({ ...current, imageSaveDir: "../img\0bad" }),
    ).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);
    await expect(
      setSettings({
        ...current,
        imageSaveDir: "/tmp/kalamos-test/not-a-dir.txt",
      }),
    ).rejects.toMatchObject({
      kind: "InvalidPath",
    } satisfies Partial<AppError>);
    expect((await getSettings()).imageSaveDir).toBe("");

    // Relative ../images writes to site/images/ and returns ../images/...
    await setSettings({ ...current, imageSaveDir: "../images" });
    expect((await getSettings()).imageSaveDir).toBe("../images");
    const rel = await importImageBytes(doc, "AAAA", "png");
    expect(rel.relativePath).toMatch(/^\.\.\/images\/pasted-\d{8}-\d{6}\.png$/);
    const relFile = rel.relativePath.replace(/^\.\.\//, "");
    expect(getMockAssetFiles()).toContain(`/tmp/kalamos-test/site/${relFile}`);

    // Absolute save folder still returns a relative Markdown link.
    await setSettings({
      ...current,
      imageSaveDir: "/tmp/kalamos-test/site/shared images",
    });
    const abs = await importImageBytes(doc, "AAAA", "png");
    expect(abs.relativePath).toMatch(
      /^\.\.\/shared%20images\/pasted-\d{8}-\d{6}\.png$/,
    );
  });
});
