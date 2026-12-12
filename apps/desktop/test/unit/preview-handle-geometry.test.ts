import { defaultTransform, transformMatrix } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  dragHandle,
  handleGeometry,
  hitHandle,
} from "../../src/ui/panels/preview/handle-geometry.js";

const t = defaultTransform(200, 100);
const bounds = { x: 20, y: 10, width: 160, height: 80 };
const unit = { x: 1, y: 1 };

describe("Preview handles in stage CSS pixels", () => {
  it("keeps the full-frame rotation grip inside the Fit margin", () => {
    const g = handleGeometry(t, { x: 0, y: 0, width: 200, height: 200 }, unit);
    expect(g.rotate.y - 12).toBeGreaterThanOrEqual(-24);
  });
  it("moves the rotation grip to a visible edge after translating a full-frame clip", () => {
    const visible = { x: -24, y: -24, width: 248, height: 148 };
    const g = handleGeometry(
      { ...t, y: -20 },
      { x: 0, y: 0, width: 200, height: 100 },
      unit,
      visible,
    );
    expect(g.rotate.y - 12).toBeGreaterThanOrEqual(visible.y);
    expect(g.rotate.x + 12).toBeLessThanOrEqual(visible.x + visible.width);
    expect(hitHandle(g, g.rotate)).toBe("rotate");
  });
  it("finds a clear edge when the anchor or corners crowd the top grip", () => {
    const narrow = handleGeometry(t, { x: 98, y: 5, width: 4, height: 90 }, unit);
    expect(hitHandle(narrow, { x: 98, y: -3 })).toBe("scale");
    const top = handleGeometry({ ...t, anchorY: 0 }, { x: 0, y: 0, width: 200, height: 100 }, unit);
    expect(top.rotate.y - 12).toBeGreaterThanOrEqual(-24);
    expect(hitHandle(top, top.rotate)).toBe("rotate");
  });
  it("turns compact arms inward at the upper right of the viewport", () => {
    const visible = { x: -24, y: -24, width: 248, height: 148 };
    const g = handleGeometry({ ...t, anchorX: 200, anchorY: 0 }, null, unit, visible);
    expect(g.rotate.y).toBeGreaterThan(0);
    expect(g.scales[0]?.x).toBeLessThan(200);
  });
  it("projects the rotated box and tests its actual interior", () => {
    const g = handleGeometry({ ...t, x: 10, rotation: 90 }, bounds, { x: 0.5, y: 1 });
    expect(g.anchor).toEqual({ x: 55, y: 50 });
    expect(g.corners).toMatchObject([
      { x: 75, y: expect.closeTo(-30) },
      { x: 75, y: 130 },
      { x: expect.closeTo(35), y: 130 },
      { x: expect.closeTo(35), y: expect.closeTo(-30) },
    ]);
    expect(g.stem.x).toBeCloseTo(75);
    expect(g.rotate.x).toBeGreaterThan(75);
    expect(g.rotate.y).toBeCloseTo(50);
    expect(g.scales).toEqual(g.corners);
    for (const p of g.scales) expect(hitHandle(g, p)).toBe("scale");
    expect(hitHandle(g, { x: 55, y: 100 })).toBe("move");
    expect(hitHandle(g, { x: 90, y: 100 })).toBeNull();
    const diagonal = handleGeometry({ ...t, rotation: 45 }, bounds, unit);
    expect(hitHandle(diagonal, { x: 35, y: 115 })).toBeNull();
  });

  it("keeps targets reachable at small sizes and when the anchor covers a grip", () => {
    for (const g of [
      handleGeometry(t, bounds, { x: 0.01, y: 0.01 }),
      handleGeometry({ ...t, anchorX: 20, anchorY: 10 }, bounds, unit),
      handleGeometry(t, { ...bounds, width: 0 }, unit),
      handleGeometry({ ...t, rotation: -90 }, { ...bounds, width: 0, height: 32 }, unit),
      handleGeometry(t, undefined, unit),
      handleGeometry(t, null, unit),
    ]) {
      expect(hitHandle(g, g.anchor)).toBe("move");
      expect(hitHandle(g, g.anchor, true)).toBe("anchor");
      expect(hitHandle(g, { ...g.rotate, x: g.rotate.x + 10 })).toBe("rotate");
      expect(g.scales.length).toBeGreaterThan(0);
      for (const p of g.scales) expect(hitHandle(g, p)).toBe("scale");
    }
    const compact = handleGeometry(t, undefined, unit);
    expect(compact.corners).toEqual([]);
    expect(hitHandle(compact, { x: 10, y: 10 })).toBeNull();
    const overlap = handleGeometry(
      { ...t, anchorY: compact.rotate.y - t.anchorY + 10 },
      bounds,
      unit,
    );
    expect(hitHandle(overlap, overlap.rotate)).toBe("rotate");
    expect(hitHandle(overlap, overlap.anchor)).toBe("move");
  });

  it("moves by the frame delta and returns only changed fields", () => {
    const g = handleGeometry(t, bounds, { x: 0.5, y: 0.25 });
    expect(dragHandle(g, "move", unit, { x: 11, y: -4 })).toEqual({ x: 20, y: -20 });
    expect(dragHandle(g, "move", unit, { x: 11, y: 1 })).toEqual({ x: 20 });
    expect(dragHandle(g, "scale", g.rotate, g.rotate)).toEqual({});
  });

  it("moves the Alt anchor without moving the picture", () => {
    const original = { ...t, x: 7, y: -5, rotation: 37, scale: 1.5 };
    const stage = { x: 0.3, y: 0.4 };
    const g = handleGeometry(original, bounds, stage);
    const next = { ...original, ...dragHandle(g, "anchor", unit, { x: 7, y: 5 }) };
    const after = handleGeometry(next, bounds, stage);
    expect(after.anchor.x).toBeCloseTo(g.anchor.x + 6);
    expect(after.anchor.y).toBeCloseTo(g.anchor.y + 4);
    expect(transformMatrix(next)).toEqual(transformMatrix(original).map((n) => expect.closeTo(n)));
  });

  it("keeps full turns in both directions and snaps across the half turn", () => {
    const g = handleGeometry(t, bounds, unit);
    const at = (angle: number) => ({
      x: g.anchor.x + 50 * Math.cos((angle * Math.PI) / 180),
      y: g.anchor.y + 50 * Math.sin((angle * Math.PI) / 180),
    });
    for (const sign of [1, -1]) {
      expect(
        dragHandle(g, "rotate", at(0), at(sign * 190), false, sign * 170).rotation,
      ).toBeCloseTo(sign * 190);
      expect(dragHandle(g, "rotate", at(0), at(sign * 190), true, sign * 170).rotation).toBe(
        sign * 195,
      );
      expect(dragHandle(g, "rotate", at(0), at(0), false, sign * 350).rotation).toBe(sign * 360);
    }
  });
  it("scales uniformly around the anchor and rotates across the angle seam", () => {
    const g = handleGeometry({ ...t, rotation: 7, scale: 2 }, bounds, unit);
    for (const p of g.scales) {
      const twice = { x: 2 * p.x - g.anchor.x, y: 2 * p.y - g.anchor.y };
      expect(dragHandle(g, "scale", p, twice)).toEqual({ scale: expect.closeTo(4) });
    }
    const from = { x: 70, y: 51 };
    const to = { x: 70, y: 49 };
    expect(dragHandle(g, "rotate", from, to).rotation).toBeCloseTo(10.818, 2);
    expect(dragHandle(g, "rotate", from, to, true)).toEqual({ rotation: 15 });
    expect(dragHandle(g, "rotate", from, g.anchor)).toEqual({});
  });

  it("lets a collapsed clip grow again and avoids singular inverses", () => {
    const g = handleGeometry({ ...t, scale: 0 }, bounds, unit);
    expect(hitHandle(g, g.anchor, true)).toBeNull();
    expect(dragHandle(g, "anchor", unit, t)).toEqual({});
    const grip = g.scales[0];
    if (!grip) throw new Error("Missing scale grip");
    expect(dragHandle(g, "scale", grip, { ...grip, x: grip.x + 30 }).scale).toBeGreaterThan(0);
    const hidden = handleGeometry(t, bounds, { x: 0, y: 1 });
    expect(hitHandle(hidden, hidden.anchor)).toBeNull();
    expect(dragHandle(hidden, "move", unit, t)).toEqual({});
  });
});
