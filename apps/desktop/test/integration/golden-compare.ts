/**
 * How a rendered golden frame is compared with its reference PNG (golden.test.ts). Kept apart so
 * a unit test (test/unit/golden-compare.test.ts) holds the settings without rendering anything.
 */
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

export interface GoldenTolerance {
  /** pixelmatch's per-pixel colour threshold (0 to 1). */
  threshold: number;
  /** Count pixels pixelmatch takes for anti-aliasing (an edge between two colours) too. */
  includeAA: boolean;
  /** Share of pixels allowed to differ. */
  maxDiffRatio: number;
}

/**
 * References made on this machine and setup (test/golden/<platform>): exact. Renders are
 * pixel-identical run to run here, so any differing pixel is a change, even one colour unit,
 * and an anti-aliased edge pixel counts too. A threshold of 0.1 (used before, issue #43) let a
 * small colour change pass.
 */
export const EXACT: GoldenTolerance = { threshold: 0, includeAA: true, maxDiffRatio: 0 };

/**
 * The CI set (test/golden/<platform>-ci, compared on whichever runner CI gets): font
 * rasterizing and the GPU path may differ a little between runner images, so a small tolerance,
 * the only one. It lets a slight colour change through; the exact local comparison catches it.
 */
export const CROSS_MACHINE: GoldenTolerance = {
  threshold: 0.1,
  includeAA: false,
  maxDiffRatio: 0.001,
};

export interface FrameComparison {
  differing: number;
  ratio: number;
  ok: boolean;
  /** pixelmatch's diff image: the differing pixels in red. */
  diff: PNG;
}

/** Compares two decoded frames of the same size. */
export function compareFrame(actual: PNG, expected: PNG, tol: GoldenTolerance): FrameComparison {
  const { width, height } = actual;
  const diff = new PNG({ width, height });
  const differing = pixelmatch(actual.data, expected.data, diff.data, width, height, {
    threshold: tol.threshold,
    includeAA: tol.includeAA,
  });
  const ratio = differing / (width * height);
  return { differing, ratio, ok: ratio <= tol.maxDiffRatio, diff };
}
