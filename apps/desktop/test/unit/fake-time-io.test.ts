/** `fakeTimeIo`: fake time moves on only while no file step is in flight, and a hung step is named. */
import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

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
    // the first 100 ms step ran; the next waits for the write
    expect(at100).toBe(true);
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

  it("advanceUntil gives false when the flag never sets, true when it does", async () => {
    const t = fakeTimeIo();
    expect(await t.advanceUntil(() => false, 500)).toBe(false);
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
});
