/** `fakeTimeIo`: fake time moves on only while no file step is in flight, and a hung step is named. */
import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeTimeIo, MAX_STEP_MS } from "./helpers/fake-time-io.js";

const realSetTimeout = setTimeout;
const realWait = (ms: number) => new Promise<void>((r) => realSetTimeout(r, ms));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("fakeTimeIo", () => {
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

  it("holds a second gate on the same step only after the first is released", async () => {
    const t = fakeTimeIo();
    const gate = t.hold("rename");
    expect(() => t.hold("rename")).toThrow("already held");
    gate.release();
    t.hold("rename").release();
  });
});
