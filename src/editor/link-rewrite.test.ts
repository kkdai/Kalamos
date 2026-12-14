import { describe, expect, it } from "vitest";
import {
  computeRelativePath,
  encodeMarkdownLinkPath,
} from "./link-autocomplete";
import {
  applyLinkEdits,
  mapMovedPath,
  planLinkRewrites,
  resolveLocalLinkTarget,
} from "./link-rewrite";

function rewrite(
  text: string,
  doc: string,
  move: { from: string; to: string },
  newDoc?: string,
): string {
  const moved = mapMovedPath(doc, move);
  return applyLinkEdits(
    text,
    planLinkRewrites(text, {
      oldDocPath: doc,
      newDocPath: newDoc ?? moved ?? doc,
      move,
    }),
  );
}

const A = { from: "/n/a.md", to: "/n/b.md" };

describe("planLinkRewrites (#216)", () => {
  it("rewrites the spellings from the issue and keeps anchors and titles", () => {
    const src = [
      "[x](a.md)",
      "[x](./a.md#h)",
      '[x](a.md "title")',
      "[x](<a.md>)",
      "![i](a.md)",
      "",
      "[ref]: a.md",
      "[x](a.md#a%20b)",
    ].join("\n");
    expect(rewrite(src, "/n/o.md", A)).toBe(
      [
        "[x](b.md)",
        "[x](./b.md#h)",
        '[x](b.md "title")',
        "[x](<b.md>)",
        "![i](b.md)",
        "",
        "[ref]: b.md",
        "[x](b.md#a%20b)",
      ].join("\n"),
    );
  });

  it("recomputes relative to the file that holds the link", () => {
    expect(rewrite("[x](../a.md)", "/n/sub/d.md", A)).toBe("[x](../b.md)");
    expect(rewrite("[x](./../a.md)", "/n/sub/d.md", A)).toBe("[x](../b.md)");
  });

  it("keeps percent-encoding and <...> style when the new name needs it", () => {
    const move = { from: "/n/a.md", to: "/n/my notes.md" };
    expect(rewrite("[x](a.md)", "/n/o.md", move)).toBe("[x](my%20notes.md)");
    expect(rewrite("[x](<a.md>)", "/n/o.md", move)).toBe("[x](<my notes.md>)");
    expect(
      rewrite("[x](a%2Eb.md)", "/n/o.md", {
        from: "/n/a.b.md",
        to: "/n/c d.md",
      }),
    ).toBe("[x](c%20d.md)");
    const cjk = { from: "/n/a.md", to: "/n/中文.md" };
    expect(
      rewrite("[x](%E4%B8%AD.md)", "/n/o.md", {
        from: "/n/中.md",
        to: "/n/文.md",
      }),
    ).toBe("[x](%E6%96%87.md)");
    expect(rewrite("[x](a.md)", "/n/o.md", cjk)).toBe("[x](中文.md)");
  });

  it("updates images under a renamed folder", () => {
    const move = { from: "/n/img", to: "/n/pics" };
    expect(
      rewrite("![a](img/x.png) ![b](./img/y.svg#z)", "/n/o.md", move),
    ).toBe("![a](pics/x.png) ![b](./pics/y.svg#z)");
  });

  it("leaves code, external urls, absolute paths and other files alone", () => {
    const src = [
      "`[x](a.md)`",
      "```",
      "[x](a.md)",
      "![i](a.md)",
      "```",
      "[x](https://e.com/a.md)",
      "[x](/n/a.md)",
      "[x](other.md)",
      "[x](#a)",
    ].join("\n");
    expect(rewrite(src, "/n/o.md", A)).toBe(src);
  });

  it("recomputes the links of a note that moves to another folder", () => {
    const move = { from: "/n/o.md", to: "/n/sub/o.md" };
    expect(
      rewrite("[x](a.md) [y](sub/c.md) ![i](p.png)", "/n/o.md", move),
    ).toBe("[x](../a.md) [y](c.md) ![i](../p.png)");
  });

  it("does not touch links inside a renamed folder that stay valid", () => {
    const move = { from: "/n/d", to: "/n/e" };
    const src = "[x](b.md) [y](../top.md)";
    expect(rewrite(src, "/n/d/a.md", move)).toBe(src);
  });
});

// ---- property test (fixed seed) --------------------------------------------

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function destOf(line: string): string | null {
  const m =
    /^!?\[[^\]]*\]\((<[^>]*>|(?:[^\s()]|\([^\s()]*\))*)|^\[id\d+\]: (<[^>]*>|\S+)/.exec(
      line,
    );
  return m ? (m[1] ?? m[2]) : null;
}

