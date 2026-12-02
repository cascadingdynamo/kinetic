/**
 * Golden frames made on this machine compare exactly (issue #43): a one-unit colour change, and a
 * change to an anti-aliased edge pixel, are differences. The tolerance of the old comparison
 * (threshold 0.1, anti-aliased pixels ignored) now applies only to the CI set, and these tests
 * show what it misses.
 */
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  CROSS_MACHINE,
  compareFrame,
  EXACT,
  type GoldenEnv,
  type GoldenTolerance,
  localSetHint,
  planFrame,
  stampFile,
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

describe("which golden references a frame is compared with (planFrame)", () => {
  const root = "/g";
  const name = "f.png";
  const committed = join(root, "linux", name);
  const local = join(root, "linux-local", name);
  const ci = join(root, "linux-ci", name);
  const HERE = "machine-here";
  const has =
    (...paths: string[]) =>
    (p: string) =>
      paths.includes(p);
  const plan = (env: GoldenEnv, exists: (p: string) => boolean, stamp?: string) =>
    planFrame(root, "linux", name, env, exists, HERE, stamp);

  it("1. on the machine that made the committed set, compares it exactly, even with an own set", () => {
    for (const exists of [has(committed), has(committed, local)]) {
      expect(plan({}, exists, HERE)).toEqual({
        kind: "compare",
        file: committed,
        tolerance: EXACT,
        from: "committed",
      });
    }
  });

  it("2. on another machine with its own set, compares that set exactly", () => {
    for (const stamp of ["machine-else", undefined]) {
      expect(plan({}, has(committed, local), stamp)).toEqual({
        kind: "compare",
        file: local,
        tolerance: EXACT,
        from: "local",
      });
    }
  });

  it("3. on another machine without its own set, uses the tolerance and names how to make one", () => {
    expect(plan({}, has(committed), "machine-else")).toEqual({
      kind: "compare",
      file: committed,
      tolerance: CROSS_MACHINE,
      from: "other",
    });
    expect(localSetHint(root, "linux")).toContain(
      "UPDATE_GOLDEN=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts",
    );
  });

  it("never writes a reference while comparing, and with no reference at all it skips", () => {
    const kinds = [
      plan({}, has(), HERE),
      plan({}, has(committed), "machine-else"),
      plan({}, has(local), undefined),
    ].map((p) => p.kind);
    expect(kinds).toEqual(["skip", "compare", "compare"]);
  });

  it("UPDATE_GOLDEN writes only this machine's own set, never the committed references", () => {
    for (const exists of [has(), has(committed), has(local, committed)]) {
      for (const stamp of [HERE, "machine-else", undefined]) {
        expect(plan({ UPDATE_GOLDEN: "1" }, exists, stamp)).toEqual({ kind: "write", file: local });
      }
    }
  });

  it("only UPDATE_GOLDEN_COMMITTED rewrites the committed references, and their machine.txt", () => {
    expect(
      plan({ UPDATE_GOLDEN: "1", UPDATE_GOLDEN_COMMITTED: "1" }, has(), "machine-else"),
    ).toEqual({
      kind: "write",
      file: committed,
      stamp: stampFile(root, "linux"),
    });
    expect(stampFile(root, "linux")).toBe(join(root, "linux", "machine.txt"));
  });

  it("in CI uses the -ci set with the tolerance, and skips while it is missing", () => {
    expect(plan({ CI: "1" }, has(join(root, "linux-ci"), ci), HERE)).toEqual({
      kind: "compare",
      file: ci,
      tolerance: CROSS_MACHINE,
      from: "other",
    });
    expect(plan({ CI: "1" }, has(committed, local), HERE).kind).toBe("skip");
  });

  it("git ignores every machine's own set", () => {
    const repo = resolve(import.meta.dirname, "../../../..");
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
    );
    for (const platform of ["linux", "win32", "darwin"]) {
      const path = `apps/desktop/test/golden/${platform}-local/hello-short-0.png`;
      const r = spawnSync("git", ["check-ignore", "-q", "--no-index", path], { cwd: repo, env });
      expect(r.status, path).toBe(0);
    }
    const tracked = spawnSync(
      "git",
      ["check-ignore", "-q", "--no-index", "apps/desktop/test/golden/linux/hello-short-0.png"],
      { cwd: repo, env },
    );
    expect(tracked.status).toBe(1);
  });
});
