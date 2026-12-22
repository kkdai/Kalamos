import type { EditorState } from "@codemirror/state";
import {
  effectiveImageRoot,
  imageDocPathField,
  resolveImageSrc,
} from "../editor/images";
import { escapeHtml, renderMarkdownBody } from "../export/html";

/** Render once so references, equation numbering and image roots span the deck. */
export async function slidePages(
  state: EditorState,
  mathAutoNumber: boolean,
): Promise<HTMLElement[]> {
  const docPath = state.field(imageDocPathField, false) ?? null;
  const root = effectiveImageRoot(state);
  const { body } = await renderMarkdownBody(state.doc.toString(), {
    docPath,
    mathAutoNumber,
    hooks: {
      // Use the editor's existing asset scope, not the PDF WebView's file:// URLs.
      // Opening a deck must not fetch every remote image in the document.
      renderImage(href, alt, title, style) {
        const src = resolveImageSrc(href, docPath, undefined, root);
        if (src.kind !== "local" && src.kind !== "data") {
          return `<span class="k-image-missing">[${escapeHtml(alt || href)}]</span>`;
        }
        return `<img src="${escapeHtml(src.url)}" alt="${escapeHtml(alt)}" title="${escapeHtml(title)}" style="${escapeHtml(style)}">`;
      },
      renderHeading: (level, _id, html) => `<h${level}>${html}</h${level}>`,
    },
  });

  // Keep the rendered nodes inert until their page is shown. Never navigate the
  // application WebView away from the open document when a link is clicked.
  const template = document.createElement("template");
  template.innerHTML = body;
  const content = template.content;
  for (const link of content.querySelectorAll("a")) {
    link.removeAttribute("href");
    link.removeAttribute("xlink:href");
  }
  // Only top-level Markdown rules count. Front matter, code, nested quotes and
  // the rule in the generated footnotes section are not page breaks.
  const blocks = Array.from(content.children);
  const explicit = blocks.some((block) => block.tagName === "HR");
  const pages: HTMLElement[] = [];
  let page = document.createElement("article");
  for (const block of blocks) {
    const rule = block.tagName === "HR";
    if (rule || (!explicit && block.tagName === "H2")) {
      if (page.childElementCount) pages.push(page);
      page = document.createElement("article");
    }
    if (!rule) page.append(block);
  }
  if (page.childElementCount) pages.push(page);
  return pages;
}
