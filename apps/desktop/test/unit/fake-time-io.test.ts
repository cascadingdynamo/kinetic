/** `fakeTimeIo`: fake time moves on only while no file step is in flight, and a hung step is named. */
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
