import { describe, expect, it } from "vitest";
import { createImeGuard, isImeKey } from "./ime";

function key(init: KeyboardEventInit & { keyCode?: number }) {
  const e = new KeyboardEvent("keydown", { key: "Enter", ...init });
  if (init.keyCode !== undefined)
    Object.defineProperty(e, "keyCode", { value: init.keyCode });
  return e;
}

describe("isImeKey", () => {
  it("is false for a plain Enter", () => {
    expect(isImeKey(key({ keyCode: 13 }))).toBe(false);
  });
  it("catches isComposing", () => {
    expect(isImeKey(key({ isComposing: true }))).toBe(true);
  });
  it("catches keyCode 229 even when isComposing is already false (WKWebView)", () => {
    expect(isImeKey(key({ isComposing: false, keyCode: 229 }))).toBe(true);
  });
  it("catches a tracked composition flag", () => {
    expect(isImeKey(key({ keyCode: 13 }), true)).toBe(true);
  });
});

describe("createImeGuard", () => {
  it("is true between compositionstart and compositionend", () => {
    const input = document.createElement("input");
    const ime = createImeGuard(input);
    const enter = () => key({ keyCode: 13 });
    expect(ime(enter())).toBe(false);
    input.dispatchEvent(new Event("compositionstart"));
    expect(ime(enter())).toBe(true);
    input.dispatchEvent(new Event("compositionend"));
    expect(ime(enter())).toBe(false);
  });
});
