/**
 * The local stress runner (scripts/test-integration-stress.mjs): it loads every core with busy
 * loops while the integration tests run, and it must always stop them, and the test processes
 * it started, however the run ends.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { jobMemoryMb } from "../heavy-lock.mjs";
// @ts-expect-error plain .mjs script
import * as stress from "../test-integration-stress.mjs";

const { parseArgs, memoryVerdict, finalCode, runEnv, runKey, stressEstimateMs, stressNeedMb } =
  stress;

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "..", "test-integration-stress.mjs");

describe("parseArgs", () => {
  it("defaults to one busy loop per core, 3 runs and the whole suite", () => {
    expect(parseArgs([], { cpus: 8 })).toEqual({
      files: [],
      load: 8,
      runs: 3,
      minMemGb: null,
      gpuDelay: 0,
      selfTest: false,
      hold: {},
    });
  });

  it("reads files, --load, --runs, --min-mem-gb and --self-test in any order", () => {
    expect(
      parseArgs(["a.test.ts", "--runs", "5", "b.test.ts", "--load=2", "--min-mem-gb", "0"], {
        cpus: 8,
      }),
    ).toEqual({
      files: ["a.test.ts", "b.test.ts"],
      load: 2,
      runs: 5,
      minMemGb: 0,
      gpuDelay: 0,
      selfTest: false,
      hold: {},
    });
    expect(parseArgs(["--self-test"], { cpus: 4 }).selfTest).toBe(true);
    expect(parseArgs(["--load", "0"], { cpus: 4 }).load).toBe(0);
    expect(parseArgs(["--gpu-delay", "12"], { cpus: 4, platform: "linux" }).gpuDelay).toBe(12);
    expect(parseArgs(["--gpu-delay=1.5"], { cpus: 4, platform: "linux" }).gpuDelay).toBe(1.5);
  });

  it("takes the heavy lock's hold flags among its own (#176)", () => {
    expect(
      parseArgs(["a.test.ts", "--long", "ten runs for #88", "--runs", "10", "--needed-by=PR #9"], {
        cpus: 2,
      }),
    ).toMatchObject({
      files: ["a.test.ts"],
      runs: 10,
      hold: { longReason: "ten runs for #88", neededBy: "PR #9" },
    });
    expect(() => parseArgs(["--long"], { cpus: 2 })).toThrow(/--long needs a reason/);
  });

  it("estimates the hold as the runs times one run's last time, else the kind's typical time", () => {
    const none = () => null;
    const MIN = 60_000;
    expect(stressEstimateMs(parseArgs([], { cpus: 2 }), none)).toBe(3 * 15 * MIN);
    expect(stressEstimateMs(parseArgs(["a.test.ts", "--runs", "2"], { cpus: 2 }), none)).toBe(
      2 * 10 * MIN,
    );
    const seen = (k: string) => (k === runKey(["a.test.ts"]) ? 4 * MIN : null);
    // a recorded time gets a margin: max(1.5 x, x + 10 min)
    expect(stressEstimateMs(parseArgs(["a.test.ts", "--runs", "5"], { cpus: 2 }), seen)).toBe(
      30 * MIN,
    );
    const plain = (k: string) => (k === "integration a.test.ts" ? 3 * MIN : null);
    expect(stressEstimateMs(parseArgs(["a.test.ts"], { cpus: 2 }), plain)).toBe(19 * MIN);
    expect(stressEstimateMs(parseArgs(["--estimate", "50"], { cpus: 2 }), none)).toBe(50 * MIN);
  });

  it("passes the GPU delay to each run only when asked for, and turns the out-of-memory rerun off", () => {
    const env = { PATH: "/bin" };
    // a stress run counts every failure: no out-of-memory rerun inside it (#217 review, I3)
    expect(runEnv(env, { gpuDelay: 0 })).toEqual({ PATH: "/bin", KINETIC_OOM_RERUN: "0" });
    expect(runEnv(env, { gpuDelay: 12 })).toEqual({
      PATH: "/bin",
      KINETIC_OOM_RERUN: "0",
      KINETIC_TEST_GPU_DELAY_S: "12",
    });
    expect(() => parseArgs(["--gpu-delay", "-1"], { cpus: 4, platform: "linux" })).toThrow(
      /--gpu-delay/,
    );
  });

  it("refuses --gpu-delay off Linux, where it would do nothing", () => {
    for (const platform of ["win32", "darwin"])
      expect(() => parseArgs(["--gpu-delay", "12"], { cpus: 4, platform })).toThrow(
        /--gpu-delay works only on Linux/,
      );
    // 0 asks for nothing, so it is fine anywhere
    expect(parseArgs(["--gpu-delay", "0"], { cpus: 4, platform: "win32" }).gpuDelay).toBe(0);
  });

  it("rejects bad numbers and unknown options with a message", () => {
    expect(() => parseArgs(["--runs", "0"], { cpus: 4 })).toThrow(/--runs/);
    expect(() => parseArgs(["--runs"], { cpus: 4 })).toThrow(/--runs/);
    expect(() => parseArgs(["--load", "-1"], { cpus: 4 })).toThrow(/--load/);
    expect(() => parseArgs(["--load", "two"], { cpus: 4 })).toThrow(/--load/);
    expect(() => parseArgs(["--min-mem-gb", "x"], { cpus: 4 })).toThrow(/--min-mem-gb/);
    expect(() => parseArgs(["--retries", "2"], { cpus: 4 })).toThrow(/--retries/);
  });
});

describe("memoryVerdict", () => {
  it("refuses below the need and names both numbers", () => {
    const v = memoryVerdict(1200, 4800);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/1200 MB available, a run needs 4800 MB/);
    expect(v.message).toMatch(/--min-mem-gb/);
  });
  it("allows at or above the need, and a need of 0 always", () => {
    expect(memoryVerdict(4800, 4800).ok).toBe(true);
    expect(memoryVerdict(0, 0).ok).toBe(true);
  });
});

describe("stressNeedMb (#217)", () => {
  const opts = (files: string[], minMemGb: number | null) => ({ files, minMemGb });
  it("is what an integration run waits for (one test app) plus the OOM killer's room, unless given", () => {
    const totalMb = 10_000;
    const env = {};
    const one = jobMemoryMb("files", { files: 1 });
    expect(stressNeedMb(opts(["a.test.ts"], null), { totalMb, env, platform: "linux" })).toBe(
      one + 1000,
    );
    // a whole suite as well: each run caps its test apps at what fits
    expect(stressNeedMb(opts([], null), { totalMb, env, platform: "linux" })).toBe(one + 1000);
    expect(stressNeedMb(opts([], null), { totalMb, env, platform: "win32" })).toBe(one);
    for (const platform of ["linux", "win32"]) {
      expect(stressNeedMb(opts([], 2.5), { totalMb, env, platform })).toBe(2560);
      expect(stressNeedMb(opts([], 0), { totalMb, env, platform })).toBe(0);
    }
  });
});

describe("finalCode", () => {
  it("is 0 when every run passed and 1 when any failed", () => {
    expect(finalCode({ runs: 3, done: 3, passed: 3, refused: false })).toBe(0);
    expect(finalCode({ runs: 3, done: 3, passed: 2, refused: false })).toBe(1);
  });
  it("is 2 for a memory refusal only when every run before it passed", () => {
    expect(finalCode({ runs: 3, done: 1, passed: 1, refused: true })).toBe(2);
    // a failed run outranks the refusal, so a script checking for 1 still sees it
    expect(finalCode({ runs: 3, done: 2, passed: 1, refused: true })).toBe(1);
  });
});

/** A fake test command, run in place of the integration tests (no shell involved). */
function fake(dir: string, body: string): string {
  const f = join(dir, "fake.mjs");
  writeFileSync(f, body);
  return f;
}

