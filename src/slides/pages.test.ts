import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { imageDocPathField, setImageDocPathEffect } from "../editor/images";
import { localFileUrl } from "../ipc";
import { slidePages } from "./pages";

const pages = (doc: string) => slidePages(EditorState.create({ doc }), false);

describe("Markdown slides", () => {
  it("splits only on top-level rules, not YAML, fenced code or quoted rules", async () => {
    const slides = await pages(
      "---\ntitle: Metadata\n---\n# Cover\n\n## Still cover\n\n```\n---\n```\n\n> ---\n\n---\n\n## Next\n\n---\n\n---\n",
    );
    expect(slides).toHaveLength(2);
    expect(slides[0].textContent).not.toContain("Metadata");
    expect(slides[0].querySelector("code")?.textContent).toContain("---");
    expect(slides[0].querySelector("blockquote hr")).not.toBeNull();
    expect(slides[0].querySelector("h2")?.textContent).toBe("Still cover");
    expect(slides[1].querySelector("h2")?.textContent).toBe("Next");
  });

  it("falls back to H2 sections, retaining the heading and optional cover", async () => {
    const slides = await pages(
      "# 封面\n\n## 甲\n\n段落\n\n### 細節\n\n乙\n---\n",
    );
    expect(slides).toHaveLength(3);
    expect(slides[1].querySelector("h3")?.textContent).toBe("細節");
    expect(slides[2].querySelector("h2")?.textContent).toBe("乙");
    expect(await pages("## First\n\n## Second")).toHaveLength(2);
    expect(await pages("---\ntitle: Empty\n---")).toHaveLength(0);
    expect(await pages("Single paragraph")).toHaveLength(1);
  });

  it("uses local asset URLs but doesn't navigate, fetch remote images or run raw HTML", async () => {
    const state = EditorState.create({
      doc: "---\ntypora-root-url: assets\n---\n![圖](/p.png)\n\n---\n\n![alt](https://example.org/p.png) [Link](https://example.org)\n\n<script>alert(1)</script>",
      extensions: [imageDocPathField],
    }).update({
      effects: setImageDocPathEffect.of("/tmp/kalamos-test/deck.md"),
    }).state;
    const [cover, second] = await slidePages(state, false);
    expect(cover.querySelector("img")?.getAttribute("src")).toBe(
      localFileUrl("/tmp/kalamos-test/assets/p.png"),
    );
    expect(second.querySelector("img, a[href], script")).toBeNull();
    expect(second.textContent).toContain("[alt]");
    expect(second.textContent).toContain("Link");
  });
});
