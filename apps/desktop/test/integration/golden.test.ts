/**
 * Golden frames: renders frames of examples/hello-short and compares them to the reference PNGs in
 * test/golden/<platform>/. A missing reference is written and the test fails so a person reviews
 * it. To accept intentional changes: UPDATE_GOLDEN=1 npm run test:integration (then look at them).
 *
 * The references in test/golden/linux were made on the owner's machine (SteamOS); font rasterizing
 * and GPU differ on CI runners. In CI (the CI variable is set) frames are compared against
 * test/golden/<platform>-ci instead; while that folder does not exist the comparison is skipped
 * and logged (the frames are still rendered and must have no problems or clip errors).
 *
 * Local references are compared exactly (golden-compare.ts, EXACT): one pixel one colour unit off
 * fails. Only the CI set keeps a small tolerance (CROSS_MACHINE), see docs/guide/rendering.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Driver, startDriver } from "./electron-harness.js";
import { CROSS_MACHINE, compareFrame, EXACT } from "./golden-compare.js";

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..", "..", "..", "..", "examples", "hello-short");
const inCi = Boolean(process.env.CI);
const goldenDir = join(here, "..", "golden", inCi ? `${process.platform}-ci` : process.platform);
/** CI without CI-specific references: render and check, but do not compare. */
const softInCi = inCi && !existsSync(goldenDir) && !process.env.UPDATE_GOLDEN;
const FRAMES = [0, 45, 200, 420];
const tolerance = inCi ? CROSS_MACHINE : EXACT;
/** Local references are exact, so a new GPU driver, font or machine fails as well as a code change. */
const REGENERATE =
  ". If main fails the same way here and the frames look right, the machine changed: rewrite the references with UPDATE_GOLDEN=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts (docs/guide/rendering.md, Tests)";

let d: Driver;
beforeAll(async () => {
  d = await startDriver();
});
afterAll(async () => {
  await d?.quit();
});

describe("hello-short golden frames", () => {
  for (const frame of FRAMES) {
    it(`frame ${frame} matches its golden`, async (ctx) => {
      const r = await d.call<{ png: string; problems: unknown[]; clipErrors: unknown[] }>({
        cmd: "render",
        dir: example,
        frame,
      });
      expect(r.problems).toEqual([]);
      expect(r.clipErrors).toEqual([]);
      const bytes = Buffer.from(r.png, "base64");
      if (softInCi) {
        const why = `golden comparison skipped for frame ${frame}: no CI references in ${goldenDir} (references in test/golden/${process.platform} are from a local machine)`;
        console.warn(why);
        ctx.skip(why);
      }
      const file = join(goldenDir, `hello-short-${frame}.png`);
      if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
        const created = !existsSync(file);
        mkdirSync(goldenDir, { recursive: true });
        writeFileSync(file, bytes);
        if (created) throw new Error(`golden created, review and commit it: ${file}`);
        return;
      }
      const actual = PNG.sync.read(bytes);
      const expected = PNG.sync.read(readFileSync(file));
      expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
      const cmp = compareFrame(actual, expected, tolerance);
      if (!cmp.ok) {
        const out = join(goldenDir, `hello-short-${frame}.diff.png`);
        writeFileSync(out, PNG.sync.write(cmp.diff));
        throw new Error(
          `frame ${frame}: ${cmp.differing} pixels (${(cmp.ratio * 100).toFixed(3)} %) differ (max ${tolerance.maxDiffRatio * 100} %); diff image: ${out}${inCi ? "" : REGENERATE}`,
        );
      }
    });
  }
});
