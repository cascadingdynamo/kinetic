/** The rule of the Timeline's frame ceilings (#413): what fails one, and what doesn't. */
import { expect, it, vi } from "vitest";
import { type Frames, longTasks } from "../integration/frame-ceiling.js";

const measured = async (perTry: number[][]) => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const measure = vi.fn(
    async (attempt: number): Promise<Frames> => ({
      long: perTry[attempt] ?? [],
      p50: 17,
      p95: 20,
      max: 60,
      clips: 1,
    }),
  );
  const tries = await longTasks("test", measure);
  log.mockRestore();
  return { held: tries.at(-1)?.length === 0, tries: tries.length };
};

it("holds at once when no task is long", async () => {
  expect(await measured([[], [99]])).toEqual({ held: true, tries: 1 });
});

it("holds when the machine stalled once, or in two tries", async () => {
  expect(await measured([[65], []])).toEqual({ held: true, tries: 2 });
  expect(await measured([[65], [53], []])).toEqual({ held: true, tries: 3 });
});

it("fails what is slow each time, be it one task or every frame", async () => {
  expect(await measured([[51], [51], [51], []])).toEqual({ held: false, tries: 3 });
  const slow = Array.from({ length: 60 }, () => 60);
  expect(await measured([slow, slow, slow])).toEqual({ held: false, tries: 3 });
});
