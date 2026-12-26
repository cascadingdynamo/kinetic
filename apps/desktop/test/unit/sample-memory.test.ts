import { expect, it } from "vitest";
import { peakMemory } from "../helpers/sample-memory.js";

it("lets the job finish on another turn when memory readings resolve immediately", async () => {
  let looks = 0;
  const done = Promise.withResolvers<void>();
  const peak = await peakMemory(done.promise, 1, async () => {
    if (++looks > 2) throw new Error("the sampler kept the job from running");
    setImmediate(done.resolve);
    return 2;
  });
  expect(peak).toBe(2);
  expect(looks).toBe(1);
});
