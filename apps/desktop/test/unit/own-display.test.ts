/**
 * Each integration test file's apps get a private display of their own (own-display.ts): test
 * apps of files running at once never share a window manager, so one app's window can't take
 * the system's focus from another's (a menu in Settings closing by itself, keys lost).
 */
import { describe, expect, it } from "vitest";
import { ownDisplayEnv, ownDisplayPlan } from "../integration/own-display.js";

const KWIN = {
  KINETIC_VDISPLAY_KIND: "kwin",
  KINETIC_VDISPLAY_TOOL: "/usr/bin/kwin_wayland",
  KINETIC_VDISPLAY_SIZE: "2600x1700",
  WAYLAND_DISPLAY: "kinetic-test-10-abc",
};

describe("a test file's own display", () => {
  it("kwin: a virtual kwin on a socket named after the run's and this process", () => {
    expect(ownDisplayPlan(KWIN, 42)).toEqual({
      kind: "kwin",
      command: "/usr/bin/kwin_wayland",
      args: [
        "--virtual",
        "--socket",
        "kinetic-test-10-abc-42",
        "--width",
        "2600",
        "--height",
        "1700",
      ],
      socket: "kinetic-test-10-abc-42",
    });
  });

  it("xvfb: an Xvfb that names its display on fd 3, the size and the run's server options", () => {
    const plan = ownDisplayPlan(
      {
        KINETIC_VDISPLAY_KIND: "xvfb",
        KINETIC_VDISPLAY_TOOL: "/usr/bin/Xvfb",
        KINETIC_VDISPLAY_SIZE: "2600x1700",
      },
      42,
    );
    expect(plan).toEqual({
      kind: "xvfb",
      command: "/usr/bin/Xvfb",
      args: ["-displayfd", "3", "-screen", "0", "2600x1700x24", "-noreset", "-nolisten", "tcp"],
    });
  });

  it("none on a real display, on Windows, or when the run says nothing of one", () => {
    expect(ownDisplayPlan({}, 42)).toBeNull();
    expect(ownDisplayPlan({ ...KWIN, KINETIC_VDISPLAY_SIZE: "big" }, 42)).toBeNull();
    expect(ownDisplayPlan({ ...KWIN, KINETIC_VDISPLAY_KIND: "other" }, 42)).toBeNull();
    expect(ownDisplayPlan({ ...KWIN, WAYLAND_DISPLAY: undefined }, 42)).toBeNull();
  });

  it("the apps' env points at it", () => {
    const kwin = ownDisplayPlan(KWIN, 42);
    if (!kwin) throw new Error("no plan");
    expect(ownDisplayEnv(kwin, "")).toEqual({ WAYLAND_DISPLAY: "kinetic-test-10-abc-42" });
    const xvfb = ownDisplayPlan(
      { KINETIC_VDISPLAY_KIND: "xvfb", KINETIC_VDISPLAY_TOOL: "/x", KINETIC_VDISPLAY_SIZE: "1x1" },
      1,
    );
    if (!xvfb) throw new Error("no plan");
    expect(ownDisplayEnv(xvfb, "7\n")).toEqual({ DISPLAY: ":7" });
  });
});
