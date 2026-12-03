import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import * as heavy from "../heavy-lock.mjs";

const {
  CHECKOUT,
  DEFAULT_MIN_MEM_MB,
  liveHolder,
  lockFile,
  lockWithMemory,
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
  const none = { uid: 1000, dirExists: () => false };
  it("is one path for the whole machine, whatever the checkout, cwd or TMPDIR", () => {
    const env = { XDG_RUNTIME_DIR: "/run/user/1000", TMPDIR: "/tmp/elsewhere" };
    expect(lockFile(env, none)).toBe(join("/run/user/1000", "kinetic-heavy.lock"));
    expect(lockFile(env, none)).not.toContain(CHECKOUT);
  });
  it("without XDG_RUNTIME_DIR uses the user's runtime folder if there is one", () => {
    const run = { uid: 1000, dirExists: (d: string) => d === "/run/user/1000" };
    expect(lockFile({ TMPDIR: "/tmp/x" }, run)).toBe("/run/user/1000/kinetic-heavy.lock");
  });
  it("else a fixed /tmp path with the uid in it, never TMPDIR", () => {
    expect(lockFile({ TMPDIR: "/tmp/x" }, none)).toBe("/tmp/kinetic-heavy-1000.lock");
    expect(lockFile({}, none, "kinetic-typecheck")).toBe("/tmp/kinetic-typecheck-1000.lock");
  });
  it("can be pointed elsewhere (tests of the lock itself)", () => {
    expect(lockFile({ KINETIC_HEAVY_LOCK_FILE: "/x/l" }, none)).toBe("/x/l");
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
  it("says how long it has waited when it repeats", () => {
    expect(waitingLine({ pid: 42, checkout: "/w/a" }, 90_000)).toBe(
      "still waiting for another Kinetic test run (pid 42, /w/a) to finish (1 min 30 s so far)",
    );
    expect(waitingLine(null, 30_000)).toBe(
      "still waiting for another Kinetic test run to finish (30 s so far)",
    );
  });
});

describe("liveHolder", () => {
  const rec = { pid: 42, start: "100", checkout: "/w/a" };
  it("keeps a holder whose process is the one recorded", () => {
    expect(liveHolder(rec, { alive: () => true, start: () => "100" })).toEqual(rec);
  });
  it("drops a holder whose process is gone or was reused (stale record)", () => {
    expect(liveHolder(rec, { alive: () => false, start: () => null })).toBeNull();
    expect(liveHolder(rec, { alive: () => true, start: () => "999" })).toBeNull();
    expect(liveHolder(null, { alive: () => true, start: () => "100" })).toBeNull();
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

describe("lockWithMemory (lock, then the memory floor, never waiting for memory while locked)", () => {
  function world(mem: number[]) {
    const log: string[] = [];
    let now = 0;
    const deps = {
      acquire: async () => {
        log.push("lock");
        return {
          release: async () => {
            log.push("unlock");
          },
        };
      },
      available: () => {
        const m = mem.length > 1 ? (mem.shift() as number) : (mem[0] as number);
        log.push(`mem ${m}`);
        return m;
      },
      now: () => now,
      pause: async (ms: number) => {
        log.push("pause");
        now += ms;
      },
      log: () => {},
    };
    return { log, deps };
  }
  it("starts at once when there is memory enough", async () => {
    const w = world([3000]);
    const r = await lockWithMemory({ floorMb: 2400, ...w.deps });
    expect(r.ok).toBe(true);
    expect(w.log).toEqual(["lock", "mem 3000"]);
  });
  it("lets the lock go while it waits for memory, then takes it again", async () => {
    const w = world([1000, 1000, 3000, 3000]);
    const r = await lockWithMemory({ floorMb: 2400, ...w.deps });
    expect(r.ok).toBe(true);
    const i = w.log.indexOf("unlock");
    expect(i).toBeGreaterThan(0);
    expect(w.log.indexOf("pause")).toBeGreaterThan(i); // no pause while holding the lock
    expect(w.log.slice(-2)).toEqual(["lock", "mem 3000"]);
  });
  it("refuses after the bound, without holding the lock", async () => {
    const w = world([1000]);
    const r = await lockWithMemory({ floorMb: 2400, timeoutMs: 20_000, ...w.deps });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/KINETIC_MIN_MEM_MB/);
    expect(w.log.filter((l) => l === "lock").length).toBe(
      w.log.filter((l) => l === "unlock").length,
    );
  });
});

/**
 * Starts the helper around a child that writes its pid to `name` and runs until its stdin
 * closes.
 */
function contender(name: string, env: Record<string, string | undefined> = {}) {
  const marker = join(dir, name);
  const script = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, String(process.pid)); process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`;
  const base: Record<string, string | undefined> = { ...process.env };
  delete base.CI;
  delete base.KINETIC_HEAVY_LOCK_HELD;
  const child = spawn(process.execPath, [HELPER, process.execPath, "-e", script], {
    env: { ...base, KINETIC_HEAVY_LOCK_FILE: LOCK, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let err = "";
  child.stderr?.on("data", (d) => {
    err += d;
  });
  const exited = new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  return { child, marker, err: () => err, exited };
}

const LOCK = join(dir, "heavy.lock");
const end = (c: ChildProcess) => c.stdin?.end();
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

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
      // the holder lets the lock go once the command's group is gone (a moment after)
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      // the dead owner is never named as the one being waited for
      expect(b.err()).not.toContain(`pid ${a.child.pid},`);
      end(b.child);
      end(a.child);
      expect(await b.exited).toBe(0);
      expect(await a.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "repeats the waiting line, and gives up after the maximum wait without running",
    async () => {
      const a = contender("max-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("max-b", {
        KINETIC_HEAVY_LOCK_WAIT_S: "3",
        KINETIC_HEAVY_LOCK_REPORT_S: "1",
      });
      const code = await b.exited;
      expect(code).toBe(75);
      expect(b.err()).toMatch(
        /still waiting for another Kinetic test run \(pid \d+, .*\) to finish \(\d+ s so far\)/,
      );
      expect(b.err()).toMatch(/gave up after 3 s/);
      expect(b.err()).not.toMatch(/no-verify/);
      expect(existsSync(b.marker)).toBe(false);
      end(a.child);
      expect(await a.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "removes its holder record on release",
    async () => {
      const a = contender("rel-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      expect(JSON.parse(readFileSync(`${LOCK}.holder.json`, "utf8")).pid).toBe(a.child.pid);
      end(a.child);
      expect(await a.exited).toBe(0);
      expect(existsSync(`${LOCK}.holder.json`)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "removes its holder record when a process that took the lock exits without releasing",
    async () => {
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const lock = join(dir, "exit.lock");
      const script = `import(${JSON.stringify(HELPER)}).then(async (h) => { await h.acquireHeavyLock(); process.exit(0); });`;
      const child = spawn(process.execPath, ["-e", script], {
        env: { ...base, KINETIC_HEAVY_LOCK_FILE: lock },
        stdio: "ignore",
      });
      expect(await new Promise((r) => child.on("exit", r))).toBe(0);
      expect(existsSync(lock)).toBe(true);
      expect(existsSync(`${lock}.holder.json`)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "when the lock owner is SIGKILLed, its command dies too and the lock is free",
    async () => {
      const a = contender("kill-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const commandPid = Number(readFileSync(a.marker, "utf8"));
      expect(alive(commandPid)).toBe(true);
      a.child.kill("SIGKILL");
      await a.exited;
      await vi.waitFor(() => expect(alive(commandPid)).toBe(false), { timeout: 15_000 });
      const b = contender("kill-b");
      // the holder lets the lock go once the command's group is gone (a moment after)
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      // the dead owner is never named as the one being waited for
      expect(b.err()).not.toContain(`pid ${a.child.pid},`);
      end(b.child);
      expect(await b.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "refuses a lock path that is a symlink",
    async () => {
      const target = join(dir, "elsewhere");
      writeFileSync(target, "");
      const link = join(dir, "link.lock");
      symlinkSync(target, link);
      const c = contender("link-a", { KINETIC_HEAVY_LOCK_FILE: link });
      expect(await c.exited).not.toBe(0);
      expect(c.err()).toMatch(/symlink/);
      expect(existsSync(c.marker)).toBe(false);
    },
    30_000,
  );
});

describe("winSpawn (how the CLI starts its command on Windows)", () => {
  const { winSpawn } = heavy;
  const env = { PATH: "C:\\node;C:\\bin", PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  const on =
    (...files: string[]) =>
    (p: string) =>
      files.includes(p);

  it("starts a program directly, so its arguments reach it unchanged", () => {
    const exe = "C:\\Program Files\\nodejs\\node.exe";
    const plan = winSpawn([exe, "-e", 'console.log("a b")'], env, on(exe));
    expect(plan).toEqual({ file: exe, args: ["-e", 'console.log("a b")'], shell: false });
  });
  it("finds a bare name on PATH with PATHEXT", () => {
    const plan = winSpawn(["node", "x.js"], env, on("C:\\node\\node.EXE"));
    expect(plan).toEqual({ file: "C:\\node\\node.EXE", args: ["x.js"], shell: false });
  });
  it("runs a .cmd shim (npm) through cmd.exe, quoted", () => {
    // the extensionless npm next to it is a shell script, which Windows does not run
    const files = on("C:\\node\\npm", "C:\\node\\npm.CMD");
    const plan = winSpawn(["npm", "run", "check:fast:steps"], env, files);
    expect(plan).toEqual({ file: '"C:\\node\\npm.CMD" run check:fast:steps', shell: true });
  });
  it("refuses a .cmd argument that cmd.exe would reinterpret, instead of running it wrongly", () => {
    for (const bad of ["a b", "a&b", "%PATH%", 'say "hi"', "a|b", "a\nb"]) {
      expect(() => winSpawn(["npm", "run", bad], env, on("C:\\node\\npm.CMD"))).toThrow(
        /cannot pass/,
      );
    }
  });
  it("says what to do instead when it refuses", () => {
    expect(() => winSpawn(["npm", "run", "a b"], env, on("C:\\node\\npm.CMD"))).toThrow(
      /only ASCII letters, digits and -\._:\/\\=@\+.*Run the command directly/,
    );
  });
  it("reads a PATH entry written in quotes", () => {
    const quoted = { ...env, PATH: '"C:\\Quoted Dir";C:\\bin' };
    const plan = winSpawn(["tool", "x"], quoted, on("C:\\Quoted Dir\\tool.EXE"));
    expect(plan).toEqual({ file: "C:\\Quoted Dir\\tool.EXE", args: ["x"], shell: false });
  });
  it("treats a .bat or .cmd it cannot find as a shim: same rules, same clear refusal", () => {
    expect(winSpawn(["X.BAT", "run"], env, on())).toEqual({ file: '"X.BAT" run', shell: true });
    expect(() => winSpawn(["X.bat", "a&b"], env, on())).toThrow(/cannot pass/);
  });
  it("leaves a name it cannot find to spawn, which reports it", () => {
    expect(winSpawn(["nope", "a"], env, on())).toEqual({ file: "nope", args: ["a"], shell: false });
  });
});

describe("heavy-lock CLI on Windows (no flock: unlocked by design)", () => {
  const base = (): Record<string, string | undefined> => {
    const e: Record<string, string | undefined> = { ...process.env };
    delete e.CI;
    delete e.KINETIC_HEAVY_LOCK_HELD;
    return e;
  };
  const runCli = (args: string[]) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const c = spawn(process.execPath, [HELPER, ...args], { env: base() });
      let out = "";
      let err = "";
      c.stdout.on("data", (d) => {
        out += d;
      });
      c.stderr.on("data", (d) => {
        err += d;
      });
      c.on("exit", (code) => ok({ code, out, err }));
    });

  it.runIf(process.platform === "win32")(
    "runs the command with its arguments intact, says it is unlocked once, passes the exit code",
    async () => {
      // node's own path has a space on the runners (C:\Program Files\nodejs\node.exe)
      const script =
        'console.log(JSON.stringify(["a b", process.env.KINETIC_HEAVY_LOCK_HELD])); process.exit(7)';
      const r = await runCli([process.execPath, HELPER, process.execPath, "-e", script]);
      expect(r.code).toBe(7);
      expect(JSON.parse(r.out.trim())).toEqual(["a b", "unlocked"]);
      expect(r.err.match(/Windows has no flock/g)).toHaveLength(1);
    },
    30_000,
  );

  it.runIf(process.platform === "win32")(
    "runs an npm script through npm.cmd",
    async () => {
      const r = await runCli(["npm", "--version"]);
      expect(r.code).toBe(0);
      expect(r.out.trim()).toMatch(/^\d+\.\d+\.\d+/);
    },
    30_000,
  );
});
