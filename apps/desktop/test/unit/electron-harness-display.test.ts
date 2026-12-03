import { afterEach, describe, expect, it, vi } from "vitest";
import { displayHint, gpuHoldMs, holdGpu } from "../integration/electron-harness.js";

describe("displayHint", () => {
  it("names DISPLAY and WAYLAND_DISPLAY when Electron could not reach a display", () => {
    const err = "ERROR:ui/aura/env.cc:253] The platform failed to initialize.  Exiting.";
    const hint = displayHint(err, { DISPLAY: ":99" });
    expect(hint).toContain("DISPLAY=:99");
    expect(hint).toContain("WAYLAND_DISPLAY=(unset)");
    expect(hint).toContain("docs/guide/rendering.md");
    expect(displayHint("Missing X server or $DISPLAY", {})).toContain("DISPLAY=(unset)");
  });
  it("adds nothing for other exits", () => {
    expect(displayHint("some other crash", { DISPLAY: ":0" })).toBe("");
  });
});

describe.skipIf(process.platform !== "linux")("gpuHoldMs", () => {
  it("is the stress mode's --gpu-delay (seconds), else the launch's own hold", () => {
    expect(gpuHoldMs({})).toBe(0);
    expect(gpuHoldMs({}, 12_000)).toBe(12_000);
    expect(gpuHoldMs({ KINETIC_TEST_GPU_DELAY_S: "12" })).toBe(12_000);
    expect(gpuHoldMs({ KINETIC_TEST_GPU_DELAY_S: "1.5" }, 4000)).toBe(4000);
    expect(gpuHoldMs({ KINETIC_TEST_GPU_DELAY_S: "" })).toBe(0);
  });
  it("refuses a delay that is not seconds", () => {
    expect(() => gpuHoldMs({ KINETIC_TEST_GPU_DELAY_S: "12s" })).toThrow(/must be seconds/);
  });
});

describe("holdGpu", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("releases after the hold, then keeps releasing until stopped (a GPU process may start late)", () => {
    vi.useFakeTimers();
    const found = [0, 1, 0, 1];
    let calls = 0;
    const lines: string[] = [];
    const stop = holdGpu({
      holdMs: 1000,
      everyMs: 250,
      release: () => found[calls++] ?? 0,
      log: (l) => lines.push(l),
    });
    vi.advanceTimersByTime(999);
    expect(calls).toBe(0); // held
    vi.advanceTimersByTime(1);
    expect(calls).toBe(1);
    // the first release found nothing: said once, by name
    expect(lines).toEqual([
      expect.stringMatching(/gpu hold: no GPU process to release after 1000 ms/),
    ]);
    vi.advanceTimersByTime(750);
    expect(calls).toBe(4); // a later one (a relaunch after a GPU crash) is let go too
    stop();
    vi.advanceTimersByTime(5000);
    expect(calls).toBe(4);
    expect(lines.length).toBe(1);
  });

  it("stopped before the hold ends, it never releases", () => {
    vi.useFakeTimers();
    let calls = 0;
    const stop = holdGpu({ holdMs: 1000, release: () => ++calls, log: () => {} });
    stop();
    vi.advanceTimersByTime(5000);
    expect(calls).toBe(0);
  });
});
