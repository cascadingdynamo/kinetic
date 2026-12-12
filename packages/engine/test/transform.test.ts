import { describe, expect, it } from "vitest";
import {
  applyTransform,
  defaultTransform,
  inverseTransformMatrix,
  TRANSFORM_KEYS,
  transformMatrix,
  transformPoint,
} from "../src/index.js";
import { fakeCtx } from "./fake-ctx.js";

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

describe("transformMatrix", () => {
  const t = { x: 5, y: 6, rotation: 90, scale: 2, opacity: 0.5, anchorX: 10, anchorY: 20 };

  it("moves the anchor and rotates and scales offsets around it", () => {
    const matrix = transformMatrix(t);
    expect(transformPoint(matrix, { x: 10, y: 20 })).toEqual({
      x: expect.closeTo(15),
      y: expect.closeTo(26),
    });
    expect(transformPoint(matrix, { x: 13, y: 19 })).toEqual({
      x: expect.closeTo(17),
      y: expect.closeTo(32),
    });
  });

  it.each([1, 0.125, -2])("round trips a rotated point at scale %s", (scale) => {
    const matrix = transformMatrix({ ...t, rotation: -37, scale });
    const inverse = inverseTransformMatrix(matrix);
    expect(inverse).not.toBeNull();
    if (inverse) {
      const point = transformPoint(inverse, transformPoint(matrix, { x: -3.5, y: 18 }));
      expect(point.x).toBeCloseTo(-3.5, 10);
      expect(point.y).toBeCloseTo(18, 10);
    }
  });

  it("keeps a collapsed transform on the canvas without inventing a hit-test inverse", () => {
    const collapsed = { ...t, scale: 0 };
    const matrix = transformMatrix(collapsed);
    expect(transformPoint(matrix, { x: -5, y: 14 })).toEqual({ x: 15, y: 26 });
    expect(inverseTransformMatrix(matrix)).toBeNull();
    const { ctx, calls } = fakeCtx();
    ctx.globalAlpha = 0.8;
    applyTransform(ctx, collapsed);
    expect(ctx.globalAlpha).toBe(0.4);
    expect(calls.find((call) => call.op === "transform")?.args).toEqual(matrix);
  });

  it("rejects an inverse with non-finite coordinates", () => {
    expect(inverseTransformMatrix([1, 0, 0, 1, Infinity, 2])).toBeNull();
  });
});
