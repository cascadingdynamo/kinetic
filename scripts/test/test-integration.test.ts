import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { chooseDisplay, exitCodeFor, kwinEnv, staleRuns } from "../test-integration.mjs";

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

describe("cleanup helpers", () => {
  it("picks only runs whose wrapper is gone or its pid was reused", () => {
    const runs = [
      { wrapperPid: 1, wrapperStart: "10" },
      { wrapperPid: 2, wrapperStart: "20" },
      { wrapperPid: 3, wrapperStart: "30" },
    ];
    const alive = (pid: number, start: string) => pid === 1 && start === "10";
    expect(staleRuns(runs, alive).map((r: { wrapperPid: number }) => r.wrapperPid)).toEqual([2, 3]);
  });
  it("maps signals to shell exit codes", () => {
    expect(exitCodeFor(3, null)).toBe(3);
    expect(exitCodeFor(null, "SIGTERM")).toBe(143);
    expect(exitCodeFor(null, "SIGINT")).toBe(130);
  });
  it("forces the wayland ozone hint and drops a stale socket fd", () => {
    const e = kwinEnv({ ELECTRON_OZONE_PLATFORM_HINT: "x11", WAYLAND_SOCKET: "7" }, "s");
    expect(e.ELECTRON_OZONE_PLATFORM_HINT).toBe("wayland");
    expect(e.WAYLAND_SOCKET).toBeUndefined();
  });
});
