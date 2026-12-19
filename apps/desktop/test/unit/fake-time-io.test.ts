/** `fakeTimeIo`: fake time moves on only while no file step is in flight, and a hung step is named. */
import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNIT_HOOK_TIMEOUT_MS, UNIT_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { fakeTimeIo, MAX_STEP_MS, STEP_WAIT_MS } from "./helpers/fake-time-io.js";

const realSetTimeout = setTimeout;
const realWait = (ms: number) => new Promise<void>((r) => realSetTimeout(r, ms));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("fakeTimeIo", () => {
  it("names a hung step well before a test body's or a hook's bound runs out", () => {
    // a step hung in a test body must fail by name, not tie the runner's unnamed timeout
    expect(STEP_WAIT_MS * 2).toBeLessThanOrEqual(UNIT_TIMEOUT_MS);
    expect(STEP_WAIT_MS * 2).toBeLessThanOrEqual(UNIT_HOOK_TIMEOUT_MS);
  });

  it("holds fake time still while a step is running, then lets it move", async () => {
    const t = fakeTimeIo({ writeFile: () => realWait(200) });
    let at100 = false;
    let at200 = false;
    setTimeout(() => {
      at100 = true;
    }, 100);
    setTimeout(() => {
      at200 = true;
    }, 200);
    const write = t.io.writeFile("/x", "data");
    expect(t.busy()).toBe(1);
    const moving = t.advance(1000);
    await realWait(60);
    // nothing moves while the write runs
    expect(at100).toBe(false);
    expect(at200).toBe(false);
    expect(t.busy()).toBe(1);
    await write;
    await moving;
    expect(at200).toBe(true);
    expect(t.busy()).toBe(0);
  });

  // a FIFO's open waits for the other end: a file request that stays in flight until we say
  it.skipIf(process.platform === "win32")(
    "holds fake time still while a file request outside the io is in flight (a folder flush, a stat)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-fti-"));
      try {
        const fifo = join(dir, "pipe");
        execFileSync("mkfifo", [fifo]);
        const t = fakeTimeIo();
        let at200 = false;
        setTimeout(() => {
          at200 = true;
        }, 200);
        const reading = fsp.open(fifo, "r");
        const moving = t.advance(1000);
        await realWait(60);
        expect(at200).toBe(false);
        const writer = openSync(fifo, "w");
        await (await reading).close();
        closeSync(writer);
        await moving;
        expect(at200).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("moves from timer to timer, at most MAX_STEP_MS a step: a minute is about 60 steps, not 600", async () => {
    const t = fakeTimeIo();
    const fired: number[] = [];
    for (const s of [10, 50, 70]) setTimeout(() => fired.push(s), s * 1000);
    const next = vi.spyOn(vi, "advanceTimersToNextTimerAsync");
    const by = vi.spyOn(vi, "advanceTimersByTimeAsync");
    try {
      await t.advance(60_000);
      expect(fired).toEqual([10, 50]);
      expect(next.mock.calls.length + by.mock.calls.length).toBeLessThanOrEqual(
        60_000 / MAX_STEP_MS + 3,
      );
      expect(await t.advanceUntil(() => fired.length === 3, 60_000)).toBe(true);
    } finally {
      next.mockRestore();
      by.mockRestore();
    }
  });

  // Node 26 runs a readFile without an encoding as one callback request that
  // getActiveResourcesInfo does not list: the helper must still see it
  it.skipIf(process.platform === "win32")("a buffer fsp.readFile holds the clock", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-fti-"));
    try {
      const fifo = join(dir, "pipe");
      execFileSync("mkfifo", [fifo]);
      const t = fakeTimeIo();
      let at200 = false;
      setTimeout(() => {
        at200 = true;
      }, 200);
      const reading = fsp.readFile(fifo);
      const moving = t.advance(1000);
      await realWait(60);
      expect(at200).toBe(false);
      const writer = openSync(fifo, "w");
      writeSync(writer, "x");
      closeSync(writer);
      expect((await reading).toString()).toBe("x");
      await moving;
      expect(at200).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("settle waits for a step that starts after the one it waited on", async () => {
    let second: Promise<void> | undefined;
    const t = fakeTimeIo({
      writeFile: async (path) => {
        await realWait(path === "/a" ? 30 : 100);
      },
    });
    void t.io.writeFile("/a", "data").then(async () => {
      for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
      second = t.io.writeFile("/b", "data");
    });
    await t.settle();
    expect(second).toBeDefined();
    expect(t.busy()).toBe(0);
  });

  it("advanceUntil fails at once, by name, when done() waits on work it cannot see", async () => {
    // a real-time wait would hide the work: it must be an io step, a file request or a timer
    const t = fakeTimeIo();
    let flag = false;
    // real work that would make done() true, long after: the helper must not wait for it
    realSetTimeout(() => {
      flag = true;
    }, 60_000).unref();
    await expect(t.advanceUntil(() => flag, 500)).rejects.toThrow(
      "no timer due and no file step in flight: work outside the io?",
    );
    expect(flag).toBe(false);
  });

  it("advanceUntil fails by name when nothing can make done() true", async () => {
    const t = fakeTimeIo();
    await expect(t.advanceUntil(() => false, 500)).rejects.toThrow(
      "no timer due and no file step in flight: work outside the io?",
    );
  });

  it("advanceUntil gives false when the flag never sets, true when it does", async () => {
    const t = fakeTimeIo();
    const later = setTimeout(() => {}, 1000);
    expect(await t.advanceUntil(() => false, 500)).toBe(false);
    clearTimeout(later);
    let flag = false;
    setTimeout(() => {
      flag = true;
    }, 250);
    expect(await t.advanceUntil(() => flag, 500)).toBe(true);
  });

  it("run fails by name at its bound and leaves the next timer for a later run", async () => {
    const t = fakeTimeIo();
    const later = new Promise<string>((resolve) => setTimeout(() => resolve("done"), 501));
    await expect(t.run(later, 500)).rejects.toThrow(
      "run: the work had not ended after 500 ms of fake time",
    );
    expect(vi.getTimerCount()).toBe(1);
    expect(await t.run(later, 1)).toBe("done");
  });

  it("run passes on a rejection at the bound", async () => {
    const t = fakeTimeIo();
    const failed = new Promise((_, reject) => setTimeout(() => reject(new Error("busy")), 500));
    await expect(t.run(failed, 500)).rejects.toThrow("busy");
  });

  it("counts a failing step as finished and passes the failure on", async () => {
    const t = fakeTimeIo({ rm: async () => Promise.reject(new Error("no")) });
    await expect(t.io.rm("/x")).rejects.toThrow("no");
    expect(t.busy()).toBe(0);
  });

  it("fails naming the step that hangs past the wait", async () => {
    const t = fakeTimeIo({ writeFile: () => new Promise(() => {}) }, { stepWaitMs: 50 });
    void t.io.writeFile("/x", "data");
    await expect(t.settle()).rejects.toThrow(/writeFile/);
  });

  // The bounds read a clock the test owns: each step "takes" 30 ms of it, and nothing else
  // moves it, so what is checked is counted, not timed.
  const testClock = () => {
    let ms = 0;
    return { now: () => ms, pass: (d: number) => (ms += d) };
  };
  it("the wait is a no-progress bound: a chain of steps longer than it in all still settles", async () => {
    const clock = testClock();
    let ran = 0;
    // each write passes 30 ms of the clock; one starts the next; 6 of them take 180 ms in all,
    // past the 50 ms bound, but one always ends within it
    const t = fakeTimeIo(
      {
        writeFile: async () => {
          ran++;
          clock.pass(30);
        },
      },
      { stepWaitMs: 50, settleCapMs: 1000, now: clock.now },
    );
    let left = 6;
    const next = (): Promise<void> =>
      t.io.writeFile("/x", "d").then(() => (--left > 0 ? next() : undefined));
    void next();
    await t.settle();
    expect(ran).toBe(6);
  });

  it("a hang after steady progress fails by name at the settle's cap", async () => {
    const clock = testClock();
    let ran = 0;
    // 10 steps of 30 ms each (300 ms in all) then one that never ends; the clock moves 1 ms a
    // look meanwhile, so the cap (400 ms) ends it before the 200 ms step bound could
    const t = fakeTimeIo(
      {
        writeFile: async () => {
          ran++;
          clock.pass(30);
        },
        rename: () => new Promise(() => {}),
      },
      { stepWaitMs: 200, settleCapMs: 400, now: () => clock.pass(1) },
    );
    let left = 10;
    const next = (): Promise<void> =>
      left-- > 0 ? t.io.writeFile("/x", "d").then(next) : t.io.rename("/x", "/y");
    void next();
    await expect(t.settle()).rejects.toThrow(
      "file step rename still running after 400 ms of settling in all",
    );
    expect(ran).toBe(10);
  });

  it("hold stops a step at its gate: it stays in flight while timers fire, then finishes on release", async () => {
    const t = fakeTimeIo({ rename: async () => {} });
    const gate = t.hold("rename");
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 500);
    let renamed = false;
    const renaming = t.io.rename("/a", "/b").then(() => {
      renamed = true;
    });
    await gate.reached;
    expect(gate.waiting()).toBe(1);
    expect(t.busy()).toBe(1);
    await t.advanceWhileHeld(1000);
    expect(fired).toBe(true);
    expect(renamed).toBe(false);
    expect(t.busy()).toBe(1);
    gate.release();
    await renaming;
    expect(renamed).toBe(true);
    expect(t.busy()).toBe(0);
    // released: later steps of that name go straight through
    await t.io.rename("/c", "/d");
  });

  it("advance refuses, by name, while a step is held", async () => {
    const t = fakeTimeIo({ rename: async () => {} });
    const gate = t.hold("rename");
    void t.io.rename("/a", "/b");
    await gate.reached;
    await expect(t.advance(100)).rejects.toThrow("step rename is held");
    await expect(t.advanceUntil(() => false, 100)).rejects.toThrow("step rename is held");
    gate.release();
    await t.settle();
  });

  // #188: a teardown that switched to real time while app work waited on a fake timer (a delete
  // tried again) dropped that timer, so the work never ended and every later test's wait for it
  // hung. drain ends that work on fake time first.
  it("drain moves fake time until the app's work has ended, also work waiting on a fake timer", async () => {
    const t = fakeTimeIo({ rm: async () => {} });
    let retried = false;
    const work = (async () => {
      await new Promise((r) => setTimeout(r, 700)); // a delete tried again later
      await t.io.rm("/x");
      retried = true;
    })();
    await t.drain(() => work);
    expect(retried).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drain lets held steps go, so work stopped at a gate ends too", async () => {
    const t = fakeTimeIo({ rename: async () => {} });
    const gate = t.hold("rename");
    const renaming = t.io.rename("/a", "/b");
    await gate.reached;
    await t.drain(() => renaming);
    expect(t.busy()).toBe(0);
    // a later hold on that step works as before
    t.hold("rename").release();
  });

  it("drain waits for work that a step it waited on starts, and leaves later timers alone", async () => {
    const t = fakeTimeIo({ readFile: async () => Buffer.from("") });
    const tries = new Set<Promise<void>>();
    const quiet = async () => {
      while (tries.size > 0) await Promise.all([...tries]);
    };
    let read = 0;
    // a watch: a try every 1 s, each one a read; tries in flight are what drain waits for
    const schedule = () =>
      setTimeout(() => {
        const run = (async () => {
          await t.io.readFile("/f");
          read++;
          await new Promise((r) => setTimeout(r, 300)); // and a retry inside the try
          schedule();
        })();
        tries.add(run);
        void run.finally(() => tries.delete(run));
      }, 1000);
    schedule();
    await t.advance(1100); // a try is under way, waiting on its 300 ms retry
    expect(tries.size).toBe(1);
    await t.drain(quiet);
    expect(tries.size).toBe(0);
    expect(read).toBe(1);
    expect(vi.getTimerCount()).toBe(1); // the next try, not started: switching to real time drops it
  });

  it("drain fails by name when the work never ends", async () => {
    const t = fakeTimeIo();
    const never = new Promise<void>(() => {});
    setTimeout(() => {}, 120_000);
    await expect(t.drain(() => never, 5000)).rejects.toThrow(
      "drain: the app's work had not ended after 5000 ms of fake time",
    );
  });

  it("drain fails with the app's own error when its wait rejects", async () => {
    const t = fakeTimeIo();
    await expect(t.drain(() => Promise.reject(new Error("flush failed")))).rejects.toThrow(
      "drain: the app's work ended with an error: flush failed",
    );
  });

  it("holds a second gate on the same step only after the first is released", async () => {
    const t = fakeTimeIo();
    const gate = t.hold("rename");
    expect(() => t.hold("rename")).toThrow("already held");
    gate.release();
    t.hold("rename").release();
  });
});
