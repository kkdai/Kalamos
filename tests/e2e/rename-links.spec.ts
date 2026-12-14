import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { boot, MOD, withIpc } from "./helpers";

/**
 * Issue #216: renaming a note in the sidebar offers to update the links that
 * pointed at it; the user sees every old -> new before anything is written.
 */

const VAULT = "/tmp/kalamos-test/rename-links-vault";
// Optional: KALAMOS_SHOTS=<dir> also saves screenshots of the dialog per theme.
const SHOTS = process.env.KALAMOS_SHOTS;

async function openFile(page: Page, path: string): Promise<void> {
  await page.evaluate(async (p) => {
    const main = await import("/src/main.ts" as string);
    await main.getActiveApp().openDocument(p);
    main.getActiveApp().editor.setCursor(0);
  }, path);
}

test("#216 rename -> preview -> update -> no broken links, and the link still opens the renamed note", async ({
  page,
}) => {
  await boot(page);
  await withIpc(
    page,
    `ipc.seedMockDir(arg.v + '/sub');
     ipc.seedMockFile(arg.v + '/target.md', '# Target\\n\\n## 細節\\n');
     ipc.seedMockFile(arg.v + '/index.md', '# Index\\n\\n[a](target.md) [b](./target.md#細節) [c](<target.md>)\\n\\n![p](img/p.png)\\n');
     ipc.seedMockFile(arg.v + '/sub/deep.md', '[d](../target.md)\\n');
     ipc.seedMockAssetFile(arg.v + '/img/p.png');`,
    { v: VAULT },
  );
  await page.evaluate(async (v) => {
    const main = await import("/src/main.ts" as string);
    await main.getActiveApp().openFolder(v);
  }, VAULT);
  await openFile(page, `${VAULT}/index.md`);

  // Rename through the sidebar's own flow.
  const renaming = page.evaluate(async (v) => {
    const main = await import("/src/main.ts" as string);
    return main.getActiveApp().sidebar.renameItem(`${v}/target.md`, "renamed");
  }, VAULT);

  const dialog = page.getByTestId("rename-links-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("rename-links-file")).toHaveCount(2);
  await expect(page.getByTestId("rename-links-link")).toHaveCount(4);
  await expect(page.getByTestId("rename-links-confirm")).toHaveText(/2/);

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const theme of ["papyros", "melan", "nyx"]) {
      await page.evaluate(
        (th) => document.documentElement.setAttribute("data-theme", th),
        theme,
      );
      await dialog.screenshot({ path: `${SHOTS}/dialog-${theme}.png` });
    }
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-theme", "papyros"),
    );
  }

  // Nothing was written yet.
  expect(
    await withIpc<string>(
      page,
      `return ipc.readMockFile(arg.v + '/sub/deep.md');`,
      { v: VAULT },
    ),
  ).toBe("[d](../target.md)\n");

  await page.getByTestId("rename-links-confirm").click();
  expect(await renaming).toBe(true);
  await expect(dialog).toHaveCount(0);

  // index.md is open: its content changed in the editor, undoable, not on disk.
  await expect(page.locator(".cm-content")).toContainText("renamed.md");
  expect(
    await withIpc<string>(
      page,
      `return ipc.readMockFile(arg.v + '/sub/deep.md');`,
      { v: VAULT },
    ),
  ).toBe("[d](../renamed.md)\n");

  // No broken-link marks, and the link opens the renamed note.
  await page.evaluate(async () => {
    const main = await import("/src/main.ts" as string);
    main.getActiveApp().editor.setCursor(0);
  });
  await expect(page.locator(".cm-content .k-link-broken")).toHaveCount(0);
  await page
    .locator(".cm-content .k-link", { hasText: "a" })
    .first()
    .click({ modifiers: [MOD] });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const main = await import("/src/main.ts" as string);
        return main.getActiveApp().getCurrentPath();
      }),
    )
    .toBe(`${VAULT}/renamed.md`);
});
