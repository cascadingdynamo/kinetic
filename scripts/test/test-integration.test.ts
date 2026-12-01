import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { chooseDisplay, kwinEnv } from "../test-integration.mjs";

const tools = { kwin: "/usr/bin/kwin_wayland", xvfb: null };
const base = { platform: "linux", env: { XDG_RUNTIME_DIR: "/run/user/1000" }, tools };

describe("chooseDisplay", () => {
  it("uses a private kwin on linux when available", () => {
    expect(chooseDisplay(base).mode).toBe("kwin");
  });
  it("leaves CI (own xvfb) and opt-out alone", () => {
    expect(chooseDisplay({ ...base, env: { ...base.env, CI: "true" } }).mode).toBe("direct");
    expect(chooseDisplay({ ...base, env: { ...base.env, KINETIC_VDISPLAY: "0" } }).mode).toBe(
      "direct",
    );
  });
  it("does not nest", () => {
    const env = { ...base.env, KINETIC_VDISPLAY_ACTIVE: "1" };
    expect(chooseDisplay({ ...base, env }).mode).toBe("direct");
  });
  it("runs direct on windows and mac without a notice", () => {
    expect(chooseDisplay({ ...base, platform: "win32" })).toEqual({ mode: "direct" });
  });
  it("falls back to xvfb, then to direct with a notice", () => {
    const x = { kwin: null, xvfb: "/usr/bin/xvfb-run" };
    expect(chooseDisplay({ ...base, tools: x }).mode).toBe("xvfb");
    const none = chooseDisplay({ ...base, tools: { kwin: null, xvfb: null } });
    expect(none.mode).toBe("direct");
    expect(none.notice).toMatch(/no virtual display/);
  });
  it("needs a runtime dir for kwin", () => {
    expect(chooseDisplay({ ...base, env: {}, tools }).mode).toBe("direct");
  });
});

describe("kwinEnv", () => {
  it("points at the private socket and drops DISPLAY", () => {
    const e = kwinEnv({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", A: "1" }, "s");
    expect(e.WAYLAND_DISPLAY).toBe("s");
    expect(e.DISPLAY).toBeUndefined();
    expect(e.A).toBe("1");
  });
});
