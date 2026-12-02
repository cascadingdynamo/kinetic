/**
 * How a rendered golden frame is compared with its reference PNG (golden.test.ts). Kept apart so
 * a unit test (test/unit/golden-compare.test.ts) holds the settings without rendering anything.
 */
import { join } from "node:path";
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
 * References made on this machine: the committed set when its machine.txt names this machine, else
 * this machine's own set (test/golden/<platform>-local, gitignored). Exact. Renders are
 * pixel-identical run to run on one machine, so any differing pixel is a change, even one colour
 * unit, and an anti-aliased edge pixel counts too. A threshold of 0.1 (used before, issue #43)
 * let a small colour change pass.
 */
export const EXACT: GoldenTolerance = { threshold: 0, includeAA: true, maxDiffRatio: 0 };

/**
 * References made on another machine: the committed set (test/golden/<platform>) on a machine
 * that neither made it nor has its own set, and the CI set (<platform>-ci) on whichever runner CI gets. Font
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
  /** Rewrite the committed references (`<platform>`) and their machine.txt. */
  UPDATE_GOLDEN_COMMITTED?: string;
}

/** The salt of the machine hash in a golden set's machine.txt (machine-id.ts). */
export const GOLDEN_SALT = "kinetic-golden";

/** The machine.txt of the committed set: the hash of the machine that made it. */
export const stampFile = (root: string, platform: string) => join(root, platform, "machine.txt");

/** What golden.test.ts does with one rendered frame. */
export type FramePlan =
  /** Write the frame to `file`; with `stamp`, write this machine's hash there too. */
  | { kind: "write"; file: string; stamp?: string }
  /** Write the frame to `file` and fail: a new CI reference wants a person to review it. */
  | { kind: "create"; file: string }
  | { kind: "skip"; why: string }
  | {
      kind: "compare";
      file: string;
      tolerance: GoldenTolerance;
      from: "committed" | "local" | "other";
    };

/** Where the references a plan compares with were made. */
export type ReferenceSource = Extract<FramePlan, { kind: "compare" }>["from"];

/**
 * Where a frame's reference comes from, and how exact the comparison is. Locally, in order:
 * 1. The committed set (`<root>/<platform>/`), exactly, when its machine.txt names this machine
 *    (`machine`, the hash of machine-id.ts): the machine that made the references, in every
 *    worktree, with nothing to set up.
 * 2. This machine's own set (`<root>/<platform>-local/`, gitignored), exactly, when it exists.
 * 3. The committed set with the CROSS_MACHINE tolerance, so another machine's fonts and GPU do
 *    not fail `npm run check`; golden.test.ts prints how to make an own set.
 * No set is ever written by a comparison: a passing loose run must not become a reference.
 * `UPDATE_GOLDEN` writes only the own set; `UPDATE_GOLDEN_COMMITTED` writes the committed set and
 * its machine.txt. In CI, the `<platform>-ci` set with the tolerance; skipped while it is missing.
 */
export function planFrame(
  root: string,
  platform: string,
  name: string,
  env: GoldenEnv,
  exists: (path: string) => boolean,
  machine: string,
  stamp: string | undefined,
): FramePlan {
  if (env.CI) {
    const dir = join(root, `${platform}-ci`);
    const file = join(dir, name);
    if (env.UPDATE_GOLDEN) return { kind: "write", file };
    if (!exists(dir)) {
      return {
        kind: "skip",
        why: `golden comparison skipped for ${name}: no CI references in ${dir} (the ${platform} references are from a local machine)`,
      };
    }
    if (!exists(file)) return { kind: "create", file };
    return { kind: "compare", file, tolerance: CROSS_MACHINE, from: "other" };
  }
  const committed = join(root, platform, name);
  const local = join(root, `${platform}-local`, name);
  if (env.UPDATE_GOLDEN_COMMITTED) {
    return { kind: "write", file: committed, stamp: stampFile(root, platform) };
  }
  if (env.UPDATE_GOLDEN) return { kind: "write", file: local };
  if (exists(committed) && stamp === machine) {
    return { kind: "compare", file: committed, tolerance: EXACT, from: "committed" };
  }
  if (exists(local)) return { kind: "compare", file: local, tolerance: EXACT, from: "local" };
  if (exists(committed)) {
    return { kind: "compare", file: committed, tolerance: CROSS_MACHINE, from: "other" };
  }
  return {
    kind: "skip",
    why: `golden comparison skipped for ${name}: no ${platform} references (UPDATE_GOLDEN=1 makes this machine's own; UPDATE_GOLDEN_COMMITTED=1 makes committed ones)`,
  };
}

/** The one line a run that compares with another machine's references prints. */
export function localSetHint(root: string, platform: string): string {
  return `golden frames compared with the cross-machine tolerance: the references in ${join(root, platform)} were made on another machine. For an exact comparison make this machine's own set (${platform}-local, not committed) from a build you trust, such as main: UPDATE_GOLDEN=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts`;
}
