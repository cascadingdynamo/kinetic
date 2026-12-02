import { describe, expect, it } from "vitest";
import { displayHint } from "../integration/electron-harness.js";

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
