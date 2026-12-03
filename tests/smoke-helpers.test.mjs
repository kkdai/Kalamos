import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  computeTargetWindowRect,
  inspectPdfBuffer,
  isBuiltinKalamosFont,
  normalizePdfFontName,
  resolveSmokeBaseDir,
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
