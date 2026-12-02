import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import * as heavy from "../heavy-lock.mjs";

const {
  CHECKOUT,
  DEFAULT_MIN_MEM_MB,
  lockFile,
  lockPlan,
  memAvailableMb,
  memoryFloorMb,
  waitForMemory,
  waitingLine,
} = heavy;

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = join(HERE, "..", "heavy-lock.mjs");
const dir = mkdtempSync(join(tmpdir(), "kinetic-heavy-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("lockFile", () => {
  it("is one path for the whole machine, whatever the checkout or cwd", () => {
    const env = { XDG_RUNTIME_DIR: "/run/user/1000" };
    expect(lockFile(env, "/tmp")).toBe("/run/user/1000/kinetic-heavy.lock");
    expect(lockFile({}, "/tmp")).toBe("/tmp/kinetic-heavy.lock");
    expect(lockFile(env, "/tmp")).not.toContain(CHECKOUT);
  });
  it("can be pointed elsewhere (tests of the lock itself)", () => {
    expect(lockFile({ KINETIC_HEAVY_LOCK_FILE: "/x/l" }, "/tmp")).toBe("/x/l");
  });
});

describe("lockPlan", () => {
  it("skips the lock in CI", () => {
    expect(lockPlan({ env: { CI: "true" }, platform: "linux", flock: "/usr/bin/flock" }).mode).toBe(
      "skip",
    );
  });
  it("does not lock again inside a run that holds it (no deadlock)", () => {
    const env = { KINETIC_HEAVY_LOCK_HELD: "123" };
    expect(lockPlan({ env, platform: "linux", flock: "/usr/bin/flock" }).mode).toBe("held");
  });
  it("uses flock(1) when present", () => {
    expect(lockPlan({ env: {}, platform: "linux", flock: "/usr/bin/flock" }).mode).toBe("flock");
  });
  it("runs unlocked with a notice without flock (Windows)", () => {
    const p = lockPlan({ env: {}, platform: "win32", flock: null });
    expect(p.mode).toBe("unlocked");
    expect(p.notice).toMatch(/Windows/);
    expect(lockPlan({ env: {}, platform: "linux", flock: null }).notice).toMatch(/flock/);
  });
});

describe("waitingLine", () => {
  it("names the holder's pid and checkout", () => {
    expect(waitingLine({ pid: 42, checkout: "/w/a" })).toBe(
      "waiting for another Kinetic test run (pid 42, /w/a) to finish",
    );
    expect(waitingLine(null)).toBe("waiting for another Kinetic test run to finish");
  });
});

describe("memory floor", () => {
  it("reads MemAvailable in MB", () => {
    expect(memAvailableMb("MemTotal: 16000000 kB\nMemAvailable:    2457600 kB\n")).toBe(2400);
    expect(memAvailableMb("nothing here")).toBeNull();
  });
  it("is 2400 MB unless KINETIC_MIN_MEM_MB says otherwise", () => {
    expect(DEFAULT_MIN_MEM_MB).toBe(2400);
    expect(memoryFloorMb({})).toBe(2400);
    expect(memoryFloorMb({ KINETIC_MIN_MEM_MB: "1000" })).toBe(1000);
    expect(memoryFloorMb({ KINETIC_MIN_MEM_MB: "0" })).toBe(0);
    expect(() => memoryFloorMb({ KINETIC_MIN_MEM_MB: "lots" })).toThrow(/KINETIC_MIN_MEM_MB/);
  });
  const clock = () => {
    let now = 0;
    return {
      now: () => now,
      pause: async (ms: number) => {
        now += ms;
      },
    };
  };
  it("starts at once with enough memory", async () => {
    const lines: string[] = [];
    const r = await waitForMemory({
      floorMb: 2400,
      available: () => 3000,
      log: (l: string) => lines.push(l),
      ...clock(),
    });
    expect(r.ok).toBe(true);
    expect(lines).toEqual([]);
  });
  it("waits, saying so once, and starts when memory frees up", async () => {
    const seen = [1000, 1000, 3000];
    const lines: string[] = [];
    const r = await waitForMemory({
      floorMb: 2400,
      available: () => seen.shift() ?? 3000,
      log: (l: string) => lines.push(l),
      ...clock(),
    });
    expect(r.ok).toBe(true);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/1000 MB available, the floor is 2400 MB/);
  });
  it("refuses after the bound with a clear message naming the override", async () => {
    const r = await waitForMemory({
      floorMb: 2400,
      available: () => 1000,
      timeoutMs: 60_000,
      log: () => {},
      ...clock(),
    });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/not enough free memory/);
    expect(r.message).toMatch(/KINETIC_MIN_MEM_MB/);
  });
  it("a floor of 0 turns the check off", async () => {
    const r = await waitForMemory({ floorMb: 0, available: () => 1, log: () => {}, ...clock() });
    expect(r.ok).toBe(true);
  });
});

/** Starts the helper around a child that marks `name` and runs until its stdin closes. */
function contender(name: string, env: Record<string, string | undefined> = {}) {
  const marker = join(dir, name);
  const script = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, ""); process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`;
  const base: Record<string, string | undefined> = { ...process.env };
  delete base.CI;
  delete base.KINETIC_HEAVY_LOCK_HELD;
  const child = spawn(process.execPath, [HELPER, process.execPath, "-e", script], {
    env: { ...base, KINETIC_HEAVY_LOCK_FILE: join(dir, "heavy.lock"), ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let err = "";
  child.stderr?.on("data", (d) => {
    err += d;
  });
  const exited = new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  return { child, marker, err: () => err, exited };
}

const end = (c: ChildProcess) => c.stdin?.end();

describe("heavy-lock CLI (flock)", () => {
  it.skipIf(process.platform === "win32")(
    "a second contender waits, prints the holder, then runs",
    async () => {
      const a = contender("a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("b");
      await vi.waitFor(() => expect(b.err()).toMatch(/waiting for another Kinetic test run/), {
        timeout: 10_000,
      });
      expect(b.err()).toContain(`(pid ${a.child.pid}, ${CHECKOUT})`);
      expect(b.err().match(/waiting/g)).toHaveLength(1);
      expect(existsSync(b.marker)).toBe(false);
      end(a.child);
      expect(await a.exited).toBe(0);
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      end(b.child);
      expect(await b.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "does not deadlock when run inside itself",
    async () => {
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const child = spawn(
        process.execPath,
        [HELPER, process.execPath, HELPER, process.execPath, "-e", "process.exit(7)"],
        { env: { ...base, KINETIC_HEAVY_LOCK_FILE: join(dir, "nested.lock") }, stdio: "ignore" },
      );
      const code = await new Promise((r) => child.on("exit", r));
      expect(code).toBe(7); // the inner command ran and its exit code came through both
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "in CI it never waits",
    async () => {
      const a = contender("ci-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("ci-b", { CI: "true" });
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      expect(b.err()).not.toMatch(/waiting/);
      end(b.child);
      end(a.child);
      expect(await b.exited).toBe(0);
      expect(await a.exited).toBe(0);
    },
    30_000,
  );
});
