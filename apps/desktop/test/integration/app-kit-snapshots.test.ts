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
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp, tabInto } from "./app-harness.js";
import { compareShot, MATCH_OPTIONS, type ShotResult, writeReport } from "./snapshot-report.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "kit-snapshots");
const inCi = Boolean(process.env.CI);
const baselines = join(root, inCi ? `${process.platform}-ci` : process.platform);
const update = Boolean(process.env.UPDATE_KIT_SNAPSHOTS);
const stampFile = join(baselines, "machine.txt");

/**
 * This machine, as a one-way app-specific hash (of /etc/machine-id, or the host name where there
 * is none): it tells "the baselines were made here" without putting anything identifying in git.
 */
function machineId(): string {
  let raw = "";
  try {
    raw = readFileSync("/etc/machine-id", "utf8").trim();
  } catch {}
  return createHash("sha256")
    .update(`kinetic-kit-snapshots:${raw || hostname()}`)
    .digest("hex")
    .slice(0, 16);
}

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
  if (stamp !== machineId())
    return `kit snapshots not compared: the ${process.platform} baselines come from another machine (npm run kit:snapshots -- --update makes local ones; do not commit them)`;
  return "";
}
const skip = skipReason();
const soft = skip !== "";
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
    const why = `${name}: ${skip || `no baseline ${name}.png (npm run kit:snapshots -- --update)`}`;
    console.warn(why);
    ctx.skip(why);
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
  if (update && !inCi && results.length) writeFileSync(stampFile, `${machineId()}\n`);
  const skipped = results.filter((r) => r.status === "skipped").map((r) => r.name);
  if (skipped.length && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `> [!WARNING]\n> ${skip || "kit snapshots not compared"} (skipped: ${skipped.join(", ")})\n`,
    );
  await app?.quit();
  rmSync(userDataDir, { recursive: true, force: true });
});

describe("kit snapshots", () => {
  it("kit-rest matches its baseline", async (ctx) => {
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
});

function compareShotInMemory(a: Buffer, b: Buffer): { differing: number } {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) return { differing: Infinity };
  return {
    differing: pixelmatch(x.data, y.data, undefined, x.width, x.height, MATCH_OPTIONS),
  };
}
