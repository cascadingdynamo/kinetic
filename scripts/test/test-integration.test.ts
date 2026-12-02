import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as wrapper from "../test-integration.mjs";

const {
  XVFB_SERVER_ARGS,
  chooseDisplay,
  exitCodeFor,
  findOnPath,
  killRecorded,
  kwinEnv,
  PROFILES_DIR_NAME,
  reapProfiles,
  reapStale,
  runtimeIsPrivate,
  validPid,
  writeState,
} = wrapper;

const tools = { kwin: "/usr/bin/kwin_wayland", xvfb: null };
const base = {
  platform: "linux",
  env: { XDG_RUNTIME_DIR: "/run/user/1000" },
  tools,
  runtimePrivate: true,
};

describe("chooseDisplay", () => {
  it("uses a private kwin on linux when available", () => {
    expect(chooseDisplay(base).mode).toBe("kwin");
  });
  it("runs CI and the opt-out directly unless xvfb is asked for", () => {
    expect(chooseDisplay({ ...base, env: { ...base.env, CI: "true" } }).mode).toBe("direct");
    expect(chooseDisplay({ ...base, env: { ...base.env, KINETIC_VDISPLAY: "0" } }).mode).toBe(
      "direct",
    );
  });
  it("uses xvfb when KINETIC_VDISPLAY=xvfb, even in CI (CI runs through this script)", () => {
    const x = { kwin: "/usr/bin/kwin_wayland", xvfb: "/usr/bin/xvfb-run" };
    const env = { ...base.env, CI: "true", KINETIC_VDISPLAY: "xvfb" };
    expect(chooseDisplay({ ...base, env, tools: x })).toEqual({ mode: "xvfb" });
  });
  it("fails loudly when KINETIC_VDISPLAY=xvfb and xvfb-run is missing", () => {
    const env = { ...base.env, CI: "true", KINETIC_VDISPLAY: "xvfb" };
    const r = chooseDisplay({ ...base, env, tools });
    expect(r.mode).toBe("fail");
    expect(r.notice).toMatch(/xvfb-run/);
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
  it("needs a private runtime dir for kwin (its run records are trusted)", () => {
    const shared = chooseDisplay({ ...base, runtimePrivate: false });
    expect(shared.mode).toBe("direct");
    expect(shared.notice).toMatch(/runtime folder/);
    const x = { kwin: "/usr/bin/kwin_wayland", xvfb: "/usr/bin/xvfb-run" };
    expect(chooseDisplay({ ...base, tools: x, runtimePrivate: false }).mode).toBe("xvfb");
  });
});

describe("XVFB_SERVER_ARGS", () => {
  it("keeps the X server from resetting when its last client leaves", () => {
    // Without -noreset a reset drops a client that is mid-connect: Electron then exits with
    // "The platform failed to initialize" (docs/guide/rendering.md, Tests).
    expect(XVFB_SERVER_ARGS.split(" ")).toContain("-noreset");
  });
  it("makes a screen larger than the biggest test window (2259x1271, 1280x1600)", () => {
    const m = /-screen 0 (\d+)x(\d+)x24/.exec(XVFB_SERVER_ARGS);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeGreaterThan(2259);
    expect(Number(m?.[2])).toBeGreaterThan(1600);
  });
});

describe("runtimeIsPrivate", () => {
  it("is the user's own folder with no group or other access", () => {
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o40700 }, 1000)).toBe(true);
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o40750 }, 1000)).toBe(false);
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o41777 }, 1000)).toBe(false);
    expect(runtimeIsPrivate({ uid: 0, mode: 0o40700 }, 1000)).toBe(false);
    expect(runtimeIsPrivate(null, 1000)).toBe(false);
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o40700 }, undefined)).toBe(false);
  });
});

