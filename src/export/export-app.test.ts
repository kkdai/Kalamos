import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_UI_LOCALE, initUiLocale } from "../i18n";
import {
  type FileMeta,
  getMockPdfExports,
  getMockRevealedFiles,
  resetMockState,
  revealExportedFile,
  seedMockFile,
  setMockDialogHandlers,
  setMockExportPdfHandler,
  setMockRevealFileHandler,
} from "../ipc";
import {
  createKalamosApp,
  type KalamosApp,
  STATUS_ACTION_CLEAR_MS,
} from "../main";
import { revealInDirAriaLabel, revealInDirLabel } from "./pdf";

function setupDom(): void {
  document.body.innerHTML = `
    <div id="app">
      <main id="editor-container"></main>
      <div id="status" data-testid="status" role="status"></div>
    </div>
  `;
}

function pressExportShortcut(): void {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "E",
      code: "KeyE",
      metaKey: true,
      shiftKey: true,
    }),
  );
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  expect(check()).toBe(true);
}

describe("EX-01 export PDF from the app", () => {
  let app: KalamosApp | null = null;

  beforeEach(() => {
    resetMockState();
    setupDom();
  });

  afterEach(() => {
    vi.useRealTimers();
    initUiLocale(DEFAULT_UI_LOCALE);
    app?.destroy();
    app = null;
  });

  it("Cmd+Shift+E asks for a path named after the document and reports the result", async () => {
    seedMockFile("/notes/Report.md", "# Title\n\n## Part\n\ntext\n");
    app = createKalamosApp(document);
    await app.init();
    await app.openDocument("/notes/Report.md");

    const suggested: Array<string | null | undefined> = [];
    setMockDialogHandlers({
      save: (defaultPath) => {
        suggested.push(defaultPath);
        return "/notes/out";
      },
    });
    let release: ((meta: FileMeta) => void) | null = null;
    setMockExportPdfHandler(
      (job) =>
        new Promise<FileMeta>((resolve) => {
          release = resolve;
          expect(job.outPath).toBe("/notes/out.pdf");
          expect(job.headings).toEqual([
            { level: 1, text: "Title", id: "title" },
            { level: 2, text: "Part", id: "part" },
          ]);
          expect(job.html).toContain('<h1 id="title">Title</h1>');
          expect(job.html).toContain("@font-face");
        }),
    );

    pressExportShortcut();
    await until(() => app!.getStatusText() === "匯出中…");
    expect(suggested).toEqual(["/notes/Report.pdf"]);
    expect(app.isExportingPdf()).toBe(true);
    // A second shortcut while exporting is ignored.
    pressExportShortcut();
    expect(suggested).toHaveLength(1);

    await until(() => release !== null);
    release!({ path: "/notes/out.pdf", mtimeMs: 1, size: 10 });
    await until(() => !app!.isExportingPdf());
    expect(app.getStatusText()).toBe("已匯出 PDF：/notes/out.pdf");
    expect(document.getElementById("status")!.dataset.error).toBe("false");
  });

  it("exports an untitled document and clears the busy state after a failure", async () => {
    app = createKalamosApp(document);
    await app.init();
    app.editor.setContent("# 未命名標題\n", { dirty: true });
    setMockDialogHandlers({ save: (p) => `/tmp/${p}` });

    setMockExportPdfHandler(() =>
      Promise.reject({ kind: "Io", message: "匯出 PDF 逾時（60 秒）" }),
    );
    expect(await app.exportDocumentPdf()).toBe(false);
    expect(app.getStatusText()).toBe("匯出 PDF 失敗：匯出 PDF 逾時（60 秒）");
    expect(document.getElementById("status")!.dataset.error).toBe("true");
    expect(app.isExportingPdf()).toBe(false);

    setMockExportPdfHandler(null);
    expect(await app.exportDocumentPdf()).toBe(true);
    const [job] = getMockPdfExports();
    expect(job.outPath).toBe("/tmp/未命名.pdf");
    expect(job.headings).toEqual([
      { level: 1, text: "未命名標題", id: "未命名標題" },
    ]);
    expect(app.getStatusText()).toBe("已匯出 PDF：/tmp/未命名.pdf");
  });

  it("does nothing when the save dialog is cancelled", async () => {
    app = createKalamosApp(document);
    await app.init();
    setMockDialogHandlers({ save: () => null });
    expect(await app.exportDocumentPdf()).toBe(false);
    expect(getMockPdfExports()).toHaveLength(0);
    expect(app.getStatusText()).toBe("");
  });

  it("#164 shows a reveal button after PDF export, reveals the exported path, and hides on failure", async () => {
    seedMockFile("/tmp/kalamos-test/Report.md", "# Title\n");
    app = createKalamosApp(document);
    await app.init();
    await app.openDocument("/tmp/kalamos-test/Report.md");

    const actionBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-action"]',
    )!;
    expect(actionBtn).not.toBeNull();
    expect(actionBtn.hidden).toBe(true);

    expect(await app.exportDocumentPdf("/tmp/kalamos-test/Report.pdf")).toBe(
      true,
    );
    expect(app.getStatusText()).toBe(
      "已匯出 PDF：/tmp/kalamos-test/Report.pdf",
    );
    expect(actionBtn.hidden).toBe(false);
    expect(actionBtn.textContent).toBe("在 Finder 中顯示");
    expect(actionBtn.getAttribute("aria-label")).toBe(
      "在 Finder 中顯示：/tmp/kalamos-test/Report.pdf",
    );

    // Clicking the action button reveals the exported PDF.
    actionBtn.click();
    await until(() => getMockRevealedFiles().length === 1);
    expect(getMockRevealedFiles()).toEqual(["/tmp/kalamos-test/Report.pdf"]);

    // Arbitrary other paths are rejected by the allowlist.
    await expect(revealExportedFile("/etc/passwd")).rejects.toMatchObject({
      kind: "PermissionDenied",
    });

    // Export failure hides the reveal button.
    setMockExportPdfHandler(() =>
      Promise.reject({ kind: "Io", message: "列印成 PDF 失敗" }),
    );
    expect(await app.exportDocumentPdf("/tmp/kalamos-test/Fail.pdf")).toBe(
      false,
    );
    expect(actionBtn.hidden).toBe(true);
    expect(document.getElementById("status")!.dataset.error).toBe("true");
  });

  it("#164 auto-clears message and reveal button without disrupting focus, and waits if button is focused", async () => {
    vi.useFakeTimers();
    app = createKalamosApp(document);
    await app.init();
    app.editor.setContent("# Hello\n", { dirty: true });

    const actionBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-action"]',
    )!;
    expect(await app.exportDocumentPdf("/tmp/kalamos-test/Auto.pdf")).toBe(
      true,
    );
    expect(actionBtn.hidden).toBe(false);

    // Before timeout: still visible.
    await vi.advanceTimersByTimeAsync(STATUS_ACTION_CLEAR_MS - 10);
    expect(app.getStatusText()).toBe("已匯出 PDF：/tmp/kalamos-test/Auto.pdf");
    expect(actionBtn.hidden).toBe(false);

    // After timeout: both message and button disappear together.
    await vi.advanceTimersByTimeAsync(20);
    expect(app.getStatusText()).toBe("");
    expect(actionBtn.hidden).toBe(true);

    // When the reveal button has keyboard focus, auto-clear waits until blur.
    expect(await app.exportDocumentPdf("/tmp/kalamos-test/Focus.pdf")).toBe(
      true,
    );
    actionBtn.focus();
    expect(document.activeElement).toBe(actionBtn);
    await vi.advanceTimersByTimeAsync(STATUS_ACTION_CLEAR_MS + 100);
    expect(actionBtn.hidden).toBe(false);
    expect(app.getStatusText()).toBe("已匯出 PDF：/tmp/kalamos-test/Focus.pdf");

    actionBtn.blur();
    expect(actionBtn.hidden).toBe(true);
    expect(app.getStatusText()).toBe("");
  });

  it("#164 shows an error and hides the action button if revealing fails", async () => {
    app = createKalamosApp(document);
    await app.init();
    app.editor.setContent("# Hello\n", { dirty: true });
    expect(await app.exportDocumentPdf("/tmp/kalamos-test/Gone.pdf")).toBe(
      true,
    );

    const actionBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-action"]',
    )!;
    setMockRevealFileHandler(() =>
      Promise.reject({ kind: "NotFound", message: "No such file" }),
    );
    actionBtn.click();
    await until(() => app!.getStatusText() === "無法顯示檔案：No such file");
    expect(actionBtn.hidden).toBe(true);
    expect(document.getElementById("status")!.dataset.error).toBe("true");
  });

  it("#164 localizes reveal labels for macOS/Windows and zh-TW/en", () => {
    initUiLocale("zh-TW");
    expect(revealInDirLabel(false)).toBe("在 Finder 中顯示");
    expect(revealInDirLabel(true)).toBe("在檔案總管中顯示");
    expect(revealInDirAriaLabel("/tmp/kalamos-test/a.pdf", false)).toBe(
      "在 Finder 中顯示：/tmp/kalamos-test/a.pdf",
    );
    expect(revealInDirAriaLabel("/tmp/kalamos-test/a.pdf", true)).toBe(
      "在檔案總管中顯示：/tmp/kalamos-test/a.pdf",
    );

    initUiLocale("en");
    expect(revealInDirLabel(false)).toBe("Reveal in Finder");
    expect(revealInDirLabel(true)).toBe("Show in File Explorer");
    expect(revealInDirAriaLabel("/tmp/kalamos-test/a.pdf", false)).toBe(
      "Reveal in Finder: /tmp/kalamos-test/a.pdf",
    );
    expect(revealInDirAriaLabel("/tmp/kalamos-test/a.pdf", true)).toBe(
      "Show in File Explorer: /tmp/kalamos-test/a.pdf",
    );
  });
});
