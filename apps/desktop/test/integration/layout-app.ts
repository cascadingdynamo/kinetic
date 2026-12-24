/**
 * What the dock's tests (app-layout-*.test.ts) share. Each test starts an app of its own, so a
 * file is one topic and the CI shards can put the files in different places (issue #179). Set
 * KINETIC_LOOK_SHOTS=<folder> to save screenshots of the Edit preset and of the open tab menu.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  press,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { layoutSettled } from "./layout-settled.js";
import { openMenu } from "./menu-bar.js";

export const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup");
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const until = (a: AppHarness, js: string) => a.waitFor(js);
const shots = process.env.KINETIC_LOOK_SHOTS;
/**
 * Every toast the page has raised: a notice shown at launch can time out (TOAST_MS) before the
 * launch's first-frame wait is over, so launch notices are read here, not on the screen.
 */
export const RAISED = "window.__kineticTest.toasts()";
export async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}
export const tmpUserData = () => {
  const d = newProfileDir();
  dirs.push(d);
  return d;
};

export type Rect = { x: number; y: number; w: number; h: number };
export const L = "window.__kineticLayout";
export const READY = `!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`;
/** The rect of the group holding panel `id` (null when it is not shown). */
export const groupRect = (id: string) =>
  `(() => { const t = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]');
     const g = t && t.closest('.dv-groupview'); if (!g) return null;
     const r = g.getBoundingClientRect(); if (!r.width) return null;
     return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
export const tabSelector = (id: string) => `[data-dock] .k-tab[data-panel="${id}"]`;
export const OPEN = `${L}.openPanels().slice().sort()`;
/** The id of the group holding panel `id`, from the serialized layout. */
export const GROUP_OF = (id: string) =>
  `(() => { const find = (n) => n.type === "leaf" ? (n.data.views.includes("${id}") ? n.data.id : null)
     : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
export const off = (a: Rect, b: Rect) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));
/** Panel `id`'s group rect once the slide is over (`whenSettled`: no slide waiting or running,
    no animation). */
export async function settledRect(a: AppHarness, id: string): Promise<Rect> {
  await a.whenSettled();
  const r = await layoutSettled(a, `[data-dock] .dv-groupview:has(.k-tab[data-panel="${id}"])`);
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

export const barLabels = async (a: AppHarness, title: string) =>
  (await openMenu(a, title)).map((i) => i.label);
export async function menuLabels(a: AppHarness): Promise<string[]> {
  return (await a.ui(
    // the label, not the check an on/off item (Window's Full Screen) draws
    "[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(b => b.querySelector('.k-menu-label').textContent)",
  )) as string[];
}
export async function clickMenuItem(a: AppHarness, label: string) {
  const ok = await a.ui(
    `(() => { const b = [...document.querySelectorAll('[role=menu] [role^=menuitem]')]
       .find(b => b.querySelector('.k-menu-label').textContent === ${JSON.stringify(label)});
       if (!b || b.getAttribute('aria-disabled') === 'true') return false; b.click(); return true; })()`,
  );
  expect(ok, `menu item "${label}"`).toBe(true);
}
export async function rightClickTab(a: AppHarness, id: string) {
  await clickOn(a, tabSelector(id), { button: "right" });
  await until(a, "!!document.querySelector('[role=menu]')");
}
export const presets = (a: AppHarness) =>
  a.ui(
    `window.kinetic.settings.all().then(s => s.user["kinetic.layout.presets"] ?? [])`,
  ) as Promise<unknown[]>;
/** Moves the keyboard to a menu item: arrows down to it. */
export async function focusByKeys(a: AppHarness, label: string) {
  const at = "document.activeElement?.closest('[role=menuitem]')?.firstChild?.textContent";
  for (let i = 0; i < 24 && (await a.ui(at)) !== label; i++) {
    const was = await a.ui(at);
    press(a, "Down");
    await until(a, `${at} !== ${JSON.stringify(was)}`);
  }
  expect(await a.ui(at), `menu item "${label}"`).toBe(label);
}
/** Picks a menu item with the keyboard: arrows down to it, then Enter. */
export async function chooseByKeys(a: AppHarness, label: string) {
  await focusByKeys(a, label);
  // a button acts on Enter's keypress, which press sends
  press(a, "Enter");
}
/** Clicks a menu item with the mouse, at its centre. */
export async function clickMenuItemWithMouse(a: AppHarness, label: string) {
  await clickOn(a, {
    js: `[...document.querySelectorAll('[role=menu] [role=menuitem]')]
    .find(b => b.firstChild.textContent === ${JSON.stringify(label)})`,
  });
}
export const PLAYING = "window.__kineticPreview.store.getState().playback.playing";
/** The drop with these words in the planner's list for panel `pid` (the menus' words). */
export const DROP = (pid: string, label: string) =>
  `${L}.targets(${JSON.stringify(pid)}).find((t) => t.label === ${JSON.stringify(label)}).drop`;
/** Panel `pid` as the last tab of group `group`. */
export const LAST_TAB = (pid: string, group: string) =>
  `${L}.targets(${JSON.stringify(pid)}).filter((t) => t.drop.k === "tab" && t.drop.group === ${JSON.stringify(group)}).at(-1).drop`;
/** The slot the overlay drew (its planned box, `data-rect`), or null. */
export const SLOT = `(() => { const e = document.querySelector('.k-drag-overlay .k-drag-slot');
  if (!e) return null; const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })()`;
/** The drop's result sentence, in the overlay's polite live region. */
export const SAID = `document.querySelector('.k-drag-layer [role=status]')?.textContent ?? ''`;

/** The window sizes the app-layout-*.test.ts files run every test at. */
export const SIZES = [
  [1280, 800],
  [2259, 1271],
] as const;

/** Starts the app with the example project at one window size; `relaunch` keeps its profile. */
export function launchDock(width: number, height: number) {
  const start = async (userDataDir?: string) => {
    const a = await launchApp({
      folder: EXAMPLE_PROJECT,
      size: [width, height],
      ...(userDataDir ? { userDataDir } : {}),
    });
    apps.push(a);
    await until(a, READY);
    return a;
  };
  const relaunch = async (a: AppHarness) => {
    const dir = a.userDataDir;
    apps.splice(apps.indexOf(a), 1);
    await a.quit();
    return start(dir);
  };
  return { start, relaunch };
}
