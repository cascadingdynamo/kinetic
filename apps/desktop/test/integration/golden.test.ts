/**
 * Golden frames: renders frames of examples/hello-short and compares them to the reference PNGs in
 * test/golden/<platform>/. A missing reference is written and the test fails so a person reviews
 * it. To accept intentional changes: UPDATE_GOLDEN=1 npm run test:integration (then look at them).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Driver, startDriver } from "./electron-harness.js";

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..", "..", "..", "..", "examples", "hello-short");
const goldenDir = join(here, "..", "golden", process.platform);
const FRAMES = [0, 45, 200, 420];
/** Share of pixels allowed to differ (beyond pixelmatch's per-pixel threshold). */
const MAX_DIFF_RATIO = 0.001;

let d: Driver;
beforeAll(async () => {
  d = await startDriver();
});
afterAll(async () => {
  await d?.quit();
});

describe("hello-short golden frames", () => {
  for (const frame of FRAMES) {
    it(`frame ${frame} matches its golden`, async () => {
      const r = await d.call<{ png: string; problems: unknown[]; clipErrors: unknown[] }>({
        cmd: "render",
        dir: example,
        frame,
      });
      expect(r.problems).toEqual([]);
      expect(r.clipErrors).toEqual([]);
      const bytes = Buffer.from(r.png, "base64");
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
      const diff = new PNG({ width: actual.width, height: actual.height });
      const differing = pixelmatch(
        actual.data,
        expected.data,
        diff.data,
        actual.width,
        actual.height,
        { threshold: 0.1 },
      );
      const ratio = differing / (actual.width * actual.height);
      if (ratio > MAX_DIFF_RATIO) {
        const out = join(goldenDir, `hello-short-${frame}.diff.png`);
        writeFileSync(out, PNG.sync.write(diff));
        throw new Error(
          `frame ${frame}: ${(ratio * 100).toFixed(3)} % of pixels differ (max ${MAX_DIFF_RATIO * 100} %); diff image: ${out}`,
        );
      }
    });
  }
});
