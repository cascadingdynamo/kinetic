/**
 * The integration runner's memory check before each test file (scripts/lock-gate.mjs): memory
 * is read again whenever a file asks to start, not only when the run starts, so a run whose
 * memory went to other work mid-run (another session's tsc, a vitest run outside the lock)
 * opens fewer apps at once instead of losing one to the out-of-memory killer. Fake memory
 * readings and a scripted clock; nothing here waits on time.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import { appsThatFit, MEMORY_MB, memoryNeed } from "../heavy-lock.mjs";
// @ts-expect-error plain .mjs script
import { createGate, gateMemory, serveGate } from "../lock-gate.mjs";

const TOTAL = 10_000; // 1000 MB kept free for the out-of-memory killer
const RESERVE = 1000;
/** Available memory with room for `apps` more test apps (and a little to spare). */
const roomFor = (apps: number) => RESERVE + apps * MEMORY_MB.app + 10;

const conn = () => {
  const said: string[] = [];
  return { said, reply: (line: string) => said.push(line) };
};

/** A gate whose memory reading and clock the test sets; `tick()` runs the scheduled re-check. */
function memoryGate(start: number) {
  let available = start;
  let t = 0;
  const lines: string[] = [];
  let scheduled: (() => void) | null = null;
  const memory = gateMemory({
    memory: () => ({ available, total: TOTAL }),
    measured: () => true,
    env: {},
    platform: "linux",
    now: () => t,
    log: (l: string) => lines.push(l),
    biggest: () => [{ pid: 42, name: "tsc", mb: 1200 }],
    schedule: (fn: () => void) => {
      scheduled = fn;
    },
  });
  const gate = createGate({ check: async () => ({ action: "go" }), giveWay: vi.fn(), memory });
  return {
    gate,
    lines,
    set: (mb: number) => {
      available = mb;
    },
    at: (ms: number) => {
      t = ms;
    },
    tick: async () => {
      const fn = scheduled;
      scheduled = null;
      fn?.();
      // the pump it starts is async: let it run
      await new Promise((r) => setImmediate(r));
    },
    hasTick: () => scheduled !== null,
  };
}

describe("appsThatFit: test apps that fit now, mid-run (#217)", () => {
  it("whole apps above the out-of-memory killer's room; the run's own processes are in the reading", () => {
    const fits = (availableMb: number, env = {}, platform = "linux") =>
      appsThatFit({ availableMb, totalMb: TOTAL, env, platform });
    expect(fits(roomFor(3))).toBe(3);
    expect(fits(RESERVE + MEMORY_MB.app - 1)).toBe(0);
    expect(fits(100)).toBe(0); // never negative
    // off: KINETIC_MIN_MEM_MB set outright, and Windows (no out-of-memory killer)
    expect(fits(100, { KINETIC_MIN_MEM_MB: "0" })).toBeNull();
    expect(fits(100, { KINETIC_MIN_MEM_MB: "900" })).toBeNull();
    expect(fits(100, {}, "win32")).toBeNull();
  });
});

describe("gateMemory: the gate's memory check", () => {
  it("is off where the run's start check is off (KINETIC_MIN_MEM_MB set, Windows), and without /proc/meminfo", () => {
    const off = (env: Record<string, string>, platform: string, measured = true) =>
      gateMemory({
        memory: () => ({ available: 0, total: TOTAL }),
        measured: () => measured,
        env,
        platform,
      });
    expect(off({ KINETIC_MIN_MEM_MB: "0" }, "linux")).toBeNull();
    expect(off({}, "win32")).toBeNull();
    expect(off({}, "linux")).not.toBeNull();
    // M4: no /proc/meminfo (macOS, a Linux without it): os.freemem() leaves out the cache and
    // reads far too low, so every file would be held; the gate does not judge by it
    expect(off({}, "darwin", false)).toBeNull();
    expect(off({}, "linux", false)).toBeNull();
  });
});

