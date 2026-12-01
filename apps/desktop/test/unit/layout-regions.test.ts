import { describe, expect, it } from "vitest";
import {
  buildCompass,
  type Choice,
  COMPASS_CHOICES,
  dedupeChoices,
  pickRegion,
} from "../../src/ui/layout/regions.js";

const BOX = { x: 0, y: 0, w: 200, h: 100 };
const only = (...ks: Choice["k"][]): Choice[] => COMPASS_CHOICES.filter((c) => ks.includes(c.k));

describe("pickRegion", () => {
  it("pickRegion: centre → stack, 0.5 down → bottom, 0.9 down → bottom-span, falls back to bottom when no span", () => {
    const c = buildCompass(BOX, null, [...COMPASS_CHOICES]);
    // half-height is 50, centre is (100, 50)
    expect(pickRegion(c, 100, 50)?.k).toBe("stack");
    expect(pickRegion(c, 100, 75)?.k).toBe("bottom");
    expect(pickRegion(c, 100, 95)?.k).toBe("bottom-span");
    expect(pickRegion(c, 10, 50)?.k).toBe("left-span");
    expect(pickRegion(c, 60, 50)?.k).toBe("left");

    const noSpan = buildCompass(BOX, null, only("stack", "bottom", "top"));
    expect(pickRegion(noSpan, 100, 95)?.k).toBe("bottom");
    // nothing on the right at all
    expect(pickRegion(noSpan, 190, 50)).toBeNull();
  });

  it("falls back from the centre to the direction when there is no stack", () => {
    const c = buildCompass(BOX, null, only("right-span"));
    expect(pickRegion(c, 105, 50)?.k).toBe("right-span");
    expect(pickRegion(c, 160, 50)?.k).toBe("right-span");
  });
});

describe("buildCompass", () => {
  it("buildCompass clips the box away from home", () => {
    const c = buildCompass({ x: 0, y: 0, w: 400, h: 300 }, { x: 0, y: 0, w: 400, h: 100 }, [
      ...COMPASS_CHOICES,
    ]);
    expect(c.box).toEqual({ x: 0, y: 100, w: 400, h: 200 });
    expect(c.cx).toBe(200);
    expect(c.cy).toBe(200);
  });

  it("keeps the box when home does not overlap it", () => {
    const c = buildCompass(BOX, { x: 300, y: 0, w: 50, h: 50 }, []);
    expect(c.box).toEqual(BOX);
  });

  it("places icons at 0.5 and 0.84 of the half-size", () => {
    const c = buildCompass(BOX, null, only("stack", "right", "right-span", "top"));
    const at = (k: string) => c.buttons.find((b) => b.k === k);
    expect(at("stack")).toMatchObject({ x: 100, y: 50 });
    expect(at("right")).toMatchObject({ x: 150, y: 50 });
    expect(at("right-span")?.x).toBeCloseTo(184);
    expect(at("top")).toMatchObject({ x: 100, y: 25 });
  });
});

describe("dedupeChoices", () => {
  it("dedupeChoices drops no-op and duplicate signatures", () => {
    const [stack, left, right, leftSpan] = only("stack", "left", "right", "left-span") as [
      Choice,
      Choice,
      Choice,
      Choice,
    ];
    const out = dedupeChoices([
      { choice: stack, signature: null },
      { choice: left, signature: "A" },
      { choice: leftSpan, signature: "A" },
      { choice: right, signature: "B" },
    ]);
    expect(out.map((c) => c.k)).toEqual(["left", "right"]);
  });
});
