import { describe, expect, it } from "vitest";
import { displayHint, gpuHoldMs } from "../integration/electron-harness.js";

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
