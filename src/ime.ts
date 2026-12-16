/**
 * The one place that decides whether a keydown belongs to an IME composition.
 *
 * In WKWebView the Enter that confirms a composition arrives with
 * `isComposing === false` and `keyCode === 229`, so `e.isComposing` alone
 * submits half-typed text. `scripts/check-rules.mjs` (`ime-keydown`) rejects
 * `.isComposing` / `keyCode === 229` on keydown anywhere else.
 */

/** True when this keydown is part of (or just ended) an IME composition. */
export function isImeKey(e: KeyboardEvent, composing = false): boolean {
  return composing || e.isComposing || e.keyCode === 229;
}

/** Tracks compositionstart/end on `el`; the returned function answers `isImeKey` for its keydowns. */
export function createImeGuard(el: EventTarget): (e: KeyboardEvent) => boolean {
  let composing = false;
  el.addEventListener("compositionstart", () => {
    composing = true;
  });
  el.addEventListener("compositionend", () => {
    composing = false;
  });
  return (e) => isImeKey(e, composing);
}
