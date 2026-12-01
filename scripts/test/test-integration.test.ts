import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as wrapper from "../test-integration.mjs";

// biome-ignore lint/suspicious/noExplicitAny: the script is untyped JavaScript
const { chooseDisplay, exitCodeFor, findOnPath, kwinEnv, reapStale, validPid } = wrapper as any;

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

type Proc = { start: string; cmd: string; pgid?: number };
function world(files: Record<string, unknown>, procs: Record<number, Proc>, hasProc = true) {
  const kills: [number, string][] = [];
  const removed: string[] = [];
  const d = {
    hasProc,
    list: () => Object.keys(files),
    read: (p: string) => {
      const v = files[p.split("/").pop() as string];
      return typeof v === "string" ? v : JSON.stringify(v);
    },
    remove: (p: string) => removed.push(p.split("/").pop() as string),
    start: (pid: number) => procs[pid]?.start ?? null,
    pgid: (pid: number) => procs[pid]?.pgid ?? null,
    cmdline: (pid: number) => procs[pid]?.cmd ?? null,
    byEnv: () => [] as number[],
    kill: (pid: number, sig: string) => void kills.push([pid, sig]),
    self: 10,
    parent: 11,
  };
  return { d, kills, removed };
}
const SOCK = "kinetic-test-5-abc";
const good = {
  socket: SOCK,
  wrapper: { pid: 5, start: "100" },
  kwin: { pid: 6, start: "101" },
  group: { pid: 7, start: "102" },
};
const procs: Record<number, Proc> = {
  6: { start: "101", cmd: `kwin_wayland --virtual --socket ${SOCK}` },
  7: { start: "102", cmd: "node vitest.mjs run", pgid: 7 },
};

describe("reapStale", () => {
  const f = `${SOCK}.json`;
  it("kills a verified kwin and test group when the wrapper is gone", () => {
    const w = world({ [f]: good }, procs);
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [-7, "SIGKILL"],
    ]);
    expect(w.removed).toContain(f);
  });
  it("leaves a run whose wrapper is alive", () => {
    const w = world({ [f]: good }, { ...procs, 5: { start: "100", cmd: "node" } });
    expect(reapStale("/r", w.d)).toBe(0);
    expect(w.kills).toEqual([]);
  });
  it("does not signal a process whose pid was reused", () => {
    const w = world(
      { [f]: good },
      { 6: { start: "999", cmd: `kwin ${SOCK}` }, 7: { start: "102", cmd: "firefox", pgid: 7 } },
    );
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
  });
  it("does not signal a group whose leader is not a group leader", () => {
    const w = world({ [f]: good }, { 7: { start: "102", cmd: "node vitest", pgid: 1 } });
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
  });
  it("corrupt state with groupPid 1 signals nothing and is deleted", () => {
    const bad = {
      socket: SOCK,
      wrapper: { pid: 5, start: "100" },
      group: { pid: 1, start: "1" },
      kwin: { pid: 1, start: "1" },
    };
    const w = world(
      {
        [f]: bad,
        [`${SOCK}x.json`]: "{not json",
        "kinetic-test-y.json": { socket: SOCK, wrapper: { pid: 5, start: null } },
      },
      { 1: { start: "1", cmd: `init vitest ${SOCK}`, pgid: 1 } },
    );
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
    expect(w.removed).toContain(`${SOCK}x.json`);
    expect(w.removed).toContain("kinetic-test-y.json");
  });
  it("never signals this process or its parent", () => {
    const rec = { ...good, kwin: { pid: 10, start: "1" }, group: { pid: 11, start: "1" } };
    const w = world(
      { [f]: rec },
      { 10: { start: "1", cmd: SOCK }, 11: { start: "1", cmd: "vitest", pgid: 11 } },
    );
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
  });
  it("reaps nothing without /proc", () => {
    const w = world({ [f]: good }, procs, false);
    expect(reapStale("/r", w.d)).toBe(0);
    expect(w.kills).toEqual([]);
  });
  it("validPid rejects 0, 1, negatives, floats, strings, self and parent", () => {
    const d = { self: 10, parent: 11 };
    for (const n of [0, 1, -5, 2.5, "7", null, 10, 11]) expect(validPid(n, d)).toBe(false);
    expect(validPid(12, d)).toBe(true);
  });
});

describe("findOnPath", () => {
  it("only accepts what the executable check accepts", () => {
    const env = { PATH: "/a:/b" };
    expect(findOnPath("x", env, (p: string) => p === "/b/x")).toBe("/b/x");
    expect(findOnPath("x", env, () => false)).toBeNull();
  });
});
