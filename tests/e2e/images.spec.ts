import { expect, test } from "@playwright/test";
import { boot, getDoc, MOD, setCursor, setDoc, withIpc } from "./helpers";
import { quietPeriod } from "./time";

/** Issue #13: IM-03 image size (`<img>` zoom / width) and IM-04 image root folder. */

test.beforeEach(async ({ page }) => {
  await boot(page);
});

// 200×100 SVG as a data URL (no network, no asset protocol needed).
const SVG_200 = `data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='200' height='100'><rect width='200' height='100' fill='teal'/></svg>",
)}`;

test('#13 IM-03 AC: <img style="zoom:50%"> renders at half its natural width', async ({
  page,
}) => {
  const src = `<img src="${SVG_200}" style="zoom:50%" onerror="window.__pwned=1">\n\n<img src="${SVG_200}" width="80">\n\nend`;
  await setDoc(page, src, src.length);
  const imgs = page.locator(".cm-content img.k-image-img");
  await expect(imgs).toHaveCount(2);
  await expect(page.getByTestId("image-widget").first()).toHaveAttribute(
    "data-state",
    "loaded",
  );
  const sizes = await imgs.evaluateAll((els) =>
    els.map((e) => {
      const img = e as HTMLImageElement;
      return {
        natural: img.naturalWidth,
        width: Math.round(img.getBoundingClientRect().width),
      };
    }),
  );
  expect(sizes[0].natural).toBe(200);
  expect(sizes[0].width).toBe(100);
  expect(sizes[1].width).toBe(80);
  expect(
    await page.evaluate(
      () => (window as unknown as { __pwned?: number }).__pwned,
    ),
  ).toBeUndefined();
  // Render only: the text is unchanged.
  expect(await getDoc(page)).toBe(src);

  // Cursor inside the tag shows the source.
  await setCursor(page, 3);
  await expect(imgs).toHaveCount(1);
  await expect(page.locator(".cm-line").first()).toContainText(
    'style="zoom:50%"',
  );
});

test("#13 IM-04 AC: after setting a root folder (Cmd+Opt+R), /img/a.png resolves under it", async ({
  page,
}) => {
  const src = "![a](/img/a.png)\n\nend";
  await setDoc(page, src, src.length);
  // asset:// URLs do not load in a plain browser, so check the resolved path.
  const widget = page.getByTestId("image-widget");
  await expect(widget).toHaveCount(1);
  await expect(widget).toHaveAttribute("data-path", "/img/a.png");

  await withIpc(
    page,
    "ipc.setMockDialogHandlers({ openFolder: () => '/tmp/kalamos-test/blog' });",
  );
  await page.keyboard.press(`${MOD}+Alt+KeyR`);
  await expect(page.getByTestId("status")).toHaveText(
    "圖片根目錄：/tmp/kalamos-test/blog",
  );
  await expect(widget).toHaveAttribute(
    "data-path",
    "/tmp/kalamos-test/blog/img/a.png",
  );
  expect(
    await withIpc<string[]>(page, "return ipc.getMockAllowedAssetDirs();"),
  ).toContain("/tmp/kalamos-test/blog");
  expect(
    await withIpc<string | null>(
      page,
      "return (await ipc.getSettings()).imageRootDir;",
    ),
  ).toBe("/tmp/kalamos-test/blog");

  // Front matter typora-root-url overrides the setting.
  const withFm =
    "---\ntypora-root-url: /srv/site\n---\n\n![a](/img/a.png)\n\nend";
  await setDoc(page, withFm, withFm.length);
  await expect(widget).toHaveAttribute("data-path", "/srv/site/img/a.png");

  // Cmd+Opt+Shift+R clears the setting.
  await setDoc(page, src, src.length);
  await page.keyboard.press(`${MOD}+Alt+Shift+KeyR`);
  await expect(page.getByTestId("status")).toHaveText("已清除圖片根目錄");
  await expect(widget).toHaveAttribute("data-path", "/img/a.png");
});

