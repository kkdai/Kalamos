import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { deflateSync } from "node:zlib";

import {
  checkBinaryForSmokeMarkers,
  SMOKE_BINARY_MARKERS,
  scanBufferForSmokeMarkers,
} from "../scripts/check-no-smoke-in-binary.mjs";
import {
  collectLogTails,
  computeTargetWindowRect,
  copyFailureArtifacts,
  inspectPdfBuffer,
  isBuiltinKalamosFont,
  isExactVersionMatch,
  isMajorVersionMatch,
  normalizePdfFontName,
  parseEdgeDriverVersionOutput,
  parseFourPartVersion,
  resolveSmokeBaseDir,
  tailLines,
  verifySmartPasteMarkdownText,
  verifyWindowRectRestored,
} from "../scripts/smoke-shared.mjs";

function buildFakePdf({
  fontName = "ABCDEF+SourceSerif4-Regular",
  embedFontFile = true,
  pages = 1,
  useObjStm = false,
} = {}) {
  const fontDescriptor = `<< /Type /FontDescriptor /FontName /${fontName}${embedFontFile ? " /FontFile2 6 0 R" : ""} >>`;
  const pagesObj = `<< /Type /Pages /Count ${pages} /Kids [3 0 R] >>`;
  const fontObj = `<< /Type /Font /Subtype /Type0 /BaseFont /${fontName} /FontDescriptor 5 0 R >>`;

  if (useObjStm) {
    const compressed = deflateSync(
      Buffer.from(`${pagesObj}\n${fontObj}\n${fontDescriptor}\n`, "latin1"),
    );
    return Buffer.concat([
      Buffer.from(
        `%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
        "latin1",
      ),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
    ]);
  }

  return Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj",
      "<< /Type /Catalog /Pages 2 0 R >>",
      "endobj",
      "2 0 obj",
      pagesObj,
      "endobj",
      "3 0 obj",
      "<< /Type /Page /Parent 2 0 R >>",
      "endobj",
      "4 0 obj",
      fontObj,
      "endobj",
      "5 0 obj",
      fontDescriptor,
      "endobj",
      "%%EOF",
    ].join("\n"),
    "latin1",
  );
}

describe("smoke-shared PDF inspection", () => {
  it("recognizes all bundled Kalamos built-in font families", () => {
    assert.equal(
      normalizePdfFontName("ABCDEF+SourceSerif4-Regular"),
      "SourceSerif4-Regular",
    );
    assert.equal(
      normalizePdfFontName("ABCDEF+Source#20Serif#204"),
      "Source Serif 4",
    );
    assert.equal(isBuiltinKalamosFont("ABCDEF+Source#20Serif#204"), true);
    assert.equal(isBuiltinKalamosFont("ABCDEF+SourceSerif4-Regular"), true);
    assert.equal(isBuiltinKalamosFont("XYZQWE+NotoSerifTC-Bold"), true);
    assert.equal(isBuiltinKalamosFont("QWERTY+NotoSansTC-Bold"), true);
    assert.equal(isBuiltinKalamosFont("ASDFGH+Inter-Bold"), true);
    assert.equal(isBuiltinKalamosFont("ZXCVBN+JetBrainsMono-Regular"), true);
    assert.equal(isBuiltinKalamosFont("Helvetica"), false);
    assert.equal(isBuiltinKalamosFont("Times-Roman"), false);
    assert.equal(isBuiltinKalamosFont("PingFangTC-Regular"), false);
  });

  it("passes a valid PDF with embedded Kalamos built-in font", () => {
    const pdf = buildFakePdf({
      fontName: "ABCDEF+SourceSerif4-Regular",
      embedFontFile: true,
      pages: 2,
    });
    const summary = inspectPdfBuffer(pdf);
    assert.equal(summary.pageCount, 2);
    assert.ok(
      summary.embeddedBuiltinFonts.includes("ABCDEF+SourceSerif4-Regular"),
    );
  });

  it("parses PDF 1.5 compressed /ObjStm font descriptors", () => {
    const pdf = buildFakePdf({
      fontName: "GHIJKL+NotoSerifTC-Regular",
      embedFontFile: true,
      pages: 1,
      useObjStm: true,
    });
    const summary = inspectPdfBuffer(pdf);
    assert.equal(summary.pageCount, 1);
    assert.ok(
      summary.embeddedBuiltinFonts.includes("GHIJKL+NotoSerifTC-Regular"),
    );
  });

  it("rejects PDFs missing embedded font streams", () => {
    const pdf = buildFakePdf({
      fontName: "ABCDEF+SourceSerif4-Regular",
      embedFontFile: false,
    });
    assert.throws(() => inspectPdfBuffer(pdf), /no embedded font streams/);
  });

  it("rejects PDFs containing only system fallback fonts", () => {
    const pdf = buildFakePdf({
      fontName: "ABCDEF+Helvetica",
      embedFontFile: true,
    });
    assert.throws(
      () => inspectPdfBuffer(pdf),
      /does not embed any Kalamos built-in font/,
    );
  });

  it("rejects non-PDF or truncated files", () => {
    assert.throws(
      () => inspectPdfBuffer(Buffer.from("not a pdf".repeat(20))),
      /Invalid PDF header/,
    );
    assert.throws(
      () => inspectPdfBuffer(Buffer.from(`%PDF-1.4\n${"a".repeat(200)}`)),
      /missing %%EOF/,
    );
  });
});

describe("smoke-shared window geometry helpers", () => {
  it("computes an on-screen target rect distinct from initial rect", () => {
    const initial = {
      x: 240,
      y: 90,
      width: 960,
      height: 720,
      scaleFactor: 1,
      monitor: {
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 825 },
        scaleFactor: 1,
      },
    };
    const target = computeTargetWindowRect(initial);
    assert.ok(target.x >= initial.monitor.workArea.x);
    assert.ok(target.y >= initial.monitor.workArea.y);
    assert.ok(
      target.x + target.width <=
        initial.monitor.workArea.x + initial.monitor.workArea.width,
    );
    assert.ok(
      target.y + target.height <=
        initial.monitor.workArea.y + initial.monitor.workArea.height,
    );
    assert.ok(
      Math.abs(target.x - initial.x) >= 30 ||
        Math.abs(target.width - initial.width) >= 30,
    );
  });

  it("accepts restored rect within tolerance and rejects shifted rect", () => {
    const settled = {
      x: 120,
      y: 150,
      width: 1640,
      height: 1200,
      scaleFactor: 2,
    };
    verifyWindowRectRestored(settled, {
      x: 122,
      y: 148,
      width: 1640,
      height: 1202,
      scaleFactor: 2,
    });
    assert.throws(
      () =>
        verifyWindowRectRestored(settled, {
          x: 400,
          y: 150,
          width: 1640,
          height: 1200,
          scaleFactor: 2,
        }),
      /does not match saved rect/,
    );
  });

  it("resolves isolated smoke base dir under /tmp/kalamos-test on macOS", () => {
    assert.equal(resolveSmokeBaseDir({}, "darwin"), "/tmp/kalamos-test");
    assert.equal(
      resolveSmokeBaseDir({ RUNNER_TEMP: "/tmp/runner" }, "darwin"),
      "/tmp/runner/kalamos-test",
    );
  });
});

describe("check-no-smoke-in-binary", () => {
  it("passes clean binaries and fails binaries containing smoke markers", () => {
    const dir = mkdtempSync(join(tmpdir(), "kalamos-bin-check-"));
    try {
      const cleanBin = join(dir, "kalamos-release");
      writeFileSync(
        cleanBin,
        Buffer.from("ELF...normal kalamos release binary..."),
      );
      assert.deepEqual(scanBufferForSmokeMarkers(Buffer.from("normal")), []);
      const cleanResult = checkBinaryForSmokeMarkers(cleanBin);
      assert.deepEqual(cleanResult.found, []);

      const smokeBin = join(dir, "kalamos-smoke");
      writeFileSync(
        smokeBin,
        Buffer.from(`...${SMOKE_BINARY_MARKERS[0]}...smoke_write_report...`),
      );
      assert.throws(
        () => checkBinaryForSmokeMarkers(smokeBin),
        /unexpectedly contains smoke-test marker/,
      );
      const presentResult = checkBinaryForSmokeMarkers(smokeBin, {
        expectPresent: true,
      });
      assert.ok(presentResult.found.includes(SMOKE_BINARY_MARKERS[0]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("smoke-shared Windows WebView2/msedgedriver version helpers", () => {
  it("parses strict 4-part version strings and msedgedriver --version output", () => {
    assert.deepEqual(parseFourPartVersion("157.0.4341.60"), {
      full: "157.0.4341.60",
      major: 157,
      minor: 0,
      build: 4341,
      patch: 60,
    });
    assert.equal(parseFourPartVersion("157.0"), null);
    assert.equal(parseFourPartVersion("not-a-version"), null);

    const parsed = parseEdgeDriverVersionOutput(
      "Microsoft Edge WebDriver 157.0.4341.60 (fbcb2989a6c61b72a4919fe1028e58e70131cd46)\r\n",
    );
    assert.equal(parsed?.full, "157.0.4341.60");
    assert.equal(parsed?.major, 157);
    assert.equal(parseEdgeDriverVersionOutput("unknown output"), null);
  });

  it("distinguishes exact and major version matches", () => {
    assert.equal(isExactVersionMatch("157.0.4341.60", "157.0.4341.60"), true);
    assert.equal(isExactVersionMatch("157.0.4341.60", "157.0.4341.59"), false);
    assert.equal(isExactVersionMatch("157.0.4341.60", "158.0.4400.1"), false);
    assert.equal(isMajorVersionMatch("157.0.4341.60", "157.0.4341.59"), true);
    assert.equal(isMajorVersionMatch("157.0.4341.60", "158.0.4400.1"), false);
  });
});

describe("smoke-shared failure log collection and artifact copying", () => {
  it("tails the last N lines across LF and CRLF inputs", () => {
    assert.equal(tailLines("", 100), "");
    assert.equal(tailLines("a\r\nb\r\nc\r\n", 2), "b\nc");
    const many = Array.from({ length: 150 }, (_, i) => `line-${i + 1}`).join(
      "\n",
    );
    const tailed = tailLines(many, 100).split("\n");
    assert.equal(tailed.length, 100);
    assert.equal(tailed[0], "line-51");
    assert.equal(tailed[99], "line-150");
  });

  it("copies all logs and app data files to KALAMOS_SMOKE_ARTIFACT_DIR and summarizes tails", () => {
    const base = mkdtempSync(join(tmpdir(), "kalamos-smoke-artifacts-"));
    try {
      const workspace = {
        artifactsDir: join(base, "run", "artifacts"),
        appDataDir: join(base, "run", "app-data"),
      };
      const destDir = join(base, "uploaded");
      mkdirSync(workspace.artifactsDir, { recursive: true });
      mkdirSync(workspace.appDataDir, { recursive: true });

      writeFileSync(
        join(workspace.artifactsDir, "tauri-driver.log"),
        "driver line 1\ndriver line 2\n",
      );
      writeFileSync(
        join(workspace.artifactsDir, "app.log"),
        "app startup line\n",
      );
      writeFileSync(
        join(workspace.appDataDir, "settings.json"),
        '{"autoSave":false}',
      );

      copyFailureArtifacts(workspace, destDir);
      assert.equal(
        readFileSync(join(destDir, "tauri-driver.log"), "utf8"),
        "driver line 1\ndriver line 2\n",
      );
      assert.equal(
        readFileSync(join(destDir, "app.log"), "utf8"),
        "app startup line\n",
      );
      assert.equal(
        readFileSync(join(destDir, "app-data-settings.json"), "utf8"),
        '{"autoSave":false}',
      );

      const tails = collectLogTails(destDir, 100);
      assert.deepEqual(
        tails.map((t) => t.name),
        ["app-data-settings.json", "app.log", "tauri-driver.log"],
      );
      assert.equal(tails[2].tail, "driver line 1\ndriver line 2");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("smoke-shared smart paste verification", () => {
  it("accepts properly converted colspan table, <br>, and list Markdown", () => {
    const valid = [
      "# Kalamos 煙霧測試文件",
      "",
      "| 合併欄 |  | 數值 |",
      "| --- | --- | --- |",
      "| 第一行<br>第二行 | 項目甲 | 100 |",
      "",
      "- 煙霧清單一",
      "- 煙霧清單二",
    ].join("\n");
    assert.equal(verifySmartPasteMarkdownText(valid), valid);
  });

  it("rejects misaligned colspan tables or raw HTML leakage", () => {
    const misaligned = [
      "| 合併欄 | 數值 |",
      "| --- | --- |",
      "| 第一行 第二行 | 項目甲 | 100 |",
      "",
      "- 煙霧清單一",
      "- 煙霧清單二",
    ].join("\n");
    assert.throws(
      () => verifySmartPasteMarkdownText(misaligned),
      /missing expected snippet/,
    );

    const rawHtml = [
      "| 合併欄 |  | 數值 |",
      "| --- | --- | --- |",
      "| 第一行<br>第二行 | 項目甲 | 100 |",
      "",
      "- 煙霧清單一",
      "- 煙霧清單二",
      "<div>leaked</div>",
    ].join("\n");
    assert.throws(() => verifySmartPasteMarkdownText(rawHtml), /raw HTML tags/);
  });
});
