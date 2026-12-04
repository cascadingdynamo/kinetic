/**
 * Waits until an element stops moving: its rectangle is the same on two animation frames in a
 * row (a slide, a grow or a font swap can still be going after the input that started it).
 * Polls up to `INPUT_WAIT_MS`; an element that is missing or `visibility: hidden` counts as not
 * there yet. Never a fixed sleep.
 */
import { vi } from "vitest";
import { type AppHarness, INPUT_WAIT_MS } from "./app-harness.js";

export async function layoutSettled(a: AppHarness, selector: string): Promise<DOMRect> {
  let rect: DOMRect | undefined;
  await vi.waitFor(
    async () => {
      const got = (await a.ui(`(async () => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || getComputedStyle(el).visibility === 'hidden') return null;
        const read = () => JSON.stringify(el.getBoundingClientRect());
        const before = read();
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        const after = read();
        return before === after ? JSON.parse(after) : null;
      })()`)) as DOMRect | null;
      if (!got) throw new Error(`layoutSettled: ${selector} is not still yet`);
      rect = got;
    },
    { timeout: INPUT_WAIT_MS, interval: 20 },
  );
  return rect as DOMRect;
}
