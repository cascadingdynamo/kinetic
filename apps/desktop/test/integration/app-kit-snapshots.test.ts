/**
 * Pixel snapshots of the kit showcase (#kit): every kit primitive on one page, at rest and with
 * keyboard focus on Play. Baselines live in test/kit-snapshots/<platform>/ (<platform>-ci/ when the
 * CI variable is set). Exact pixels are valid only on the machine and setup that made them, so
 * in CI, until a -ci folder exists, the comparison is skipped and logged (the images still go into
 * the report). Update with `npm run kit:snapshots -- --update`, then look at the report.
 *
 * Deterministic by construction: reduced motion on, fonts loaded, no running animations, the
 * caret hidden, the mouse parked outside the window, and every wait is on a condition.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp, tabInto } from "./app-harness.js";
import { compareShot, type ShotResult, writeReport } from "./snapshot-report.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "kit-snapshots");
const inCi = Boolean(process.env.CI);
const baselines = join(root, inCi ? `${process.platform}-ci` : process.platform);
const update = Boolean(process.env.UPDATE_KIT_SNAPSHOTS);
/** CI without CI-specific baselines: capture and report, but do not compare. */
const soft = inCi && !existsSync(baselines) && !update;
const reportFile = join(root, "out", "kit-snapshots.html");

/** Tall enough that the whole showcase (it scrolls at 800) is on screen at once. */
const SIZE: [number, number] = [1280, 1600];

const results: ShotResult[] = [];
let app: AppHarness;
let userDataDir: string;

/** Waits until the page is still: fonts loaded, two frames painted, nothing animating. */
async function settle(): Promise<void> {
  await app.ui(
    `(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`,
  );
  await vi.waitFor(async () => expect(await app.ui("document.getAnimations().length")).toBe(0), {
    timeout: 5000,
    interval: 20,
  });
}

/** Waits until an element stops moving (same rectangle on two frames in a row). */
async function settledRect(selector: string): Promise<void> {
  await vi.waitFor(
    async () =>
      expect(
        await app.ui(`(async () => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el || el.style.visibility === 'hidden') return false;
          const r = () => JSON.stringify(el.getBoundingClientRect());
          const a = r();
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
          return a === r();
        })()`),
      ).toBe(true),
    { timeout: 5000, interval: 20 },
  );
}

async function shot(name: string, ctx: { skip: (why: string) => never }): Promise<Buffer> {
  await settle();
  const png = await app.capture();
  const result = compareShot(name, png, baselines, { update, soft });
  results.push(result);
  mkdirSync(join(root, "out"), { recursive: true });
  writeFileSync(join(root, "out", `${name}.actual.png`), png);
  if (result.status === "skipped") {
    const why = `kit snapshot comparison skipped for ${name}: no CI baselines in ${baselines} (the ones in test/kit-snapshots/${process.platform} come from a local machine)`;
    console.warn(why);
    ctx.skip(why);
  }
  if (result.status === "new" && !update) {
    throw new Error(`snapshot created, review and commit it: ${join(baselines, `${name}.png`)}`);
  }
  if (result.status === "changed") {
    throw new Error(`${name}: ${result.differing} pixels differ; report: ${reportFile}`);
  }
  return png;
}

beforeAll(async () => {
  userDataDir = mkdtempSync(join(tmpdir(), "kinetic-userdata-"));
  app = await launchApp({ folder: EXAMPLE_PROJECT, size: SIZE, userDataDir });
  await app.reducedMotion(true);
  await app.ui("location.hash = '#kit'");
  await vi.waitFor(async () =>
    expect(await app.ui("!!document.querySelector('.k-kit')")).toBe(true),
  );
  await app.ui(`(() => {
    const s = document.createElement('style');
    s.textContent = '* { caret-color: transparent !important; }';
    document.head.append(s);
    return true;
  })()`);
  // park the pointer outside the window so nothing is hovered
  app.input({ type: "mouseMove", x: SIZE[0] + 200, y: SIZE[1] + 200 });
});

afterAll(async () => {
  // the report is written whatever happened, so a failure can be looked at
  if (results.length) writeReport(results, reportFile);
  await app?.quit();
  rmSync(userDataDir, { recursive: true, force: true });
});

describe("kit snapshots", () => {
  it("kit-rest matches its baseline", async (ctx) => {
    await shot("kit-rest", ctx);
  });

  it("two captures in a row are identical", async () => {
    const first = await app.capture();
    await new Promise((r) => setTimeout(r, 500)); // the point of the test: time passing
    await settle();
    const second = await app.capture();
    const { differing } = compareShotInMemory(first, second);
    expect(differing).toBe(0);
  });

  it("kit-focus matches its baseline", async (ctx) => {
    await tabInto(app, ".k-kit");
    await settledRect("[role=tooltip]");
    await shot("kit-focus", ctx);
  });
});

function compareShotInMemory(a: Buffer, b: Buffer): { differing: number } {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) return { differing: Infinity };
  return {
    differing: pixelmatch(x.data, y.data, undefined, x.width, x.height, { threshold: 0.1 }),
  };
}
