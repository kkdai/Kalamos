import type { Page } from "@playwright/test";

// The only place in tests/e2e allowed to wait on the wall clock
// (scripts/check-rules.mjs rule no-wall-clock-wait). Pick the helper that
// names why you wait; prefer web-first assertions (expect(...).toHaveX,
// expect.poll) whenever the page exposes the state you are waiting for.

/**
 * Wait until the given elements stop moving or resizing (a CSS transition has
 * finished). Resolves once every rect is unchanged for `stableFrames` frames.
 */
export async function settleLayout(
  page: Page,
  selectors: string[],
  stableFrames = 4,
): Promise<void> {
  await page.evaluate(
    ({ selectors, stableFrames }) =>
      new Promise<void>((resolve) => {
        const key = () =>
          selectors
            .map((s) => {
              const r = document.querySelector(s)?.getBoundingClientRect();
              return r ? `${r.left},${r.top},${r.width},${r.height}` : "none";
            })
            .join("|");
        let last = key();
        let stable = 0;
        const tick = () => {
          const now = key();
          stable = now === last ? stable + 1 : 0;
          last = now;
          if (stable >= stableFrames) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { selectors, stableFrames },
  );
}

/**
 * Let `ms` pass so that something which must NOT happen (a popup, an IPC call,
 * a debounced write) had its chance to. Only for negative assertions: for
 * positive ones, assert on the state itself.
 */
export async function quietPeriod(page: Page, ms: number): Promise<void> {
  await page.waitForTimeout(ms);
}

/**
 * Let real time pass because the app measures it (undo grouping, key-repeat
 * windows). State why at the call site.
 */
export async function waitRealTime(
  page: Page,
  ms: number,
  _reason: string,
): Promise<void> {
  await page.waitForTimeout(ms);
}
