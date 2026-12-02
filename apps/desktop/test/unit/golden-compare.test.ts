/**
 * Golden frames made on this machine compare exactly (issue #43): a one-unit colour change, and a
 * change to an anti-aliased edge pixel, are differences. The tolerance of the old comparison
 * (threshold 0.1, anti-aliased pixels ignored) now applies only to the CI set, and these tests
 * show what it misses.
 */
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  CROSS_MACHINE,
  compareFrame,
  EXACT,
  type GoldenTolerance,
} from "../integration/golden-compare.js";

type Rgb = [number, number, number];

/** A 6x6 frame from `colour(x, y)`. */
function frame(colour: (x: number, y: number) => Rgb): PNG {
  const p = new PNG({ width: 6, height: 6 });
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 6; x++) p.data.set([...colour(x, y), 255], (y * 6 + x) * 4);
  }
  return p;
}

/** One colour everywhere, with pixel (2, 2) set to `spot` when given. */
const flat = (rgb: Rgb, spot?: Rgb) => frame((x, y) => (spot && x === 2 && y === 2 ? spot : rgb));

/** Black on the left, white on the right, column 2 the edge between them (`grey`), with
    pixel (2, 2) set to `spot` when given: pixelmatch takes it for an anti-aliased pixel. */
const edge = (grey: number, spot?: number) =>
  frame((x, y) => {
    const v = x < 2 ? 0 : x > 2 ? 255 : spot !== undefined && y === 2 ? spot : grey;
    return [v, v, v];
  });

const differing = (a: PNG, b: PNG, tol: GoldenTolerance) => compareFrame(a, b, tol).differing;

describe("golden frame comparison", () => {
  it("is exact for local references: no threshold, anti-aliased pixels count, nothing may differ", () => {
    expect(EXACT).toEqual({ threshold: 0, includeAA: true, maxDiffRatio: 0 });
  });

  it("the same pixels match", () => {
    const c = compareFrame(flat([22, 24, 29]), flat([22, 24, 29]), EXACT);
    expect(c).toMatchObject({ differing: 0, ok: true });
  });

  it("counts a one-unit colour change in one pixel, which the CI tolerance misses", () => {
    const before = flat([22, 24, 29]);
    const after = flat([22, 24, 29], [22, 24, 30]);
    const c = compareFrame(after, before, EXACT);
    expect(c).toMatchObject({ differing: 1, ok: false });
    expect(differing(after, before, CROSS_MACHINE)).toBe(0);
  });

  it("counts a small shift of every pixel (a retheme) as all of them", () => {
    expect(differing(flat([26, 25, 23]), flat([22, 24, 29]), EXACT)).toBe(36);
    expect(differing(flat([26, 25, 23]), flat([22, 24, 29]), CROSS_MACHINE)).toBe(0);
  });

  it("counts a changed anti-aliased edge pixel (includeAA), which a threshold of 0 alone misses", () => {
    expect(differing(edge(128, 129), edge(128), EXACT)).toBe(1);
    expect(differing(edge(128, 129), edge(128), { ...EXACT, includeAA: false })).toBe(0);
  });

  it("the CI tolerance still allows a sliver of differing pixels and no more", () => {
    expect(CROSS_MACHINE).toEqual({ threshold: 0.1, includeAA: false, maxDiffRatio: 0.001 });
    expect(compareFrame(flat([0, 0, 0], [255, 255, 255]), flat([0, 0, 0]), CROSS_MACHINE).ok).toBe(
      false,
    );
  });
});
