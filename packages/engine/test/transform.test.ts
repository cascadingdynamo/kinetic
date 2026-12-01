import { describe, expect, it } from "vitest";
import { defaultTransform, TRANSFORM_KEYS } from "../src/transform.js";

describe("transform", () => {
  it("defaults to identity with centered anchor", () => {
    expect(defaultTransform(1920, 1080)).toEqual({
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      opacity: 1,
      anchorX: 960,
      anchorY: 540,
    });
  });
  it("lists keys in order", () => {
    expect(TRANSFORM_KEYS).toEqual([
      "x",
      "y",
      "scale",
      "rotation",
      "opacity",
      "anchorX",
      "anchorY",
    ]);
  });
});
