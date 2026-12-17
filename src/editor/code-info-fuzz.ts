/** Seeded random generators for the #224 property tests (not shipped: only tests import this). */

/** Small deterministic PRNG: the same seed always gives the same sequence. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rnd: () => number, items: readonly T[]): T {
  return items[Math.floor(rnd() * items.length)];
}

const TOKENS = [
  "go",
  "c++",
  "diff",
  "python",
  "{3}",
  "{3,5-7}",
  "{ 1 , 2 }",
  "{}",
  "{0}",
  "{9-2}",
  "{x}",
  "{",
  "}",
  'title="a.go"',
  "title='b c'",
  'title=""',
  'title="q\\"x"',
  'title="back\\\\"',
  'title="open',
  "title=bare",
  'file="../a b.go"',
  'lines="3-9"',
  "x=1",
  '"',
  "'",
  "=",
  "\\",
  "é中",
];

/** An info string made of a random mix of valid, odd and broken tokens. */
export function randomInfoString(rnd: () => number): string {
  const n = Math.floor(rnd() * 6);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) parts.push(pick(rnd, TOKENS));
  const sep = () => pick(rnd, [" ", " ", "  ", "\t"]);
  let out = "";
  for (const p of parts) out += (out ? sep() : "") + p;
  return out;
}