describe("createGate with memory: each file starts only when its test app fits", () => {
  it("lets as many files start at once as apps fit, holding the rest", async () => {
    const g = memoryGate(roomFor(2));
    const [a, b, c] = [conn(), conn(), conn()];
    await g.gate.start(a);
    await g.gate.start(b);
    await g.gate.start(c);
    expect([a.said, b.said, c.said]).toEqual([["go"], ["go"], []]);
    // one line for the hold, with what is running; not repeated while it lasts
    expect(g.lines).toEqual([
      expect.stringMatching(
        /^memory: \d+ MB available, so test files wait to start until one more test app fits \(\d+ MB\); 2 running$/,
      ),
    ]);
  });

  it("counts a file that has just started as using its app before the reading shows it", async () => {
    const g = memoryGate(roomFor(1));
    const [a, b] = [conn(), conn()];
    await g.gate.start(a);
    // a's app is still starting: the reading has not dropped yet, but b must not take its room
    await g.gate.start(b);
    expect(b.said).toEqual([]);
    // once a has run past its start-up, the reading speaks for it
    g.at(60_000);
    await g.tick();
    expect(b.said).toEqual(["go"]);
  });

  it("memory that drops mid-run holds new files; memory coming back lets them start", async () => {
    const g = memoryGate(roomFor(4));
    const a = conn();
    await g.gate.start(a);
    g.at(60_000);
    g.set(roomFor(0)); // another session's work took it
    const b = conn();
    await g.gate.start(b);
    expect(b.said).toEqual([]);
    expect(g.hasTick()).toBe(true); // it looks again by itself, not only when a file ends
    g.set(roomFor(1));
    await g.tick();
    expect(b.said).toEqual(["go"]);
  });

  it("a file ending lets a held one start once the memory it used is back", async () => {
    const g = memoryGate(roomFor(1));
    const [a, b] = [conn(), conn()];
    await g.gate.start(a);
    await g.gate.start(b);
    expect(b.said).toEqual([]);
    g.at(60_000);
    g.set(roomFor(0)); // a's app is up and uses its room
    await g.gate.end(a); // a's app is quitting: the reading has not caught up yet
    expect(b.said).toEqual([]);
    g.set(roomFor(1));
    await g.tick();
    expect(b.said).toEqual(["go"]);
  });

  it("with nothing running it waits for memory, saying so every 30 s, then runs one file at a time", async () => {
    const g = memoryGate(roomFor(0));
    const [a, b] = [conn(), conn()];
    await g.gate.start(a);
    await g.gate.start(b);
    expect(a.said).toEqual([]);
    expect(g.lines).toEqual([
      expect.stringMatching(
        /^waiting for memory: \d+ MB available, the next test file needs \d+ MB \(\d+ for the job, 1000 kept free for the out-of-memory killer\); using the most: tsc \(pid 42\) 1200 MB$/,
      ),
    ]);
    g.at(10_000);
    await g.tick();
    expect(g.lines).toHaveLength(1); // not before 30 s
    g.at(30_000);
    await g.tick();
    expect(g.lines[1]).toMatch(/^still waiting for memory, 30 s so far: /);
    // bounded: after the wait it runs anyway, one file at a time, and says so once
    g.at(5 * 60_000);
    await g.tick();
    expect(a.said).toEqual(["go"]);
    expect(b.said).toEqual([]);
    expect(g.lines.at(-1)).toMatch(
      /^memory: still short after 5 min 0 s \(\d+ MB available, the next test file needs \d+ MB\); test files run one at a time$/,
    );
    const said = g.lines.length;
    await g.gate.end(a);
    expect(b.said).toEqual(["go"]); // no second wait: memory is still short, one at a time
    expect(g.lines).toHaveLength(said);
  });

  it("a hand-over of the lock starts the memory wait afresh: the time it took is not the wait (M2)", async () => {
    let t = 0;
    let scheduled: (() => void) | null = null;
    const lines: string[] = [];
    const memory = gateMemory({
      memory: () => ({ available: roomFor(0), total: TOTAL }),
      measured: () => true,
      env: {},
      platform: "linux",
      now: () => t,
      log: (l: string) => lines.push(l),
      biggest: () => [],
      schedule: (fn: () => void) => {
        scheduled = fn;
      },
    });
    let action = "go";
    const gate = createGate({
      check: async () => ({ action }),
      // another job runs for 10 minutes while this run has given way
      giveWay: async () => {
        t += 10 * 60_000;
        action = "go";
      },
      memory,
    });
    const a = conn();
    await gate.start(a);
    expect(a.said).toEqual([]); // waiting for memory since 0
    t = 4 * 60_000;
    action = "giveWay";
    const fn = scheduled as (() => void) | null;
    scheduled = null;
    fn?.();
    await new Promise((r) => setImmediate(r));
    // back at 14 min: a fresh wait, not "still short after 14 min, one at a time"
    expect(a.said).toEqual([]);
    expect(lines.some((l) => /one at a time/.test(l))).toBe(false);
  });

  it("an overdue stop still answers held files at once", async () => {
    let action = "go";
    const memory = gateMemory({
      memory: () => ({ available: roomFor(0), total: TOTAL }),
      measured: () => true,
      env: {},
      platform: "linux",
      now: () => 0,
      log: () => {},
      biggest: () => [],
      schedule: () => {},
    });
    const gate = createGate({
      check: async () => ({ action, message: "10 min past its estimate" }),
      giveWay: vi.fn(),
      memory,
    });
    const a = conn();
    await gate.start(a);
    expect(a.said).toEqual([]);
    action = "stop";
    const b = conn();
    await gate.start(b);
    expect(a.said).toEqual(["stop 10 min past its estimate"]);
    expect(b.said).toEqual(["stop 10 min past its estimate"]);
  });

  it("without a memory check (off) every file starts as before", async () => {
    const gate = createGate({ check: async () => ({ action: "go" }), giveWay: vi.fn() });
    const files = [conn(), conn(), conn()];
    for (const f of files) await gate.start(f);
    expect(files.map((f) => f.said)).toEqual([["go"], ["go"], ["go"]]);
    // the need it names is the one place's: one app above the killer's room
    expect(
      memoryNeed({ jobMb: MEMORY_MB.app, totalMb: TOTAL, env: {}, platform: "linux" }).needMb,
    ).toBe(RESERVE + MEMORY_MB.app);
  });
});

