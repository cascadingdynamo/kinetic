/**
 * The main window's least size (#78, U3): main sets it (`MAIN_MIN`, main/window-host.ts, scaled by
 * Interface Size), and at that page area nothing of the shell is past the window's edge: every
 * dock group, the menu bar's titles and the status bar's items are inside it, and the page does
 * not scroll. Below about 780 px the shell's bars used to make the dock wider than the window.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { MAIN_MIN } from "../../src/main/window-host.js";
import { type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";

let a: AppHarness;
beforeAll(async () => {
  a = await launchApp({ size: [1400, 900], folder: EXAMPLE_PROJECT });
  await a.whenSettled();
});
afterAll(async () => {
  await a?.quit("cleanup");
});

/** What is past the window's right or bottom edge, by name. */
const OUTSIDE = `(() => { const out = [];
  const check = (name, e) => { const r = e.getBoundingClientRect();
    if (r.width > 0 && (r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)) out.push(name); };
  for (const g of document.querySelectorAll('[data-dock] .dv-groupview')) check('group ' + (g.querySelector('.k-tab')?.dataset.panel ?? '?'), g);
  for (const b of document.querySelectorAll('.k-menubar button')) check('menu ' + (b.textContent ?? '').trim(), b);
  for (const s of document.querySelectorAll('.k-status-slot')) check('status ' + (s.dataset.statusSlot ?? '?'), s);
  const se = document.scrollingElement;
  if (se.scrollWidth > innerWidth || se.scrollHeight > innerHeight) out.push('page scrolls ' + se.scrollWidth + 'x' + se.scrollHeight);
  return out; })()`;

it("main sets the main window's least size at Interface Size", async () => {
  const zoom = await a.zoom();
  const [w, h] = await a.minimumSize();
  // never past the display's work area, which a small runner screen may cap it to
  expect(w).toBeGreaterThan(0);
  expect(w).toBeLessThanOrEqual(Math.round(MAIN_MIN.width * zoom));
  expect(h).toBeLessThanOrEqual(Math.round(MAIN_MIN.height * zoom));
  // where the screen has room (its CSS px are DIPs over the zoom), the minimum is the whole page area at that zoom
  const screen = (await a.ui("[screen.availWidth, screen.availHeight]")) as [number, number];
  if (screen[0] >= MAIN_MIN.width) expect(w).toBe(Math.round(MAIN_MIN.width * zoom));
  if (screen[1] >= MAIN_MIN.height) expect(h).toBe(Math.round(MAIN_MIN.height * zoom));
});

it("at that page area every group, menu title and status item is inside the window", async () => {
  await a.emulateViewport(MAIN_MIN.width, MAIN_MIN.height);
  await a.whenSettled();
  expect(await a.ui("[innerWidth, innerHeight]")).toEqual([MAIN_MIN.width, MAIN_MIN.height]);
  expect(await a.ui(OUTSIDE)).toEqual([]);
});
