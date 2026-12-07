/**
 * Golden frames: renders frames of examples/hello-short and compares them to reference PNGs in
 * test/golden/. Which set, and how exact, is planFrame in golden-compare.ts:
 * 1. The committed set test/golden/<platform>, exactly, on the machine its machine.txt names.
 * 2. Else this machine's own set test/golden/<platform>-local (gitignored), exactly.
 * 3. Else the committed set with the cross-machine tolerance, and one line on making an own set.
 * `UPDATE_GOLDEN=1` writes only the own set. `UPDATE_GOLDEN_COMMITTED=1` rewrites the committed
 * set and its machine.txt (then look at the frames and commit them). A comparison never writes a
 * reference. In CI (the CI variable is set) the set is test/golden/<platform>-ci, with the
 * tolerance; while it does not exist the comparison is skipped and logged (the frames are still
 * rendered and must have no problems or clip errors). See docs/guide/rendering.md, Tests.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import { type Driver, startDriver } from "./electron-harness.js";
import { fixtureWithFont } from "./fixture-with-font.js";
import { compareFrame, GOLDEN_SALT, localSetHint, planFrame, stampFile } from "./golden-compare.js";
import { machineId } from "./machine-id.js";

const here = dirname(fileURLToPath(import.meta.url));
const example = EXAMPLE_SOURCE;
const root = join(here, "..", "golden");
const FRAMES = [0, 45, 200, 420];
/** A v2 project: a hidden track and a disabled clip must leave only the red badge. */
const flagsExample = join(here, "..", "fixtures", "v2-flags");
/**
 * Modifiers (top row, then bottom): 5 a Shadow with keyframed x, over a square whose Shadow and
 * Blur are off; 15 a Blur, same square; 25 a Caption with a Shadow; 35 a Shadow then Blur stack,
 * over a turned and scaled square with a Shadow; 45 a Blur on a rect larger than the frame (no
 * faded edge); 55 a Shadow on a square half above the frame (its off-frame half still casts).
 * The fixture uses the shared test font.
 */
const modifiersExample = fixtureWithFont("modifiers");
const machine = machineId(GOLDEN_SALT);
const stampPath = stampFile(root, process.platform);
const stamp = existsSync(stampPath) ? readFileSync(stampPath, "utf8").trim() : undefined;
/** Local references are exact, so a new GPU driver, font or machine fails as well as a code change. */
const REWRITE_LOCAL =
  ". If main fails the same way here and the frames look right, this machine's rendering changed: rewrite its own references with UPDATE_GOLDEN=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts (docs/guide/rendering.md, Tests)";
const REWRITE_COMMITTED =
  ". If the change is intended (or main fails the same way here: this machine's rendering changed), rewrite the committed references with UPDATE_GOLDEN_COMMITTED=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts, look at them and commit them (docs/guide/rendering.md, Tests)";

let d: Driver;
let hinted = false;
beforeAll(async () => {
  d = await startDriver();
});
afterAll(async () => {
  await d?.quit();
  modifiersExample.dispose();
});

const write = (file: string, bytes: Buffer) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};

const SETS = [
  { name: "hello-short", dir: example, frames: FRAMES },
  { name: "v2-flags", dir: flagsExample, frames: [10] },
  { name: "modifiers", dir: modifiersExample.dir, frames: [5, 15, 25, 35, 45, 55] },
];
for (const set of SETS) {
  describe(`${set.name} golden frames`, () => {
    for (const frame of set.frames) {
      it(`frame ${frame} matches its golden`, async (ctx) => {
        const r = await d.call<{ png: string; problems: unknown[]; clipErrors: unknown[] }>({
          cmd: "render",
          dir: set.dir,
          frame,
        });
        expect(r.problems).toEqual([]);
        expect(r.clipErrors).toEqual([]);
        const bytes = Buffer.from(r.png, "base64");
        const plan = planFrame(
          root,
          process.platform,
          `${set.name}-${frame}.png`,
          process.env,
          existsSync,
          machine,
          stamp,
        );
        switch (plan.kind) {
          case "skip":
            console.warn(plan.why);
            ctx.skip(plan.why);
            return;
          case "write":
            write(plan.file, bytes);
            if (plan.stamp) write(plan.stamp, Buffer.from(`${machine}\n`));
            return;
          case "create":
            write(plan.file, bytes);
            throw new Error(`golden created, review and commit it: ${plan.file}`);
        }
        if (plan.from === "other" && !process.env.CI && !hinted) {
          hinted = true;
          // Straight to stderr: vitest hides the console output of a test that passes.
          writeSync(2, `${localSetHint(root, process.platform)}\n`);
        }
        const actual = PNG.sync.read(bytes);
        const expected = PNG.sync.read(readFileSync(plan.file));
        expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
        const cmp = compareFrame(actual, expected, plan.tolerance);
        if (!cmp.ok) {
          const out = plan.file.replace(/\.png$/, ".diff.png");
          writeFileSync(out, PNG.sync.write(cmp.diff));
          const how = process.env.CI
            ? ""
            : plan.from === "committed"
              ? REWRITE_COMMITTED
              : REWRITE_LOCAL;
          throw new Error(
            `frame ${frame}: ${cmp.differing} pixels (${(cmp.ratio * 100).toFixed(3)} %) differ from ${plan.file} (max ${plan.tolerance.maxDiffRatio * 100} %); diff image: ${out}${how}`,
          );
        }
      });
    }
  });
}
