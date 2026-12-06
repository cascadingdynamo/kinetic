/**
 * The write lock between Kinetic processes (`main/write-lock.ts`, Task 22 review): each write of
 * project.json holds `.kinetic/write.lock` from its read through its rename, so the app and
 * `kinetic apply` (or two windows) can't rename over each other's change. The lock's rules run
 * through its seam (pids, clocks); the last tests hold it from a real second process.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createOperationContext, exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { WriteLocked, withWriteLock } from "../../src/main/write-lock.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir: string;
const lock = () => join(dir, ".kinetic", "write.lock");
const putLock = (body: unknown) => {
  mkdirSync(join(dir, ".kinetic"), { recursive: true });
  writeFileSync(lock(), typeof body === "string" ? body : JSON.stringify(body));
};
const OTHER = { pid: 4242, started: 1_000, token: "theirs" };
/** No real waiting: each poll moves a fake clock on. */
function clock() {
  let t = 1_000_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

beforeEach(() => {
  dir = realTempDir("kinetic-write-lock-");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("withWriteLock", () => {
  it("holds the lock while the write runs (pid, start, token) and removes it after", async () => {
    const seen = await withWriteLock(dir, async () => JSON.parse(readFileSync(lock(), "utf8")), {
      pid: 7,
      started: 123,
    });
    expect(seen).toMatchObject({ pid: 7, started: 123, token: expect.any(String) });
    expect(existsSync(lock())).toBe(false);
    // and after a write that failed
    await expect(
      withWriteLock(dir, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(existsSync(lock())).toBe(false);
  });

  it("waits for another Kinetic's write, then runs", async () => {
    putLock(OTHER);
    const c = clock();
    let polls = 0;
    const ran = await withWriteLock(dir, async () => "ran", {
      alive: () => true,
      startOf: () => undefined,
      now: c.now,
      sleep: async (ms) => {
        await c.sleep(ms);
        // the other write ends after three looks
        if (++polls === 3) rmSync(lock());
      },
    });
    expect([ran, polls]).toEqual(["ran", 3]);
  });

  it("refuses, running nothing, when the other write holds it through the wait", async () => {
    putLock(OTHER);
    const c = clock();
    let ran = false;
    const r = withWriteLock(
      dir,
      async () => {
        ran = true;
      },
      { alive: () => true, startOf: () => undefined, waitMs: 500, ...c },
    );
    await expect(r).rejects.toThrow(WriteLocked);
    await expect(r).rejects.toThrow("another Kinetic (process 4242) is writing this project");
    expect(ran).toBe(false);
    // the other's lock is left alone
    expect(JSON.parse(readFileSync(lock(), "utf8"))).toEqual(OTHER);
  });

  it("removes a lock whose process is gone (a crash) and runs at once", async () => {
    putLock(OTHER);
    const c = clock();
    let polls = 0;
    await withWriteLock(dir, async () => {}, {
      alive: () => false,
      ...c,
      sleep: async () => {
        polls++;
      },
    });
    expect(polls).toBe(0);
    expect(existsSync(lock())).toBe(false);
  });

  it("a lock of this process's pid that it doesn't hold is left over (the pid came back)", async () => {
    putLock({ ...OTHER, pid: 99 });
    await withWriteLock(dir, async () => {}, { pid: 99, alive: () => true, waitMs: 0 });
    expect(existsSync(lock())).toBe(false);
  });

  it("a lock older than its process is left over (the pid was reused)", async () => {
    putLock(OTHER);
    await withWriteLock(dir, async () => {}, {
      alive: () => true,
      startOf: () => OTHER.started + 60_000,
      waitMs: 0,
    });
    // the same process (started when the lock says): still held
    putLock(OTHER);
    await expect(
      withWriteLock(dir, async () => {}, {
        alive: () => true,
        startOf: () => OTHER.started,
        waitMs: 0,
      }),
    ).rejects.toThrow(WriteLocked);
  });

  it("an empty lock is one being written: waited for, unless it is old", async () => {
    putLock("");
    await expect(
      withWriteLock(dir, async () => {}, { waitMs: 0, alive: () => true }),
    ).rejects.toThrow("another Kinetic is writing this project");
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(lock(), old, old);
    await withWriteLock(dir, async () => {}, { waitMs: 0 });
    expect(existsSync(lock())).toBe(false);
  });

  it("never removes a lock that isn't its own when it ends", async () => {
    await withWriteLock(dir, async () => {
      // another process judged ours stale and took the name meanwhile
      writeFileSync(lock(), JSON.stringify(OTHER));
    });
    expect(JSON.parse(readFileSync(lock(), "utf8"))).toEqual(OTHER);
  });

  it("with no .kinetic folder to make (a file in its place), the write runs without a lock", async () => {
    writeFileSync(join(dir, ".kinetic"), "not a folder");
    expect(await withWriteLock(dir, async () => "ran")).toBe("ran");
  });
});

describe("two processes writing one project", () => {
  const TEXT = `${JSON.stringify(exampleProject(), null, 2)}\n`;
  let child: ChildProcess | undefined;
  afterEach(() => {
    child?.kill();
    child = undefined;
  });

  /** A second process that takes the lock as a Kinetic write does and holds it for `ms`. */
  async function holdFromAnotherProcess(ms: number): Promise<void> {
    mkdirSync(join(dir, ".kinetic"), { recursive: true });
    const script = `
      const fs = require("node:fs");
      const body = JSON.stringify({ pid: process.pid, started: Date.now() - process.uptime() * 1000, token: "child" });
      fs.writeFileSync(${JSON.stringify(lock())}, body, { flag: "wx" });
      process.stdout.write("held\\n");
      setTimeout(() => { fs.unlinkSync(${JSON.stringify(lock())}); process.exit(0); }, ${ms});
    `;
    const c = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
    child = c;
    await new Promise<void>((ok, no) => {
      c.stdout?.once("data", () => ok());
      c.once("exit", (code) => no(new Error(`the holder ended first (${code})`)));
    });
  }

  const move = [{ type: "moveClip", payload: { clip: "box", from: 150 } }];
  const boxFrom = () =>
    JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).tracks[1].clips[1].from;

  it("a write waits while another process writes, then lands", async () => {
    writeFileSync(join(dir, "project.json"), TEXT);
    await holdFromAnotherProcess(300);
    /** Who held the lock each time the write read project.json. */
    const holders: string[] = [];
    const r = await applyProjectBatch(
      dir,
      move,
      {
        readFile: async (path) => {
          if (path.endsWith("project.json"))
            holders.push(JSON.parse(readFileSync(lock(), "utf8")).token);
          return readFileSync(path);
        },
      },
      undefined,
      undefined,
      createOperationContext(),
    );
    expect("problem" in r).toBe(false);
    // never read while the other process held it: only under its own lock
    expect(holders.length).toBeGreaterThan(0);
    expect(holders).not.toContain("child");
    expect(boxFrom()).toBe(150);
    expect(existsSync(lock())).toBe(false);
  });

  it("a write refuses as locked when the other process holds on, and writes nothing", async () => {
    writeFileSync(join(dir, "project.json"), TEXT);
    await holdFromAnotherProcess(10_000);
    const r = await applyProjectBatch(
      dir,
      move,
      {},
      undefined,
      undefined,
      createOperationContext(),
      undefined,
      { lock: { waitMs: 200 } },
    );
    expect(r).toMatchObject({
      problem: { key: "project.write.locked" },
      reason: expect.stringMatching(/^another Kinetic \(process \d+\) is writing this project$/),
    });
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("a holder that was killed leaves a lock the next write removes", async () => {
    writeFileSync(join(dir, "project.json"), TEXT);
    await holdFromAnotherProcess(10_000);
    const c = child as ChildProcess;
    await new Promise<void>((ok) => {
      c.once("exit", () => ok());
      c.kill("SIGKILL");
    });
    expect(existsSync(lock())).toBe(true);
    const r = await applyProjectBatch(
      dir,
      move,
      {},
      undefined,
      undefined,
      createOperationContext(),
    );
    expect("problem" in r).toBe(false);
    expect(boxFrom()).toBe(150);
  });
});
