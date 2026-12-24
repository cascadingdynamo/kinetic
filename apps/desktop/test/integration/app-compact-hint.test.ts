/**
 * The Compact layout suggestion in the real window: held while the start screen is up (nothing
 * there would change), shown once when a project is open and the dock is on screen, gone with
 * the project, and not asked again in the same run.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { groupOf } from "../../src/ui/layout/dock-tree.js";
import { presetTree } from "../../src/ui/layout/presets.js";
import { type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { chooseMenuItem } from "./menu-bar.js";
import { browseWait } from "./snapshot-timing.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup");
  for (const d of dirs.splice(0)) removeTestDir(d);
});
const profile = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-compact-"));
  dirs.push(d);
  return d;
};
const launch = async (o: Parameters<typeof launchApp>[0]) => {
  const a = await launchApp(o);
  apps.push(a);
  return a;
};

const START = "!!document.querySelector('[data-start-screen]')";
const HINT = "This window is under 1,400 px wide; Compact fits it";
/** On screen now / ever raised on this page (a toast can time out before the test looks). */
const SHOWN = `[...document.querySelectorAll('.k-toasts .k-toast-text')].filter(t => t.textContent === ${JSON.stringify(HINT)}).length`;
const RAISED = `window.__kineticTest.toasts().filter(t => t === ${JSON.stringify(HINT)}).length`;
/** The panels with a tab in the dock, and those in Live Checks' group. */
const TABS = `[...document.querySelectorAll('[data-dock] .k-tab')].map((x) => x.dataset.panel)`;
const STACKED = `[...(document.querySelector('[data-dock] .k-tab[data-panel="checks"]')
  ?.closest('.dv-groupview').querySelectorAll('.k-tab') ?? [])].map((x) => x.dataset.panel)`;

async function closeProject(a: AppHarness) {
  await chooseMenuItem(a, "File", "Close Project");
  // the close waits for the opening copy
  await a.waitFor(START, browseWait("the project closed"));
}
const openRecent = (a: AppHarness) =>
  a.ui("document.querySelector('.k-start-recent-item').click(), 0");
const clickToastButton = (a: AppHarness, label: string) =>
  a.ui(
    `[...document.querySelectorAll('.k-toasts .k-toast button')].find(b => b.textContent === ${JSON.stringify(label)}).click(), 0`,
  );

/** The suggestion code is watching (it starts once the saved state is read). */
const ARMED = "window.__kineticCompactHint?.armed === true";

/** A profile whose last run closed its project: the next launch starts on the start screen
    with the example in Recent. It runs at the size the test then launches at: the window
    comes back at its saved size, which wins over the size a launch asks for. */
async function primed(size: [number, number]): Promise<string> {
  const userDataDir = profile();
  const a = await launch({ size, userDataDir, folder: EXAMPLE_PROJECT });
  await a.waitFor(`!${START}`);
  // Close waits for the opening copy. Give that work its own wait before timing the menu action.
  await a.snapshotsTaken();
  await closeProject(a);
  await a.quit();
  apps.splice(apps.indexOf(a), 1);
  return userDataDir;
}

describe("the Compact layout suggestion", () => {
  it("is not shown on the start screen; it shows once the project is open, and Use Compact applies", async () => {
    const userDataDir = await primed([1280, 800]);
    const a = await launch({ size: [1280, 800], userDataDir });
    await a.waitFor(`${START} && !!document.querySelector('.k-start-recent-item') && ${ARMED}`);
    // narrow enough to suggest Compact, so the silence is the start screen's doing
    await a.waitFor("window.innerWidth < 1400");
    await a.settle();
    expect(await a.ui(RAISED)).toBe(0);
    await openRecent(a);
    await a.waitFor(`!${START} && ${SHOWN} === 1`);
    expect(await a.ui(RAISED)).toBe(1);
    // Edit, which holds the same panels as Compact, in other groups
    const compact = presetTree("Compact", (await a.ui(TABS)) as string[]);
    const stacked = compact && groupOf(compact, "checks")?.tabs;
    expect(stacked).toContain("inspector");
    expect(await a.ui(STACKED)).not.toEqual(stacked);
    await clickToastButton(a, "Use Compact");
    await a.waitFor(`${SHOWN} === 0`);
    await a.settle();
    expect(await a.ui(STACKED)).toEqual(stacked);
  });

  it("a resize on the start screen asks nothing; the open project then gets the one suggestion", async (ctx) => {
    const userDataDir = await primed([1500, 900]);
    const a = await launch({ size: [1500, 900], userDataDir });
    await a.waitFor(`${START} && !!document.querySelector('.k-start-recent-item') && ${ARMED}`);
    // The test starts wide, then narrows. A screen too small for a wide window (a small CI
    // display clamps it) cannot make the wide state, so the case is skipped there, not weakened.
    const screenWidth = (await a.ui("screen.availWidth")) as number;
    if (screenWidth < 1400)
      ctx.skip(`the screen is ${screenWidth}px wide, too small for a window above 1400px`);
    expect(await a.ui("window.innerWidth >= 1400")).toBe(true);
    await a.resize(1200, 800);
    await a.waitFor("window.innerWidth < 1400");
    await a.settle();
    expect(await a.ui(RAISED)).toBe(0);
    await openRecent(a);
    await a.waitFor(`!${START} && ${SHOWN} === 1`);
    expect(await a.ui(RAISED)).toBe(1);
  });

  it("closing the project takes the suggestion away, and reopening in the same run does not ask again", async () => {
    const a = await launch({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await a.waitFor(`!${START} && ${SHOWN} === 1`);
    await closeProject(a);
    await a.waitFor(`${SHOWN} === 0`);
    await openRecent(a);
    await a.waitFor(`!${START}`);
    await a.settle();
    expect(await a.ui(SHOWN)).toBe(0);
    expect(await a.ui(RAISED)).toBe(1);
  });

  it("Don't Ask Again is kept for the next run", async () => {
    const userDataDir = profile();
    let a = await launch({ size: [1280, 800], userDataDir, folder: EXAMPLE_PROJECT });
    await a.waitFor(`!${START} && ${SHOWN} === 1`);
    await clickToastButton(a, "Don't Ask Again");
    await a.waitFor(`${SHOWN} === 0`);
    await a.quit();
    apps.splice(apps.indexOf(a), 1);
    a = await launch({ size: [1280, 800], userDataDir, folder: EXAMPLE_PROJECT });
    await a.waitFor(`!${START} && ${ARMED}`);
    await a.settle();
    expect(await a.ui(RAISED)).toBe(0);
  });
});