test("#69 a ../ image from _posts/ is allowed as one file and rendered", async ({
  page,
}) => {
  const doc = "/tmp/kalamos-test/blog/_posts/2026-11-15-post.md";
  const pic = "/tmp/kalamos-test/blog/images/pic.png";
  const content =
    '# Post\n\n![pic](../images/pic.png)\n\n<img src="../images/pic.png" width="80">\n\nend';
  await withIpc(
    page,
    "ipc.seedMockFile(arg.doc, arg.content); ipc.setMockDialogHandlers({ open: () => arg.doc });",
    { doc, content },
  );
  // Record image loads (asset:// URLs cannot load in a plain browser, so the
  // <img> ends in its fallback; the src it was given is what matters here).
  await page.evaluate(() => {
    const w = window as unknown as { __imgSrcs: string[] };
    w.__imgSrcs = [];
    const desc = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      "src",
    )!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...desc,
      set(value: string) {
        w.__imgSrcs.push(value);
        desc.set!.call(this, value);
      },
    });
  });
  await page.getByTestId("editor").click();
  await page.keyboard.press(`${MOD}+o`);
  await expect.poll(() => getDoc(page)).toBe(content);
  await setCursor(page, 0);

  const widgets = page.getByTestId("image-widget");
  await expect(widgets).toHaveCount(2);
  await expect(widgets.first()).toHaveAttribute("data-path", pic);
  // Mock equivalent of "the image loads": the asset scope allowed exactly that
  // file (not its folder) and the widget then loaded an <img> for it.
  await expect(widgets.first()).toHaveAttribute("data-asset-scope", "file");
  await expect(widgets.nth(1)).toHaveAttribute("data-asset-scope", "file");
  expect(
    await withIpc<string[]>(page, "return ipc.getMockAllowedAssetFiles();"),
  ).toEqual([pic]);
  expect(
    await withIpc<string[]>(page, "return ipc.getMockAllowedAssetDirs();"),
  ).not.toContain("/tmp/kalamos-test/blog/images");
  const srcs = await page.evaluate(() =>
    (window as unknown as { __imgSrcs: string[] }).__imgSrcs.map((s) =>
      decodeURIComponent(s),
    ),
  );
  expect(srcs.filter((s) => s.includes(pic))).toHaveLength(2);
});

async function pastePngImage(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(
      "#editor-container .cm-content",
    );
    if (!content) throw new Error("editor not mounted");
    content.focus();
    // Minimal 1x1 valid PNG bytes.
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
      0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const file = new File([pngBytes], "clip.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    let ev: Event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    if (!(ev as ClipboardEvent).clipboardData?.files?.length) {
      ev = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "clipboardData", { value: dt });
    }
    content.dispatchEvent(ev);
  });
}

test("#248 custom imageSaveDir (../images and absolute): saves to target folder, inserts relative link, and previews immediately", async ({
  page,
}) => {
  const doc = "/tmp/kalamos-test/site/_posts/x.md";
  await withIpc(
    page,
    "ipc.seedMockFile(arg.doc, '# Post\\n\\n'); ipc.seedMockFile('/tmp/kalamos-test/not-a-dir.txt', 'file'); ipc.setMockDialogHandlers({ open: () => arg.doc });",
    { doc },
  );

  // Open Preferences > Images and configure ../images.
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId("preferences")).toBeVisible();
  await page.getByTestId("pref-tab-images").click();

  const saveInput = page.getByTestId("pref-image-save-dir");
  await expect(saveInput).toHaveValue("");

  // Invalid path pointing to an existing file shows an error and is not saved.
  await saveInput.fill("/tmp/kalamos-test/not-a-dir.txt");
  await saveInput.press("Enter");
  await expect(page.getByTestId("pref-image-save-dir-error")).toBeVisible();
  expect(
    await withIpc<string>(
      page,
      "return (await ipc.getSettings()).imageSaveDir ?? '';",
    ),
  ).toBe("");

  // Set Jekyll-style ../images and close Preferences.
  await saveInput.fill("../images");
  await saveInput.press("Enter");
  await expect(page.getByTestId("pref-image-save-dir-error")).toBeHidden();
  expect(
    await withIpc<string>(
      page,
      "return (await ipc.getSettings()).imageSaveDir ?? '';",
    ),
  ).toBe("../images");
  await page.getByTestId("pref-close").click();
  await expect(page.getByTestId("preferences")).toBeHidden();

  // Open _posts/x.md and paste a PNG image.
  await page.getByTestId("editor").click();
  await page.keyboard.press(`${MOD}+o`);
  await expect.poll(() => getDoc(page)).toBe("# Post\n\n");
  await setCursor(page, "# Post\n\n".length);

  await pastePngImage(page);
  await expect
    .poll(() => getDoc(page))
    .toMatch(/^# Post\n\n!\[\]\(\.\.\/images\/pasted-\d{8}-\d{6}\.png\)$/);

  const docText = await getDoc(page);
  const match = /!\[\]\((\.\.\/images\/pasted-\d{8}-\d{6}\.png)\)/.exec(
    docText,
  );
  expect(match).not.toBeNull();
  const relLink = match![1];
  const expectedFile = `/tmp/kalamos-test/site/${relLink.slice(3)}`;

  // File saved under site/images/ (not _posts/assets/) and preview widget points to it.
  const assets = await withIpc<string[]>(
    page,
    "return ipc.getMockAssetFiles();",
  );
  expect(assets).toContain(expectedFile);
  expect(assets.some((p) => p.includes("/_posts/assets/"))).toBe(false);

  const widget = page.getByTestId("image-widget");
  await expect(widget).toHaveCount(1);
  await expect(widget).toHaveAttribute("data-path", expectedFile);
  await expect(widget).toHaveAttribute("data-asset-scope", "file");

  // Setting an absolute folder still inserts a relative link.
  await page.keyboard.press(`${MOD}+Comma`);
  await page.getByTestId("pref-tab-images").click();
  await page
    .getByTestId("pref-image-save-dir")
    .fill("/tmp/kalamos-test/site/abs-img");
  await page.getByTestId("pref-image-save-dir").press("Enter");
  await page.getByTestId("pref-close").click();

  await setCursor(page, (await getDoc(page)).length);
  await pastePngImage(page);
  await expect
    .poll(() => getDoc(page))
    .toMatch(/!\[\]\(\.\.\/abs-img\/pasted-\d{8}-\d{6}\.png\)/);
});

