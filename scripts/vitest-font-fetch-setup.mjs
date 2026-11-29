/**
 * Vitest-only setup: serve Vite `?url` `@fontsource/*.woff2` asset requests
 * directly from `node_modules` so jsdom tests running `buildExportHtml`
 * exercise the real `fetch` → base64 embedding path.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const FONTSOURCE_WOFF2_RE =
  /(node_modules\/@fontsource\/[^?#]+\.woff2)(?:[?#].*)?$/;

if (typeof globalThis.fetch === "function") {
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const match = FONTSOURCE_WOFF2_RE.exec(rawUrl);
    if (match) {
      const bytes = await readFile(resolve(process.cwd(), match[1]));
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: { "content-type": "font/woff2" },
      });
    }
    return originalFetch(input, init);
  };
}
