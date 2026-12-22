/**
 * The main window's least size (#78). Main sets it (`MAIN_MIN`, main/window-host.ts, scaled by
 * Interface Size), and at that page area nothing of the shell is past the window's edge: every
 * dock group, the menu bar's titles and the status bar's items are inside it, and the page does
 * not scroll. The Preview's controls, Export among them, stay inside their bar. In the status bar no item, the version included, runs past its own side's end into
 * the other side's.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { MAIN_MIN } from "../../src/main/window-host.js";
import { BUILT_IN_PRESETS } from "../../src/ui/layout/presets.js";
import { type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";
import { MENU_ROW } from "./menu-bar.js";

let a: AppHarness;
beforeAll(async () => {
  a = await launchApp({ size: [1400, 900], folder: EXAMPLE_PROJECT });
  await a.whenSettled();
});
afterAll(async () => {
  await a?.quit("cleanup");
});

/** What is missing or past a window edge, by name. */
const OUTSIDE = `(() => { const out = [];
  const check = (selector, name) => {
    const visible = [...document.querySelectorAll(selector)].filter(e => e.getBoundingClientRect().width > 0);
    if (!visible.length) out.push('missing ' + selector);
    for (const e of visible) {
      const r = e.getBoundingClientRect();
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
        out.push(name(e));
    }
  };
  check('[data-dock] .dv-groupview', g => 'group ' + (g.querySelector('.k-tab')?.dataset.panel ?? '?'));
  ${MENU_ROW ? "check('.k-menubar button', b => 'menu ' + (b.textContent ?? '').trim());" : "// a Mac's menus are in the system's menu bar"}
  check('.k-status-slot', s => 'status ' + (s.dataset.statusSlot ?? '?'));
  for (const e of document.querySelectorAll('.k-statusbar .k-status-item')) {
    const r = e.getBoundingClientRect();
    const side = e.closest('.k-statusbar-left, .k-statusbar-right').getBoundingClientRect();
    if (r.left < side.left - 0.5 || r.right > Math.min(side.right, innerWidth) + 0.5)
      out.push('status item ' + (e.textContent || (e.closest('[data-status]')?.dataset.status ?? '?')));
  }
  const row = document.querySelector('[data-transport-bar]')?.getBoundingClientRect();
  if (row) for (const b of document.querySelectorAll('[data-transport-bar] button')) {
    const r = b.getBoundingClientRect();
    if (b.checkVisibility({ visibilityProperty: true }) && (r.left < row.left - 0.5 || r.right > row.right + 0.5))
      out.push('preview control ' + b.getAttribute('aria-label'));
  }
  const se = document.scrollingElement;
  if (se.scrollWidth > innerWidth || se.scrollHeight > innerHeight) out.push('page scrolls ' + se.scrollWidth + 'x' + se.scrollHeight);
  return out; })()`;

it("main sets the main window's least size at Interface Size", async () => {
  const zoom = await a.zoom();
  const [w, h] = await a.minimumSize();
  // never past the display's work area, which a small runner screen may cap it to
  expect(w).toBeGreaterThan(0);
  expect(h).toBeGreaterThan(0);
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
  for (const name of BUILT_IN_PRESETS) {
    expect(await a.ui(`window.__kineticLayout.applyPreset('${name}')`)).toBe(true);
    await a.whenSettled();
    expect(await a.ui(OUTSIDE), name).toEqual([]);
  }
});
