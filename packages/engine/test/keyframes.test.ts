import { describe, expect, it } from "vitest";
import { isKeyframed, resolveAnimatable } from "../src/keyframes.js";

const kfs = {
  keyframes: [
    { frame: 10, value: 0, easing: "linear" as const },
    { frame: 20, value: 100 },
  ],
};

describe("resolveAnimatable", () => {
  it("interpolates and clamps", () => {
    expect(resolveAnimatable(kfs, 5, "number")).toBe(0);
    expect(resolveAnimatable(kfs, 15, "number")).toBe(50);
    expect(resolveAnimatable(kfs, 25, "number")).toBe(100);
  });
  it("a key before frame 0 shapes the frames after it", () => {
    const kfs = {
      keyframes: [
        { frame: -10, value: 0 },
        { frame: 10, value: 100 },
      ],
    };
    expect(resolveAnimatable(kfs, 0, "number")).toBe(50);
    expect(resolveAnimatable(kfs, 20, "number")).toBe(100);
  });
  it("static", () => {
    expect(resolveAnimatable(42, 999, "number")).toBe(42);
    expect(isKeyframed(42)).toBe(false);
    expect(isKeyframed(kfs)).toBe(true);
  });
  it("int rounds half up", () => {
    const k = {
      keyframes: [
        { frame: 0, value: 0 },
        { frame: 10, value: 31 },
      ],
    };
    expect(resolveAnimatable(k, 5, "int")).toBe(16);
    const n = {
      keyframes: [
        { frame: 0, value: 0 },
        { frame: 10, value: -31 },
      ],
    };
    expect(resolveAnimatable(n, 5, "int")).toBe(-15);
  });
  it("discrete holds previous", () => {
    const k = {
      keyframes: [
        { frame: 0, value: "a" },
        { frame: 10, value: "b" },
      ],
    };
    expect(resolveAnimatable(k, 9, "discrete")).toBe("a");
    expect(resolveAnimatable(k, 10, "discrete")).toBe("b");
  });
  it("single keyframe", () => {
    const k = { keyframes: [{ frame: 5, value: 7 }] };
    expect(resolveAnimatable(k, 0, "number")).toBe(7);
    expect(resolveAnimatable(k, 50, "number")).toBe(7);
  });
  it("color and hold and easing", () => {
    const c = {
      keyframes: [
        { frame: 0, value: "#000000" },
        { frame: 10, value: "#ffffff" },
      ],
    };
    expect(resolveAnimatable(c, 5, "color")).toBe("#808080");
    const h = {
      keyframes: [
        { frame: 0, value: 0, easing: "hold" as const },
        { frame: 10, value: 9 },
      ],
    };
    expect(resolveAnimatable(h, 9, "number")).toBe(0);
    expect(resolveAnimatable(h, 10, "number")).toBe(9);
  });
  it("throws on empty keyframes", () => {
    expect(() =>
      resolveAnimatable({ keyframes: [] as { frame: number; value: number }[] }, 0, "number"),
    ).toThrow();
  });
});
