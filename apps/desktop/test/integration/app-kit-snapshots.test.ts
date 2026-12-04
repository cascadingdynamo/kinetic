/**
 * Pixel snapshots of the kit showcase (#kit): every kit primitive on one page, at rest and with
 * keyboard focus on Play. Baselines live in test/kit-snapshots/<platform>/ (<platform>-ci/ when the
 * CI variable is set). Exact pixels are valid only on the machine and setup that made them, so a
 * shot is compared only where its baseline was made: locally the folder's machine.txt must name
 * this machine (a one-way hash, see machineId), in CI the -ci folder must exist. Anywhere else the
 * comparison is skipped with a notice (and a line in the GitHub step summary); the images still go
 * into the report. Only `npm run kit:snapshots -- --update` writes baselines, never a plain run.
 *
 * Deterministic by construction: reduced motion on, fonts loaded, no running animations, the
 * caret hidden, the mouse parked outside the window, and every wait is on a condition.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  tabInto,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { machineId } from "./machine-id.js";
import {
  compareShot,
  keepFailedShot,
  MATCH_OPTIONS,
  type ShotResult,
  stampAfterUpdate,
  writeReport,
} from "./snapshot-report.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "kit-snapshots");
const inCi = Boolean(process.env.CI);
const baselines = join(root, inCi ? `${process.platform}-ci` : process.platform);
const update = Boolean(process.env.UPDATE_KIT_SNAPSHOTS);
const stampFile = join(baselines, "machine.txt");
/** The salt of this machine's hash in machine.txt (machine-id.ts). */
const KIT_SALT = "kinetic-kit-snapshots";

/** Why the shots are not compared on this run, or "" when they are. */
function skipReason(): string {
  if (update) return "";
  if (inCi)
    return existsSync(baselines)
      ? ""
      : `kit snapshots NOT compared in CI: seed ${process.platform}-ci from the kit-snapshots artifact (docs/guide/look.md)`;
  const stamp = existsSync(stampFile) ? readFileSync(stampFile, "utf8").trim() : "";
  if (!stamp)
    return `kit snapshots not compared: no ${process.platform} baselines from this machine (npm run kit:snapshots -- --update makes local ones; do not commit them)`;
  if (stamp !== machineId(KIT_SALT))
    return `kit snapshots not compared: the ${process.platform} baselines come from another machine (npm run kit:snapshots -- --update makes local ones; do not commit them)`;
  return "";
}
const skip = skipReason();
const soft = skip !== "";
const reportFile = join(root, "out", "kit-snapshots.html");

/** Tall enough that the whole showcase (it scrolls at 800) is on screen at once. */
const SIZE: [number, number] = [1280, 1600];

const results: ShotResult[] = [];
/** Every shot the baselines hold: `--update` stamps machine.txt only once all of them are written. */
const SHOTS = ["kit-rest", "kit-focus", "kit-confirm"];
/** Did any test fail? Then `--update` leaves machine.txt as it was (a failed beforeAll runs no shot). */
let failed = false;
let app: AppHarness;
let userDataDir: string;