describe("serveGate: where the gate is served", () => {
  const served = async (mode: string, platform = process.platform) => {
    const dir = mkdtempSync(join(tmpdir(), "g-"));
    try {
      return await serveGate(
        { mode, decide: async () => ({ action: "go" }) },
        { dir, memory: null, log: () => {}, platform },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  it.skipIf(process.platform === "win32")(
    "under the lock, and under an outer owner's (a stress run's runs) for the memory check",
    async () => {
      expect(await served("flock")).toEqual(expect.stringMatching(/kinetic-gate-\d+\.sock$/));
      expect(await served("held")).toEqual(expect.stringMatching(/kinetic-gate-\d+\.sock$/));
    },
  );
  it.skipIf(process.platform === "win32")(
    "in a short folder when the given one would make too long a socket path (macOS: 104 bytes)",
    async () => {
      const deep = mkdtempSync(join(tmpdir(), "g-"));
      const dir = join(deep, "x".repeat(110));
      mkdirSync(dir);
      try {
        const path = await serveGate(
          { mode: "flock", decide: async () => ({ action: "go" }) },
          { dir, memory: null, log: () => {}, platform: process.platform },
        );
        expect(Buffer.byteLength(path)).toBeLessThan(104);
        expect(path).toMatch(/kinetic-gate-\d+\.sock$/);
      } finally {
        rmSync(deep, { recursive: true, force: true });
      }
    },
  );
  it("not in CI (no lock, no out-of-memory killer to dodge) and not on Windows", async () => {
    expect(await served("skip")).toBeNull();
    expect(await served("flock", "win32")).toBeNull();
  });
});
