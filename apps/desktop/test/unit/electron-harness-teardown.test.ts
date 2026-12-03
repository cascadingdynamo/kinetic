/**
 * The harness's one way to end an app (`tearDown`): stop it, wait for every process of it, then
 * remove its folders. Windows keeps a process's files locked until it has ended, so the order is
 * the point; and a cleanup that fails is a note, never the error a test sees instead of its own.
 */
import { describe, expect, it } from "vitest";
import { tearDown, withNotes } from "../integration/electron-harness.js";

function steps(o: { stopPids?: number[]; stopFails?: boolean; goneFails?: boolean } = {}) {
  const order: string[] = [];
  return {
    order,
    s: {
      dirs: ["/profile", "/diag"],
      pids: () => [1, 2],
      stop: async () => {
        order.push("stop");
        if (o.stopFails) throw new Error("no answer");
        return o.stopPids;
      },
      gone: async (pids: number[]) => {
        order.push(`gone ${pids.join(",")}`);
        if (o.goneFails) throw new Error("processes 2 still ran");
      },
      remove: (dir: string) => {
        order.push(`remove ${dir}`);
        if (dir === "/diag") throw new Error("EPERM");
      },
    },
  };
}

describe("ending an app in the test harness", () => {
  it("stops it, waits for all its processes (known and reported), then removes its folders", async () => {
    const { order, s } = steps({ stopPids: [2, 3] });
    await tearDown(s);
    expect(order).toEqual(["stop", "gone 1,2,3", "remove /profile", "remove /diag"]);
  });

  it("goes on through every step when one fails, and says what failed", async () => {
    const { order, s } = steps({ stopFails: true, goneFails: true });
    const notes = await tearDown(s);
    expect(order).toEqual(["stop", "gone 1,2", "remove /profile", "remove /diag"]);
    expect(notes).toEqual([
      "stopping the app: no answer",
      "processes 2 still ran",
      "removing /diag: EPERM",
    ]);
  });

  it("a launch's own error stays the error; the cleanup's are a note after it", () => {
    const e = withNotes(new Error("driver did not start: the page loaded"), ["removing /p: EPERM"]);
    expect(e.message).toMatch(/^driver did not start: the page loaded/);
    expect(e.message).toContain("cleanup afterwards: removing /p: EPERM");
    expect(withNotes(new Error("x"), []).message).toBe("x");
  });
});
