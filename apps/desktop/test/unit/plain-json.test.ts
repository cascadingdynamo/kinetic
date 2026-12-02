/** `isPlainJson`: one rule for the page and main, so the page never sends what main refuses. */
import { describe, expect, it } from "vitest";
import { isPlainJson } from "../../src/shared/plain-json.js";

describe("isPlainJson", () => {
  it("accepts what JSON gives back unchanged", () => {
    for (const v of [null, true, 0, 1.5, -3, "x", [], [1, "a", null], {}, { a: [{ b: {} }] }])
      expect(isPlainJson(v)).toBe(true);
    expect(isPlainJson(Object.create(null))).toBe(true);
  });

  it("refuses what JSON would change or drop", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const holey: number[] = [];
    holey[0] = 1;
    holey[2] = 3;
    for (const v of [
      undefined,
      -0,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      10n,
      () => 1,
      Symbol("s"),
      new Date(0),
      new Map(),
      { a: undefined },
      { a: -0 },
      [undefined],
      holey,
      { [Symbol("k")]: 1 },
      cycle,
    ])
      expect(isPlainJson(v)).toBe(false);
  });

  it("accepts the same object twice when it isn't a cycle", () => {
    const shared = { a: 1 };
    expect(isPlainJson({ x: shared, y: shared })).toBe(true);
  });
});