type Report = { phase: string; workers: number; threads: number | null };

/** Runs the stress runner with a fake command; resolves with its exit and self-test reports. */
function run(
  args: string[],
  command: string,
  onLine?: (line: string, child: ChildProcess) => void,
  env: Record<string, string> = {},
): Promise<{ code: number | null; signal: string | null; out: string; reports: Report[] }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUNNER, ...args], {
      // the fake runs need no machine-wide lock (heavy-lock.test.ts tests it)
      env: {
        ...process.env,
        KINETIC_HEAVY_LOCK_HELD: "test",
        KINETIC_STRESS_COMMAND: command,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let pending = "";
    const take = (d: Buffer) => {
      out += d;
      pending += d;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const l of lines) onLine?.(l, child);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", (code, signal) => {
      const reports = [...out.matchAll(/^stress-self-test (.*)$/gm)].map(
        (m) => JSON.parse(m[1] as string) as Report,
      );
      resolve({ code, signal, out, reports });
    });
  });
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Signals end a Windows process outright (no handler runs), so these tests are POSIX-only;
// on Windows the runner relies on Ctrl-C reaching the whole console and on taskkill /T.
const isWindows = process.platform === "win32";

describe("the stress runner", () => {
  let dir = "";
  /** Pids a test started; killed afterwards so a failing test leaves nothing running. */
  let started: number[] = [];
  afterEach(() => {
    for (const pid of started) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    started = [];
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  it("reports each run, stops its busy loops and exits 1 when a run fails", async () => {
    dir = mkdtempSync(join(tmpdir(), "kstress-"));
    const cmd = fake(dir, "process.exit(1);\n");
    const r = await run(["--self-test", "--load", "3", "--runs", "2", "--min-mem-gb", "0"], cmd);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/run 1\/2: fail \(exit 1/);
    expect(r.out).toMatch(/run 2\/2: fail \(exit 1/);
    expect(r.out).toMatch(/0\/2 runs passed/);
    const started = r.reports.find((x) => x.phase === "started");
    const stopped = r.reports.find((x) => x.phase === "stopped");
    const before = r.reports.find((x) => x.phase === "before");
    expect(started?.workers, r.out).toBe(3);
    expect(stopped?.workers, r.out).toBe(0);
    // the OS agrees: the process is back to the threads it had before the loops started
    if (before?.threads != null) {
      expect(started?.threads).toBeGreaterThanOrEqual(before.threads + 3);
      expect(stopped?.threads, r.out).toBe(before.threads);
    }
  });

  it("passes the files on and exits 0 when every run passes", async () => {
    dir = mkdtempSync(join(tmpdir(), "kstress-"));
    const seen = join(dir, "argv.txt");
    const cmd = fake(
      dir,
      `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`,
    );
    const r = await run(["a.test.ts", "--load", "1", "--runs", "2", "--min-mem-gb", "0"], cmd);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/2\/2 runs passed/);
    expect(readFileSync(seen, "utf8").trim().split("\n")).toEqual([
      '["a.test.ts"]',
      '["a.test.ts"]',
    ]);
  });

  it("refuses to start when less memory is free than the floor", async () => {
    dir = mkdtempSync(join(tmpdir(), "kstress-"));
    const ran = join(dir, "ran");
    const cmd = fake(
      dir,
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "");\n`,
    );
    const r = await run(["--load", "1", "--runs", "1", "--min-mem-gb", "100000"], cmd);
    expect(r.code, r.out).toBe(2);
    expect(r.out).toMatch(/not enough free memory/);
    expect(existsSync(ran)).toBe(false);
  });

  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    it.skipIf(isWindows)(
      `on ${sig} mid-run, stops the loops and leaves no process of the test command behind`,
      async () => {
        dir = mkdtempSync(join(tmpdir(), "kstress-"));
        // The fake test starts a grandchild that would run for a minute, prints both pids, and waits.
        const cmd = fake(
          dir,
          [
            'import { spawn } from "node:child_process";',
            'const g = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });',
            'console.log("fake-pids " + JSON.stringify([process.pid, g.pid]));',
            "setInterval(() => {}, 1000);",
          ].join("\n"),
        );
        let pids: number[] = [];
        const r = await run(
          ["--self-test", "--load", "2", "--runs", "3", "--min-mem-gb", "0"],
          cmd,
          (line, child) => {
            const m = /^fake-pids (.*)$/.exec(line);
            if (m) {
              pids = JSON.parse(m[1] as string);
              started.push(...pids);
              child.kill(sig);
            }
          },
        );
        expect(pids, r.out).toHaveLength(2);
        expect(r.code, r.out).toBe(sig === "SIGTERM" ? 143 : 130);
        expect(r.reports.find((x) => x.phase === "stopped")?.workers, r.out).toBe(0);
        expect(r.out).not.toMatch(/run 2\/3/); // no further run started
        for (const pid of pids) expect(alive(pid), `pid ${pid} still alive`).toBe(false);
      },
    );
  }

  // Like test-integration.mjs on the kwin path: the wrapper starts the tests in their own
  // process group and records that group in a state file. This wrapper is wedged: it passes
  // SIGTERM on but never exits, and the tests ignore SIGTERM. Only the runner's SIGKILL
  // escalation can end them, and it must reach the recorded group, not just the wrapper's.
  it.skipIf(isWindows || !existsSync("/proc/self/stat"))(
    "SIGKILL escalation also ends the detached test group the wrapper recorded",
    async () => {
      dir = mkdtempSync(join(tmpdir(), "kstress-"));
      const cmd = fake(
        dir,
        [
          'import { spawn } from "node:child_process";',
          'import { readFileSync, writeFileSync } from "node:fs";',
          'import { join } from "node:path";',
          "const start = (pid) => {",
          '  const s = readFileSync("/proc/" + pid + "/stat", "utf8");',
          '  return s.slice(s.lastIndexOf(")") + 2).split(" ")[19];',
          "};",
          // "vitest" in its command line, as the real group leader has
          'const g = spawn(process.execPath, ["-e", "process.on(\'SIGTERM\', () => {}); console.log(\'ready\'); setInterval(() => {}, 1000)", "vitest"], { stdio: ["ignore", "pipe", "ignore"], detached: true });',
          'const socket = "kinetic-test-" + process.pid + "-abcdef";',
          'writeFileSync(join(process.env.XDG_RUNTIME_DIR, socket + ".json"), JSON.stringify({',
          "  socket,",
          "  wrapper: { pid: process.pid, start: start(process.pid) },",
          "  group: { pid: g.pid, start: start(g.pid) },",
          "}));",
          'process.on("SIGTERM", () => { try { process.kill(-g.pid, "SIGTERM"); } catch {} });',
          "// the pids go out once the tests ignore SIGTERM, so only a SIGKILL can end them",
          'g.stdout.once("data", () => console.log("fake-pids " + JSON.stringify([process.pid, g.pid])));',
          "setInterval(() => {}, 1000);",
        ].join("\n"),
      );
      let pids: number[] = [];
      const r = await run(
        ["--load", "1", "--runs", "1", "--min-mem-gb", "0"],
        cmd,
        (line, child) => {
          const m = /^fake-pids (.*)$/.exec(line);
          if (m) {
            pids = JSON.parse(m[1] as string);
            started.push(...pids);
            child.kill("SIGTERM");
          }
        },
        { XDG_RUNTIME_DIR: dir, KINETIC_STRESS_GRACE_MS: "300" },
      );
      expect(pids, r.out).toHaveLength(2);
      expect(r.code, r.out).toBe(143);
      for (const pid of pids) expect(alive(pid), `pid ${pid} still alive`).toBe(false);
    },
  );
});
