/** Hearing that a new GPU process is up, with a stand-in for the page's canvas. */
import { expect, it, vi } from "vitest";
import { onGpuBack } from "../../src/ui/panels/preview/gpu-back.js";

it("tells of each new GPU process until stopped, and draws on its canvas so it hears the next", () => {
  const fillRect = vi.fn();
  const canvas = Object.assign(new EventTarget(), { getContext: () => ({ fillRect }) });
  const back = vi.fn();
  const stop = onGpuBack({ createElement: () => canvas } as unknown as Document, back);
  expect(fillRect).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
  for (const times of [1, 2]) {
    canvas.dispatchEvent(new Event("contextrestored"));
    expect(back).toHaveBeenCalledTimes(times);
    expect(fillRect).toHaveBeenCalledTimes(times + 1);
  }
  stop();
  canvas.dispatchEvent(new Event("contextrestored"));
  expect(back).toHaveBeenCalledTimes(2);
});
