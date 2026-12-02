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
import * as stress from "../test-integration-stress.mjs";

const { parseArgs, memoryVerdict } = stress;
const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "..", "test-integration-stress.mjs");
const GB = 2 ** 30;

describe("parseArgs", () => {
  it("defaults to one busy loop per core, 3 runs and the whole suite", () => {
    expect(parseArgs([], { cpus: 8 })).toEqual({
      files: [],
      load: 8,
      runs: 3,
      minMemGb: 2.5,
      selfTest: false,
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
      selfTest: false,
    });
    expect(parseArgs(["--self-test"], { cpus: 4 }).selfTest).toBe(true);
    expect(parseArgs(["--load", "0"], { cpus: 4 }).load).toBe(0);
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
  it("refuses below the floor and names both numbers", () => {
    const v = memoryVerdict(1.2 * GB, 2.5);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/1\.2 GB.*2\.5 GB/);
    expect(v.message).toMatch(/--min-mem-gb/);
  });
  it("allows at or above the floor, and a floor of 0 always", () => {
    expect(memoryVerdict(2.5 * GB, 2.5).ok).toBe(true);
    expect(memoryVerdict(0, 0).ok).toBe(true);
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
): Promise<{ code: number | null; signal: string | null; out: string; reports: Report[] }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUNNER, ...args], {
      env: { ...process.env, KINETIC_STRESS_COMMAND: command },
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

describe("the stress runner", () => {
  let dir = "";
  afterEach(() => {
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
    it(`on ${sig} mid-run, stops the loops and leaves no process of the test command behind`, async () => {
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
            child.kill(sig);
          }
        },
      );
      expect(pids, r.out).toHaveLength(2);
      expect(r.code, r.out).toBe(sig === "SIGTERM" ? 143 : 130);
      expect(r.reports.find((x) => x.phase === "stopped")?.workers, r.out).toBe(0);
      expect(r.out).not.toMatch(/run 2\/3/); // no further run started
      for (const pid of pids) expect(alive(pid), `pid ${pid} still alive`).toBe(false);
    });
  }
});
