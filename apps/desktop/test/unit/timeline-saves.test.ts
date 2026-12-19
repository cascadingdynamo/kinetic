import { createContext, runInContext } from "node:vm";
import { mergeTouched, type Touched, touchedValues } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INPUT_WAIT_MS, launchApp } from "../integration/app-harness.js";
import { expectNudgeSaves } from "../integration/timeline-saves.js";

// Exercise the real harness wait and page predicate with a fake driver and fake time.
const fake = vi.hoisted(() => ({ read: (_: string): unknown => undefined }));
vi.mock("../integration/electron-harness.js", () => ({
  startDriver: async () => ({
    call: async ({ cmd, js }: { cmd: string; js: string }) =>
      cmd === "eval" ? fake.read(js) : cmd === "slowIoMs" ? 0 : undefined,
  }),
}));

function saved(seq: number, clip: string, ...moves: number[]) {
  const doc = (from: number) => ({
    tracks: [
      { id: "main", clips: [{ id: clip, component: "Rect", from, duration: 30, props: {} }] },
    ],
  });
  let from = 60;
  let touched: Touched[] = [];
  for (const move of moves) {
    touched = mergeTouched(touched, touchedValues(doc(from), doc(from + move)));
    from += move;
  }
  return { seq, done: true, by: "you", target: "project", touched };
}

async function page(entries: ReturnType<typeof saved>[]) {
  const context = createContext({
    window: { __kineticTest: { history: { entries: () => entries } } },
  });
  fake.read = (js) => runInContext(js, context);
  return launchApp({ size: [800, 600], userDataDir: "unused" });
}

describe("waiting for Timeline saves after a round trip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("KINETIC_SLOW_IO", "");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("waits for 20 slow saves merged into an existing entry", async () => {
    const entries = [saved(5, "b", 3)];
    const done = await expectNudgeSaves(await page(entries), "b", 20);
    const moves = [3];
    for (let i = 1; i <= 20; i++) {
      setTimeout(() => {
        moves.push(i <= 10 ? 1 : -1);
        entries[0] = saved(5 + i, "b", ...moves);
      }, i * 1000);
    }
    await Promise.all([expect(done()).resolves.toBe(20), vi.advanceTimersByTimeAsync(20_000)]);
  });

  it("recognizes a completed return even if both directions were saved before the wait", async () => {
    const entries: ReturnType<typeof saved>[] = [];
    const done = await expectNudgeSaves(await page(entries), "b", 2);
    entries.push(saved(1, "b", 1), saved(2, "b", -1));
    await expect(done()).resolves.toBe(1);
  });

  it("counts a 6 + 14 split even when the second entry crosses zero and loses shift markers", async () => {
    const entries: ReturnType<typeof saved>[] = [];
    const done = await expectNudgeSaves(await page(entries), "b", 20);
    entries.push(
      saved(6, "b", ...Array(6).fill(1)),
      saved(20, "b", ...Array(4).fill(1), ...Array(10).fill(-1)),
    );
    await Promise.all([
      expect(done()).resolves.toBe(1),
      vi.advanceTimersByTimeAsync(INPUT_WAIT_MS + 100),
    ]);
  });

  it("requires a fresh saved shift even when an earlier round trip is present", async () => {
    const done = await expectNudgeSaves(await page([saved(10, "b", 1, -1)]), "b", 2);
    await Promise.all([
      expect(done()).rejects.toThrow("saved nudge of b after write 10"),
      vi.advanceTimersByTimeAsync(INPUT_WAIT_MS + 100),
    ]);
  });

  it("does not renew the wait for unrelated edits while the last nudge is stuck", async () => {
    const entries = [saved(10, "b", 1, -1)];
    const done = await expectNudgeSaves(await page(entries), "b", 2);
    // A jump in the global write sequence still contains just one new nudge of b.
    entries.push(saved(11, "a", 1), saved(12, "b", 1));
    setTimeout(() => {
      entries.push(
        saved(13, "a", 1),
        { ...saved(14, "b", -1), done: false },
        { ...saved(15, "b", -1), by: "outside" },
        { ...saved(16, "b", -1), target: "code" },
        { ...saved(17, "b"), touched: [{ clip: "b", path: ["opacity"] }] },
      );
    }, INPUT_WAIT_MS / 2);
    await Promise.all([
      expect(done()).rejects.toThrow(
        `after write 12, 1/2 saved): still false after ${INPUT_WAIT_MS}ms`,
      ),
      vi.advanceTimersByTimeAsync(INPUT_WAIT_MS + 100),
    ]);
  });

  it("propagates driver failures", async () => {
    const done = await expectNudgeSaves(await page([]), "b", 2);
    const error = new Error("lost the driver");
    fake.read = () => {
      throw error;
    };
    await expect(done()).rejects.toBe(error);
  });
});
