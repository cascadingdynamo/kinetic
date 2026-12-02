/**
 * The kit snapshot comparison is exact: one pixel off by one colour unit is a difference, so a
 * retheme can't pass as "match", and `--update` writes the new baseline.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it } from "vitest";
import { compareShot } from "../integration/snapshot-report.js";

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

  it("the same pixels match", () => {
    const d = base();
    expect(compareShot("shot", png([22, 24, 29]), d, { update: false, soft: false }).status).toBe(
      "match",
    );
  });
});
