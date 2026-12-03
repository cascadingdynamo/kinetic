/**
 * The kit snapshot comparison is exact: one pixel off by one colour unit is a difference, so a
 * retheme can't pass as "match", and `--update` writes the new baseline.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it } from "vitest";
import { compareShot, keepFailedShot, MATCH_OPTIONS } from "../integration/snapshot-report.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A 4x4 image in one colour, with pixel (1, 1) changed to `spot` when given. */
function png(rgb: [number, number, number], spot?: [number, number, number]): Buffer {
  const p = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < 16; i++) {
    const c = spot && i === 5 ? spot : rgb;
    p.data.set([...c, 255], i * 4);
  }
  return PNG.sync.write(p);
}

/**
 * An 8x8 image, dark on the left half and light on the right, with pixel (3, 3), on the edge
 * between the two, changed to `spot` when given. pixelmatch's anti-aliasing check classes a
 * changed pixel on such an edge as anti-aliased, so it is counted only with `includeAA: true`.
 */
function edge(spot?: [number, number, number]): Buffer {
  const p = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < 64; i++) {
    const c = spot && i === 3 * 8 + 3 ? spot : i % 8 < 4 ? DARK : LIGHT;
    p.data.set([...c, 255], i * 4);
  }
  return PNG.sync.write(p);
}
const DARK: [number, number, number] = [22, 24, 29];
const LIGHT: [number, number, number] = [230, 228, 224];

describe("kit snapshot comparison", () => {
  const base = (): string => {
    const d = mkdtempSync(join(tmpdir(), "kinetic-snap-"));
    dirs.push(d);
    writeFileSync(join(d, "shot.png"), png([22, 24, 29]));
    return d;
  };

  it("counts a one-unit colour change in one pixel as differing", () => {
    const d = base();
    const r = compareShot("shot", png([22, 24, 29], [22, 24, 30]), d, {
      update: false,
      soft: false,
    });
    expect(r.status).toBe("changed");
    expect(r.differing).toBe(1);
  });

  it("counts a small shift of every pixel (a retheme) as all of them", () => {
    const d = base();
    const r = compareShot("shot", png([26, 25, 23]), d, { update: false, soft: false });
    expect(r.differing).toBe(16);
  });

  it("an update writes the baseline when only colours moved slightly", () => {
    const d = base();
    const next = png([26, 25, 23]);
    expect(compareShot("shot", next, d, { update: true, soft: false }).status).toBe("updated");
    expect(readFileSync(join(d, "shot.png")).equals(next)).toBe(true);
  });

  it("counts a one-unit change on an edge between two colours (where anti-aliasing lives)", () => {
    const d = mkdtempSync(join(tmpdir(), "kinetic-snap-"));
    dirs.push(d);
    writeFileSync(join(d, "shot.png"), edge());
    const r = compareShot("shot", edge([23, 24, 29]), d, { update: false, soft: false });
    expect(r.status).toBe("changed");
    expect(r.differing).toBe(1);
  });

  it("pins the exact options: threshold 0 and anti-aliased pixels counted (#43)", () => {
    expect(MATCH_OPTIONS).toEqual({ threshold: 0, includeAA: true });
  });

  it("counts a one-unit change to a grey edge column between black and white (the golden frames' case, #43)", () => {
    // Black columns 0-1, a grey edge in column 2, white columns 3-4: pixelmatch classes the grey
    // pixel as anti-aliased, so with includeAA false this change would be missed.
    const bgw = (spot?: number): Buffer => {
      const p = new PNG({ width: 5, height: 5 });
      for (let i = 0; i < 25; i++) {
        const [x, y] = [i % 5, Math.floor(i / 5)];
        const v = x < 2 ? 0 : x > 2 ? 255 : spot !== undefined && y === 2 ? spot : 128;
        p.data.set([v, v, v, 255], i * 4);
      }
      return PNG.sync.write(p);
    };
    const d = mkdtempSync(join(tmpdir(), "kinetic-snap-"));
    dirs.push(d);
    writeFileSync(join(d, "shot.png"), bgw());
    const r = compareShot("shot", bgw(129), d, { update: false, soft: false });
    expect(r.status).toBe("changed");
    expect(r.differing).toBe(1);
  });

  it("the same pixels match", () => {
    const d = base();
    expect(compareShot("shot", png([22, 24, 29]), d, { update: false, soft: false }).status).toBe(
      "match",
    );
  });
});

describe("a failing shot is kept under its own name", () => {
  it("writes the actual image and the diff with a timestamp, so a later run can't overwrite them", () => {
    const d = mkdtempSync(join(tmpdir(), "kinetic-snap-"));
    dirs.push(d);
    writeFileSync(join(d, "shot.png"), png([22, 24, 29]));
    const r = compareShot("shot", png([22, 24, 29], [255, 0, 0]), d, {
      update: false,
      soft: false,
    });
    expect(r.status).toBe("changed");
    const out = join(d, "out");
    const first = keepFailedShot(r, out, new Date("2026-12-03T10:20:30.456Z"));
    const second = keepFailedShot(r, out, new Date("2026-12-03T10:20:31.000Z"));
    // a name without ':' (Windows), ending .png; the diff ends .diff.png (both gitignored)
    expect(first).toEqual([
      join(out, "shot.failed-2026-12-03T10-20-30-456Z.png"),
      join(out, "shot.failed-2026-12-03T10-20-30-456Z.diff.png"),
    ]);
    expect(second[0]).not.toBe(first[0]);
    expect(readdirSync(out).sort()).toEqual([
      "shot.failed-2026-12-03T10-20-30-456Z.diff.png",
      "shot.failed-2026-12-03T10-20-30-456Z.png",
      "shot.failed-2026-12-03T10-20-31-000Z.diff.png",
      "shot.failed-2026-12-03T10-20-31-000Z.png",
    ]);
    expect(readFileSync(first[0] ?? "")).toEqual(r.actual);
  });
});
