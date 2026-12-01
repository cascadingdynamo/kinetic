import { describe, expect, it } from "vitest";
import { EASING_NAMES, ease } from "../src/easing.js";

describe("ease", () => {
  it("linear", () => expect(ease("linear", 0.25)).toBe(0.25));
  it("hold", () => {
    expect(ease("hold", 0.99)).toBe(0);
    expect(ease("hold", 1)).toBe(1);
  });
  it("easeOutCubic", () => expect(ease("easeOutCubic", 0.5)).toBeCloseTo(0.875, 10));
  it("easeInOutQuad", () => expect(ease("easeInOutQuad", 0.25)).toBe(0.125));
  it("cubic bezier (CSS ease)", () =>
    expect(ease({ cubicBezier: [0.25, 0.1, 0.25, 1] }, 0.5)).toBeCloseTo(0.8024, 3));
  it("clamps t", () => {
    expect(ease("linear", 1.5)).toBe(1);
    expect(ease("easeInBack", -1)).toBe(0);
    expect(ease({ cubicBezier: [0.25, 0.1, 0.25, 1] }, 2)).toBe(1);
  });
  it("all named easings hit 0 and 1 at endpoints", () => {
    for (const n of EASING_NAMES) {
      expect(ease(n, 0)).toBeCloseTo(0, 10);
      expect(ease(n, 1)).toBeCloseTo(1, 10);
    }
  });
  it("back easings overshoot", () => {
    expect(ease("easeInBack", 0.2)).toBeLessThan(0);
    expect(ease("easeOutBack", 0.8)).toBeGreaterThan(1);
  });
  it.each([
    [0, 1, 1, 0],
    [1, 0, 0, 1],
  ] as const)("extreme bezier [%d,%d,%d,%d] is monotonic with fixed endpoints", (a, b, c, d) => {
    const e = { cubicBezier: [a, b, c, d] as [number, number, number, number] };
    expect(ease(e, 0)).toBe(0);
    expect(ease(e, 1)).toBe(1);
    expect(ease(e, 0.5)).toBeCloseTo(0.5, 4);
    let prev = 0;
    for (let i = 1; i <= 100; i++) {
      const v = ease(e, i / 100);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
  });
});