describe("writeState", () => {
  it("writes a temp file and renames it into place (a reader never sees half a record)", () => {
    const calls: string[] = [];
    writeState(
      "/r/kinetic-test-1.json",
      { a: 1 },
      {
        write: (p: string, t: string) => calls.push(`write ${p} ${t}`),
        rename: (a: string, b: string) => calls.push(`rename ${a} ${b}`),
        pid: 42,
      },
    );
    expect(calls).toEqual([
      'write /r/kinetic-test-1.json.42.tmp {"a":1}',
      "rename /r/kinetic-test-1.json.42.tmp /r/kinetic-test-1.json",
    ]);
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
function world(
  files: Record<string, unknown>,
  procs: Record<number, Proc>,
  hasProc = true,
  envPids: number[] = [],
) {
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
    byEnv: (socket: string) => (socket === SOCK ? envPids : []),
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
  it("finds the children by their socket when the group was never recorded", () => {
    const { group: _g, ...noGroup } = good;
    const w = world({ [f]: noGroup }, procs, true, [8, 9, 1, 10]);
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [8, "SIGKILL"],
      [9, "SIGKILL"],
    ]);
  });
  it("finds the children by their socket when the group leader is dead", () => {
    const w = world({ [f]: good }, { 6: procs[6] as Proc }, true, [8, 9]);
    reapStale("/r", w.d);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [8, "SIGKILL"],
      [9, "SIGKILL"],
    ]);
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
  it("skips relative PATH entries (a planted ./kwin_wayland is never run)", () => {
    const env = { PATH: [".", "bin", "", "/b"].join(process.platform === "win32" ? ";" : ":") };
    expect(findOnPath("x", env, () => true)).toBe(join("/b", "x"));
  });
});

describe("killRecorded", () => {
  const f = `${SOCK}.json`;
  const other = {
    ...good,
    socket: "kinetic-test-55-abc",
    wrapper: { pid: 55, start: "100" },
  };
  it("kills the verified kwin and test group of the given wrapper, even while it lives", () => {
    const w = world(
      { [f]: good, "kinetic-test-55-abc.json": other },
      { ...procs, 5: { start: "100", cmd: "node test-integration.mjs" } },
    );
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [-7, "SIGKILL"],
    ]);
    expect(w.removed).toContain(f);
    expect(w.removed).not.toContain("kinetic-test-55-abc.json");
  });
  it("still kills the group and drops the files when kwin died after its check", () => {
    // kwin passed same() but exited before its SIGKILL: process.kill throws ESRCH
    const w = world({ [f]: good }, procs);
    const kill = w.d.kill;
    w.d.kill = (pid: number, sig: string) => {
      if (pid === 6) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      kill(pid, sig);
    };
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.kills).toEqual([[-7, "SIGKILL"]]);
    expect(w.removed).toEqual([f, SOCK, `${SOCK}.lock`]);
  });
  it("keeps going when a child found by its socket is already dead", () => {
    const w = world({ [f]: good }, { 6: procs[6] as Proc }, true, [8, 9]);
    const kill = w.d.kill;
    w.d.kill = (pid: number, sig: string) => {
      if (pid === 8) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      kill(pid, sig);
    };
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [9, "SIGKILL"],
    ]);
    expect(w.removed).toContain(f);
  });
  it("does not signal a reused pid, and needs /proc", () => {
    const w = world({ [f]: good }, { 7: { start: "999", cmd: "node vitest", pgid: 7 } });
    killRecorded("/r", 5, w.d);
    expect(w.kills).toEqual([]);
    const n = world({ [f]: good }, procs, false);
    expect(killRecorded("/r", 5, n.d)).toBe(0);
    expect(n.kills).toEqual([]);
  });
});

describe("reapProfiles", () => {
  const HOUR = 3600_000;
  const NOW = 100 * HOUR;
  const P = "/t/kinetic-test-profiles";
  type Entry = { dir?: boolean; link?: boolean; uid?: number; age: number };
  function profiles(entries: Record<string, Entry>, refs: string[] | null = [], hasProc = true) {
    const removed: string[] = [];
    const parent = { dir: true, link: false, uid: 1000, age: 0 };
    const stat = (e: Entry) => ({
      isDirectory: () => e.dir ?? true,
      isSymbolicLink: () => e.link ?? false,
      uid: e.uid ?? 1000,
      mtimeMs: NOW - e.age * HOUR,
    });
    const d = {
      hasProc,
      uid: 1000,
      now: () => NOW,
      list: () => Object.keys(entries),
      lstat: (p: string) => {
        if (p === P) return stat(parent);
        const e = entries[p.split("/").pop() as string];
        if (!e) throw new Error("ENOENT");
        return stat(e);
      },
      liveRefs: () => {
        if (refs === null) throw new Error("no /proc");
        return refs;
      },
      remove: (p: string) => void removed.push(p.split("/").pop() as string),
    };
    return { d, removed, parent };
  }
  it("removes only our own profile dirs older than 6 hours", () => {
    const w = profiles({
      "profile-old1": { age: 7 },
      "profile-new1": { age: 5 },
      "profile-them": { age: 9, uid: 0 },
      "profile-link": { age: 9, link: true },
      "profile-file": { age: 9, dir: false },
      "other-thing": { age: 9 },
    });
    expect(reapProfiles(P, w.d)).toBe(1);
    expect(w.removed).toEqual(["profile-old1"]);
  });
  it("keeps a dir that a live process names in its command line or environment", () => {
    const w = profiles({ "profile-old1": { age: 7 }, "profile-old2": { age: 8 } }, [
      `electron --user-data-dir=${P}/profile-old1`,
      `KINETIC_USER_DATA=${P}/profile-old2`,
    ]);
    expect(reapProfiles(P, w.d)).toBe(0);
    expect(w.removed).toEqual([]);
  });
  it("removes nothing without a way to prove it stale (no /proc, unreadable /proc)", () => {
    expect(reapProfiles(P, profiles({ "profile-old1": { age: 7 } }, [], false).d)).toBe(0);
    expect(reapProfiles(P, profiles({ "profile-old1": { age: 7 } }, null).d)).toBe(0);
  });
  it("removes nothing when the parent is not our own real folder", () => {
    const w = profiles({ "profile-old1": { age: 7 } });
    w.parent.link = true;
    expect(reapProfiles(P, w.d)).toBe(0);
    const v = profiles({ "profile-old1": { age: 7 } });
    v.parent.uid = 0;
    expect(reapProfiles(P, v.d)).toBe(0);
  });
  it("uses the same parent folder as the app harness, which every test uses", () => {
    const dir = join(__dirname, "../../apps/desktop/test/integration");
    expect(readFileSync(join(dir, "app-harness.ts"), "utf8")).toContain(`"${PROFILES_DIR_NAME}"`);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      expect(readFileSync(join(dir, f), "utf8"), f).not.toContain('"kinetic-userdata-"');
    }
  });
});
