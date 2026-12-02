/**
 * Golden frames: renders frames of examples/hello-short and compares them to reference PNGs in
 * test/golden/. Which set, and how exact, is planFrame in golden-compare.ts:
 * - This machine's own set, test/golden/<platform>-local (gitignored), is compared exactly: one
 *   pixel one colour unit off fails. `UPDATE_GOLDEN=1` writes it, and only it.
 * - Without it, the committed set test/golden/<platform> (made on the owner's machine) is compared
 *   with the cross-machine tolerance, so another machine's fonts and GPU don't fail the check.
 *   `UPDATE_GOLDEN_COMMITTED=1` rewrites the committed set (then look at the frames and commit).
 * - With no reference at all, this machine's own set is made and the comparison skipped.
 * - In CI (the CI variable is set) the set is test/golden/<platform>-ci, with the tolerance; while
 *   it does not exist the comparison is skipped and logged (the frames are still rendered and must
 *   have no problems or clip errors). See docs/guide/rendering.md, Tests.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Driver, startDriver } from "./electron-harness.js";
import { compareFrame, localSetHint, planFrame } from "./golden-compare.js";

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..", "..", "..", "..", "examples", "hello-short");
const root = join(here, "..", "golden");
const FRAMES = [0, 45, 200, 420];
/** Local references are exact, so a new GPU driver, font or machine fails as well as a code change. */
const REWRITE_LOCAL =
  ". If main fails the same way here and the frames look right, this machine's rendering changed: rewrite its own references with UPDATE_GOLDEN=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts (docs/guide/rendering.md, Tests)";
const REWRITE_COMMITTED =
  ". If the change is intended, rewrite the committed references with UPDATE_GOLDEN_COMMITTED=1 npm run test:integration -- apps/desktop/test/integration/golden.test.ts, look at them and commit them (docs/guide/rendering.md, Tests)";

let d: Driver;
let hinted = false;
beforeAll(async () => {
  d = await startDriver();
});
afterAll(async () => {
  await d?.quit();
});

const write = (file: string, bytes: Buffer) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};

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
      const plan = planFrame(
        root,
        process.platform,
        `hello-short-${frame}.png`,
        process.env,
        existsSync,
      );
      switch (plan.kind) {
        case "skip":
          console.warn(plan.why);
          ctx.skip(plan.why);
          return;
        case "write":
          for (const f of plan.files) write(f, bytes);
          return;
        case "create":
          write(plan.file, bytes);
          throw new Error(`golden created, review and commit it: ${plan.file}`);
        case "create-local":
          write(plan.file, bytes);
          console.warn(plan.why);
          ctx.skip(plan.why);
          return;
      }
      if (!plan.local && !process.env.CI && !hinted) {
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
        const how = process.env.CI ? "" : plan.local ? REWRITE_LOCAL : REWRITE_COMMITTED;
        throw new Error(
          `frame ${frame}: ${cmp.differing} pixels (${(cmp.ratio * 100).toFixed(3)} %) differ from ${plan.file} (max ${plan.tolerance.maxDiffRatio * 100} %); diff image: ${out}${how}`,
        );
      }
    });
  }
});