const NAMES = ["a", "b c", "中文", "n(1)", "x", "y", "z z", "d"];

/** Independent of the code under test: where a path ends up after the move. */
function expectedAfter(
  path: string,
  move: { from: string; to: string },
): string | null {
  if (path === move.from) return move.to;
  if (path.startsWith(`${move.from}/`)) {
    return move.to + path.slice(move.from.length);
  }
  return null;
}

describe("planLinkRewrites property (#216, seed 216)", () => {
  it("moved targets resolve to the new place; every other link is unchanged", () => {
    const rnd = mulberry32(216);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
    let checkedLinks = 0;
    for (let round = 0; round < 150; round++) {
      // random tree
      const dirs = ["/n"];
      for (let i = 0; i < 1 + Math.floor(rnd() * 4); i++) {
        dirs.push(`${pick(dirs)}/${pick(NAMES)}${i}`);
      }
      const files = new Set<string>();
      const docs: string[] = [];
      for (let i = 0; i < 3 + Math.floor(rnd() * 5); i++) {
        const ext = rnd() < 0.3 ? "png" : "md";
        const p = `${pick(dirs)}/${pick(NAMES)}${i}.${ext}`;
        files.add(p);
        if (ext === "md") docs.push(p);
      }
      const all = [...files];
      // random move: a file, or a folder that holds files
      let move: { from: string; to: string };
      if (rnd() < 0.5) {
        const f = pick(all);
        const dir = f.slice(0, f.lastIndexOf("/"));
        const ext = f.slice(f.lastIndexOf("."));
        move = { from: f, to: `${dir}/${pick(NAMES)}R${ext}` };
      } else {
        const d = pick(dirs.filter((x) => x !== "/n").concat(["/n/zz"]));
        const parent = d.slice(0, d.lastIndexOf("/"));
        move = { from: d, to: `${parent}/${pick(NAMES)}R` };
      }
      const after = new Set(all.map((f) => expectedAfter(f, move) ?? f));
      for (const doc of docs) {
        const lines: string[] = [];
        for (let i = 0; i < 6; i++) {
          const target = pick(all);
          const rel = computeRelativePath(doc, target) as string;
          const style = pick([
            "plain",
            "dot",
            "enc",
            "angle",
            "anchor",
            "title",
            "img",
            "ref",
          ]);
          const enc = encodeMarkdownLinkPath(rel);
          const dotted = rel.startsWith("..") ? rel : `./${rel}`;
          lines.push(
            {
              plain: `[t](${enc})`,
              dot: `[t](${encodeMarkdownLinkPath(dotted)})`,
              enc: `[t](${rel.split("/").map(encodeURIComponent).join("/")})`,
              angle: `[t](<${rel}>)`,
              anchor: `[t](${enc}#h)`,
              title: `[t](${enc} "ti")`,
              img: `![t](${enc})`,
              ref: `[id${i}]: ${enc}`,
            }[style] as string,
          );
        }
        lines.push("`[c](a.md)` https://x.y/a.md");
        const text = lines.join("\n\n");
        const newDoc = expectedAfter(doc, move) ?? doc;
        const edits = planLinkRewrites(text, {
          oldDocPath: doc,
          newDocPath: newDoc,
          move,
        });
        const out = applyLinkEdits(text, edits).split("\n\n");
        const oldLines = text.split("\n\n");
        for (let i = 0; i < oldLines.length; i++) {
          const oldDest = destOf(oldLines[i]);
          const oldTarget =
            oldDest === null ? null : resolveLocalLinkTarget(oldDest, doc);
          if (oldTarget === null) {
            expect(out[i]).toBe(oldLines[i]);
            continue;
          }
          checkedLinks++;
          const newTarget = expectedAfter(oldTarget, move) ?? oldTarget;
          const resolved = resolveLocalLinkTarget(
            destOf(out[i]) as string,
            newDoc,
          );
          // (a) resolves to the new location, which exists: no broken link
          expect(resolved, `${oldLines[i]} => ${out[i]}`).toBe(newTarget);
          expect(after.has(resolved as string)).toBe(true);
          // (b) links that did not move and live in a note that did not move: identical
          if (expectedAfter(oldTarget, move) === null && newDoc === doc) {
            expect(out[i]).toBe(oldLines[i]);
          }
        }
      }
    }
    expect(checkedLinks).toBeGreaterThan(500);
  });
});
