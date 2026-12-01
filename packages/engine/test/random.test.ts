import { describe, expect, it } from "vitest";
import { seededRandom } from "../src/random.js";

describe("seededRandom", () => {
  it("is stable and distinct per clip", () => {
    expect(seededRandom("c1", 7)).toBe(seededRandom("c1", 7));
    expect(seededRandom("c1", 7)).not.toBe(seededRandom("c2", 7));
  });
  it("is in [0,1)", () => {
    for (let s = 0; s < 1000; s++) {
      const r = seededRandom("c1", s);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
    }
  });
});