/** Waits until the page is still: fonts loaded, two frames painted, nothing animating. */
async function settle(): Promise<void> {
  await app.ui(
    `(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`,
  );
  await vi.waitFor(async () => expect(await app.ui("document.getAnimations().length")).toBe(0), {
    timeout: INPUT_WAIT_MS,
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
    { timeout: INPUT_WAIT_MS, interval: 20 },
  );
}

/** The texts in the app's own toast stack (not the showcase's inline Toast demo). */
const APP_TOASTS =
  "[...document.querySelectorAll('.k-toasts:not(.k-toasts--inline) .k-toast-text')].map((t) => t.textContent)";
/**
 * The app's toast stack as the baselines have it: the Compact layout hint (it has actions, so it
 * stays) and nothing else. A timed toast the app raises near the shot (a watcher's "project
 * reloaded" on the shared example project, a late notice) would cover part of the page.
 */
const ONLY_COMPACT_TOAST = `(() => { const t = ${APP_TOASTS}; return t.length === 1 && t[0] === "The Compact layout fits this window better"; })()`;

async function shot(name: string, ctx: { skip: (why: string) => never }): Promise<Buffer> {
  await app.waitFor(ONLY_COMPACT_TOAST, {
    label: "the toast stack holds only the Compact layout hint",
  });
  await settle();
  const png = await app.capture();
  const result = compareShot(name, png, baselines, { update, soft });
  results.push(result);
  mkdirSync(join(root, "out"), { recursive: true });
  writeFileSync(join(root, "out", `${name}.actual.png`), png);
  if (result.status === "skipped") {
    const why = `${name}: ${skip || `no baseline ${name}.png (npm run kit:snapshots -- --update)`}`;
    console.warn(why);
    ctx.skip(why);
  }
  if (result.status === "changed") {
    // kept under its own name: the next run rewrites <name>.actual.png and the report
    const kept = keepFailedShot(result, join(root, "out"));
    throw new Error(
      `${name}: ${result.differing} pixels differ; report: ${reportFile}; kept: ${kept.join(", ")}`,
    );
  }
  return png;
}

beforeAll(async () => {
  userDataDir = newProfileDir();
  app = await launchApp({ folder: EXAMPLE_PROJECT, size: SIZE, userDataDir });
  await app.reducedMotion(true);
  await app.ui("location.hash = '#kit'");
  await vi.waitFor(
    async () => expect(await app.ui("!!document.querySelector('.k-kit')")).toBe(true),
    { timeout: INPUT_WAIT_MS },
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

beforeEach(({ onTestFailed }) => {
  onTestFailed(() => {
    failed = true;
  });
});

afterAll(async () => {
  // the report is written whatever happened, so a failure can be looked at
  if (results.length) writeReport(results, reportFile);
  if (update && !inCi && stampAfterUpdate(results, SHOTS, failed))
    writeFileSync(stampFile, `${machineId(KIT_SALT)}\n`);
  else if (update && !inCi)
    console.warn("kit snapshots: machine.txt not stamped: a shot failed or did not run");
  const skipped = results.filter((r) => r.status === "skipped").map((r) => r.name);
  if (skipped.length && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `> [!WARNING]\n> ${skip || "kit snapshots not compared"} (skipped: ${skipped.join(", ")})\n`,
    );
  await app?.quit();
  removeTestDir(userDataDir);
});

describe("kit snapshots", () => {
  it("kit-rest matches its baseline", async (ctx) => {
    await shot("kit-rest", ctx);
  });

  it("a toast the app raises just before a shot is waited out, not captured", async (ctx) => {
    await app.ui(
      `window.__kineticPreview.store.getState().toast("A toast raised before the shot", "info")`,
    );
    await app.waitFor(`${APP_TOASTS}.includes("A toast raised before the shot")`, {
      label: "the stray toast is up",
    });
    await shot("kit-rest", ctx);
  });

  it("the status bar shows the pinned test version, not the built one", async () => {
    // launchApp pins KINETIC_TEST_APP_VERSION, so a release (a new git tag) cannot move the shots;
    // a stray value in the caller's environment must not win over the helper's pin
    expect(await app.ui("document.querySelector('.k-statusbar')?.textContent")).toContain(
      "Kinetic 0.0.0-test",
    );
  });

  it("two captures in a row are identical", async () => {
    await settle();
    const first = await app.capture();
    await new Promise((r) => setTimeout(r, 500)); // the point of the test: time passing
    await settle();
    const second = await app.capture();
    const { differing } = compareShotInMemory(first, second);
    expect(differing).toBe(0);
  });

  it("kit-focus matches its baseline", async (ctx) => {
    // the tab order up to the showcase is pinned: each menu bar title (one stop each), then Play
    const titles = (await app.ui("document.querySelectorAll('.k-menubar-btn').length")) as number;
    const { presses, first } = await tabInto(app, ".k-kit");
    expect(first).toMatch(/\bk-menubar-btn\b/);
    expect(titles).toBeGreaterThan(0);
    expect(presses).toBe(titles + 1);
    expect(await app.ui("document.activeElement?.getAttribute('aria-label')")).toBe("Play");
    await settledRect("[role=tooltip]");
    await shot("kit-focus", ctx);
  });

  it("kit-confirm matches its baseline", async (ctx) => {
    // the ConfirmDialog section sits below the first 1600 pixels: scroll it to the top, with
    // nothing focused (the focus ring and tooltip of the shot before are gone)
    await app.ui(`(() => {
      document.activeElement?.blur();
      document.querySelector('[aria-label="ConfirmDialog"]')?.scrollIntoView({ block: "start" });
      return true;
    })()`);
    await settledRect('[aria-label="ConfirmDialog"]');
    await shot("kit-confirm", ctx);
  });
});

function compareShotInMemory(a: Buffer, b: Buffer): { differing: number } {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) return { differing: Infinity };
  return {
    differing: pixelmatch(x.data, y.data, undefined, x.width, x.height, MATCH_OPTIONS),
  };
}