test("#248 regression: unset imageSaveDir keeps default assets/ behaviour", async ({
  page,
}) => {
  const doc = "/tmp/kalamos-test/site/_posts/default.md";
  await withIpc(
    page,
    "ipc.seedMockFile(arg.doc, '# Default\\n\\n'); ipc.setMockDialogHandlers({ open: () => arg.doc });",
    { doc },
  );

  await page.getByTestId("editor").click();
  await page.keyboard.press(`${MOD}+o`);
  await expect.poll(() => getDoc(page)).toBe("# Default\n\n");
  await setCursor(page, "# Default\n\n".length);

  await pastePngImage(page);
  await expect
    .poll(() => getDoc(page))
    .toMatch(/^# Default\n\n!\[\]\(assets\/pasted-\d{8}-\d{6}\.png\)$/);

  const docText = await getDoc(page);
  const match = /!\[\]\((assets\/pasted-\d{8}-\d{6}\.png)\)/.exec(docText);
  expect(match).not.toBeNull();
  const expectedFile = `/tmp/kalamos-test/site/_posts/${match![1]}`;
  expect(
    await withIpc<string[]>(page, "return ipc.getMockAssetFiles();"),
  ).toContain(expectedFile);

  const widget = page.getByTestId("image-widget");
  await expect(widget).toHaveCount(1);
  await expect(widget).toHaveAttribute("data-path", expectedFile);
});

test("#253 imageSaveDir set + uploadOnInsert enabled: pasting keeps relative link and skips auto-upload", async ({
  page,
}) => {
  const doc = "/tmp/kalamos-test/site/_posts/x.md";
  await withIpc(
    page,
    `ipc.seedMockFile(arg.doc, '# Post\\n\\n');
     ipc.setMockDialogHandlers({ open: () => arg.doc });
     ipc.seedMockUploadSettings('/tmp/kalamos-test/bin/mock-upload', []);
     const cur = await ipc.getSettings();
     await ipc.setSettings({ ...cur, imageSaveDir: '../images', uploadOnInsert: true });`,
    { doc },
  );

  await page.getByTestId("editor").click();
  await page.keyboard.press(`${MOD}+o`);
  await expect.poll(() => getDoc(page)).toBe("# Post\n\n");
  await setCursor(page, "# Post\n\n".length);

  await pastePngImage(page);
  await expect.poll(() => getDoc(page)).not.toBe("# Post\n\n");
  // Give any unintended async auto-upload a chance to run before asserting it did not.
  await quietPeriod(page, 200);

  const docText = await getDoc(page);
  expect(docText).toMatch(
    /^# Post\n\n!\[\]\(\.\.\/images\/pasted-\d{8}-\d{6}\.png\)$/,
  );

  // Auto-upload must not have run.
  expect(
    await withIpc<string[][]>(page, "return ipc.getMockUploadCalls();"),
  ).toEqual([]);

  const match = /!\[\]\((\.\.\/images\/pasted-\d{8}-\d{6}\.png)\)/.exec(
    docText,
  );
  expect(match).not.toBeNull();
  const expectedFile = `/tmp/kalamos-test/site/${match![1].slice(3)}`;

  const widget = page.getByTestId("image-widget");
  await expect(widget).toHaveCount(1);
  await expect(widget).toHaveAttribute("data-path", expectedFile);
  await expect(widget).toHaveAttribute("data-asset-scope", "file");

  // Manual "Upload Images" command (Cmd/Ctrl+Opt+U) still works when imageSaveDir is set.
  await setCursor(page, 0);
  await page.keyboard.press(`${MOD}+Alt+KeyU`);
  await expect(page.getByTestId("status")).toHaveText("已上傳 1 張圖片");
  await expect
    .poll(() => getDoc(page))
    .toMatch(
      /^# Post\n\n!\[\]\(https:\/\/mock-images\.kalamos\.test\/pasted-\d{8}-\d{6}\.png\)$/,
    );
  expect(
    await withIpc<string[][]>(page, "return ipc.getMockUploadCalls();"),
  ).toEqual([[expectedFile]]);
});

test("#253 regression: empty imageSaveDir + uploadOnInsert still auto-uploads and manual upload still works", async ({
  page,
}) => {
  const doc = "/tmp/kalamos-test/site/_posts/default-upload.md";
  await withIpc(
    page,
    `ipc.seedMockFile(arg.doc, '# Post\\n\\n![existing](assets/existing.png)\\n\\n');
     ipc.setMockDialogHandlers({ open: () => arg.doc });
     ipc.seedMockUploadSettings('/tmp/kalamos-test/bin/mock-upload', []);
     const cur = await ipc.getSettings();
     await ipc.setSettings({ ...cur, imageSaveDir: '', uploadOnInsert: true });`,
    { doc },
  );

  await page.getByTestId("editor").click();
  await page.keyboard.press(`${MOD}+o`);
  await expect
    .poll(() => getDoc(page))
    .toBe("# Post\n\n![existing](assets/existing.png)\n\n");
  await setCursor(page, (await getDoc(page)).length);

  // Pasting with empty imageSaveDir auto-uploads and replaces the pasted link with the URL.
  await pastePngImage(page);
  await expect
    .poll(() => getDoc(page))
    .toMatch(
      /^# Post\n\n!\[existing\]\(assets\/existing\.png\)\n\n!\[\]\(https:\/\/mock-images\.kalamos\.test\/pasted-\d{8}-\d{6}\.png\)$/,
    );
  expect(
    await withIpc<string[][]>(page, "return ipc.getMockUploadCalls();"),
  ).toHaveLength(1);

  // Manual upload still works for remaining local images.
  await setCursor(page, 0);
  await page.keyboard.press(`${MOD}+Alt+KeyU`);
  await expect(page.getByTestId("status")).toHaveText("已上傳 1 張圖片");
  await expect
    .poll(() => getDoc(page))
    .toContain("![existing](https://mock-images.kalamos.test/existing.png)");
});

test("#253 Preferences shows hint under When to upload when both imageSaveDir and uploadOnInsert are set", async ({
  page,
}) => {
  await withIpc(
    page,
    `const cur = await ipc.getSettings();
     await ipc.setSettings({ ...cur, imageSaveDir: '../images', uploadOnInsert: true });`,
  );

  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId("preferences")).toBeVisible();
  await page.getByTestId("pref-tab-images").click();

  const uploadCheck = page.getByTestId("pref-upload-on-insert");
  const uploadHint = page.getByTestId("pref-upload-on-insert-hint");
  await expect(uploadCheck).toBeChecked();
  await expect(uploadHint).toBeVisible();
  await expect(uploadHint).toHaveText(
    "已設定「貼上圖片存放資料夾」時，貼上的圖片會存到該資料夾並以相對路徑連結，不會自動上傳。",
  );

  // Clearing imageSaveDir hides the hint and preserves uploadOnInsert.
  await page.getByTestId("pref-image-save-dir-reset").click();
  await expect(uploadHint).toBeHidden();
  await expect(uploadCheck).toBeChecked();
});
