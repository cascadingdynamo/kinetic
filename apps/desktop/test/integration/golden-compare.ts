/**
 * How a rendered golden frame is compared with its reference PNG (golden.test.ts). Kept apart so
 * a unit test (test/unit/golden-compare.test.ts) holds the settings without rendering anything.
 */
import { dirname, join } from "node:path";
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
 * This machine's own references (test/golden/<platform>-local, gitignored): exact. Renders are
 * pixel-identical run to run on one machine, so any differing pixel is a change, even one colour
 * unit, and an anti-aliased edge pixel counts too. A threshold of 0.1 (used before, issue #43)
 * let a small colour change pass.
 */
export const EXACT: GoldenTolerance = { threshold: 0, includeAA: true, maxDiffRatio: 0 };

/**
 * References made on another machine: the committed set (test/golden/<platform>) on a machine
 * without its own set, and the CI set (<platform>-ci) on whichever runner CI gets. Font
 * rasterizing and the GPU path differ a little between machines, so a small tolerance. It lets a
 * slight colour change through; the exact comparison against a machine's own set catches it.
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

/** The environment variables golden.test.ts reads. */
export interface GoldenEnv {
  CI?: string;
  /** Rewrite this machine's own references (`<platform>-local`, gitignored). Never the committed ones. */
  UPDATE_GOLDEN?: string;
  /** Rewrite the committed references (`<platform>`), and this machine's own set with them. */
  UPDATE_GOLDEN_COMMITTED?: string;
}

/** What golden.test.ts does with one rendered frame. */
export type FramePlan =
  /** Write the frame to every file in `files` (the first is the one named in messages). */
  | { kind: "write"; files: string[] }
  /** Write the frame to `file` and fail: a new committed reference wants a person to review it. */
  | { kind: "create"; file: string }
  /** Write the frame to this machine's set and skip: no reference exists to compare with. */
  | { kind: "create-local"; file: string; why: string }
  | { kind: "skip"; why: string }
  | { kind: "compare"; file: string; tolerance: GoldenTolerance; local: boolean };

/**
 * Where a frame's reference comes from, and how exact the comparison is.
 * - Locally, this machine's own set (`<root>/<platform>-local/`, gitignored) is compared exactly.
 *   Without it, the committed set (`<root>/<platform>/`, made on another machine) is compared with
 *   the CROSS_MACHINE tolerance, so another machine's fonts and GPU do not fail `npm run check`.
 * - `UPDATE_GOLDEN` writes only the local set; `UPDATE_GOLDEN_COMMITTED` writes the committed
 *   set (and the local one, which matches it on this machine).
 * - In CI, the `<platform>-ci` set with the tolerance; while it is missing the comparison is skipped.
 */
export function planFrame(
  root: string,
  platform: string,
  name: string,
  env: GoldenEnv,
  exists: (path: string) => boolean,
): FramePlan {
  if (env.CI) {
    const dir = join(root, `${platform}-ci`);
    const file = join(dir, name);
    if (env.UPDATE_GOLDEN) return { kind: "write", files: [file] };
    if (!exists(dir)) {
      return {
        kind: "skip",
        why: `golden comparison skipped for ${name}: no CI references in ${dir} (the ${platform} references are from a local machine)`,
      };
    }
    if (!exists(file)) return { kind: "create", file };
    return { kind: "compare", file, tolerance: CROSS_MACHINE, local: false };
  }
  const committed = join(root, platform, name);
  const local = join(root, `${platform}-local`, name);
  if (env.UPDATE_GOLDEN_COMMITTED) return { kind: "write", files: [committed, local] };
  if (env.UPDATE_GOLDEN) return { kind: "write", files: [local] };
  if (exists(local)) return { kind: "compare", file: local, tolerance: EXACT, local: true };
  if (exists(committed)) {
    return { kind: "compare", file: committed, tolerance: CROSS_MACHINE, local: false };
  }
  return {
    kind: "create-local",
    file: local,
    why: `golden comparison skipped for ${name}: no references for ${platform}; this machine's own were made in ${dirname(local)} and are compared exactly from the next run`,
  };
}

/** The one line a run without this machine's own set prints. */
export function localSetHint(root: string, platform: string): string {
  return `golden frames compared with the cross-machine tolerance against ${join(root, platform)}; for an exact comparison make this machine's own set (${platform}-local, not committed): UPDATE_GOLDEN=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts`;
}
