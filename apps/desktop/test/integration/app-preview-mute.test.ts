/**
 * The Preview's mute button in the real window: pressed by pointer and keyboard, kept over a
 * restart, moving nothing, and taking no other control's place in the least window or at 200%.
 * What it does to the sound: app-preview-sound.test.ts. Set KINETIC_SHOTS_DIR to an existing folder
 * to save mute-<size>-<layout>-<off|on>.png.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { MAIN_MIN } from "../../src/main/window-host.js";
import { BUILT_IN_PRESETS } from "../../src/ui/layout/presets.js";
import {
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  press,
  tabInto,
} from "./app-harness.js";
import { dismissCompact } from "./compact-suggestion.js";
import { verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";
import { clearShot } from "./timeline-window.js";

const SHOTS = process.env.KINETIC_SHOTS_DIR;
const MUTE = "[data-transport=mute]";
const T = "window.__kineticTest";

let app: AppHarness | undefined;
let profile: string | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  if (profile) removeTestDir(profile);
  profile = undefined;
});

async function open(size: [number, number]): Promise<AppHarness> {
  profile ??= newProfileDir();
  const a = await launchApp({ size, folder: EXAMPLE_PROJECT, userDataDir: profile });
  app = a;
  await a.waitFor(`!!document.querySelector('${MUTE}')`, { label: "the Preview's controls" });
  await a.whenSettled();
  await dismissCompact(a);
  return a;
}
const pressed = (a: AppHarness, on: boolean) =>
  a.waitFor(`document.querySelector('${MUTE}').getAttribute('aria-pressed') === '${on}'`, {
    label: on ? "muted" : "not muted",
  });
const command = (a: AppHarness) => a.ui(`${T}.api.runCommand("playback.mute").then(() => 0)`);

async function shot(a: AppHarness, name: string): Promise<void> {
  if (!SHOTS) return;
  await clearShot(a);
  writeFileSync(join(SHOTS, `mute-${name}.png`), await a.capture());
}

/** Each control that shows, by name, with its place; without More's count, and Export's word
    and icon as one. */
const SHOWN = `Object.fromEntries([...document.querySelectorAll('[data-transport-bar] button')]
  .filter((b) => b.checkVisibility({ visibilityProperty: true }))
  .map((b) => { const r = b.getBoundingClientRect();
    return [b.matches('.k-morebtn') ? 'More' : b.closest('[data-export]') ? 'Export' : b.getAttribute('aria-label') ?? b.textContent, [r.x, r.y, r.width]]; }))`;
const shown = (a: AppHarness) => a.ui(SHOWN) as Promise<Record<string, number[]>>;

/** More's mark while muted: over its corner, clear of the chevron that still says it is a menu,
    whole in the window, and in the colour of a button that is on. */
const MARK = `(() => {
  const more = document.querySelector('[data-transport-bar] .k-morebtn');
  const state = more.querySelector('.k-morebtn-state');
  const mark = state.getBoundingClientRect();
  const arrow = more.querySelector('.k-badge path').getBoundingClientRect();
  const on = document.createElement('i'); on.style.color = 'var(--k-accent)'; more.append(on);
  const accent = getComputedStyle(on).color; on.remove();
  return { chevron: arrow.width > 0, clear: mark.top >= arrow.bottom, inside: mark.right <= innerWidth && mark.bottom <= innerHeight,
    size: Math.round(state.querySelector('svg').getBoundingClientRect().width),
    on: getComputedStyle(state).color === accent }; })()`;
const MARKED = { chevron: true, clear: true, inside: true, size: 12, on: true };

it("is pressed by pointer and keyboard, moves nothing and is kept over a restart", async () => {
  let a = await open([1440, 900]);
  // a smaller screen (Windows CI) shrinks the window, and Mute is then in More
  await verifyEditingSize(a, [1440, 900]);
  await a.whenSettled();
  await pressed(a, false);
  const before = await shown(a);
  expect(Object.keys(before)).toContain("Mute Preview Sound");
  await shot(a, "1440x900-off");
  await clickOn(a, MUTE);
  await pressed(a, true);
  await a.settle();
  expect(await shown(a)).toEqual(before);
  await shot(a, "1440x900-on");
  await tabInto(a, MUTE);
  // reached by keyboard, Space presses it and doesn't play
  press(a, "Space");
  await pressed(a, false);
  expect(await a.ui("window.__kineticPreview.store.getState().playback.playing")).toBe(false);
  await command(a);
  await pressed(a, true);
  await a.whenSettled();
  await a.quit();
  a = await open([1440, 900]);
  await pressed(a, true);
  expect(await a.errors()).toEqual([]);
});

/** At the current size, in each layout: what shows, with and without Mute, and that being muted is
    seen. */
async function everyLayout(a: AppHarness, size: string): Promise<void> {
  for (const name of BUILT_IN_PRESETS) {
    await a.ui(`window.__kineticLayout.applyPreset('${name}')`);
    await a.whenSettled();
    // as it would be without the button: it then needs no room but its gap
    await a.ui(`(() => { const s = document.createElement('style'); s.id = 'no-mute';
      s.textContent = '${MUTE} { display: none !important }'; document.head.append(s); return 0; })()`);
    await a.settle();
    const without = Object.keys(await shown(a));
    await a.ui("document.getElementById('no-mute').remove(), 0");
    await a.settle();
    const off = await shown(a);
    console.info(`${size} ${name}: ${Object.keys(off).join(", ")}`);
    // the jumps to either end may give way where there is room neither for Mute nor for More
    const kept = without.filter((n) => n !== "Go to Start" && n !== "Go to End");
    expect.soft(Object.keys(off), `${size} ${name}`).toEqual(expect.arrayContaining(kept));
    await shot(a, `${size}-${name}-off`);
    await command(a);
    await pressed(a, true);
    await a.settle();
    expect.soft(await shown(a), `${size} ${name}, muted`).toEqual(off);
    const seen = off["Mute Preview Sound"]
      ? "true"
      : `document.querySelector('[data-transport-bar] .k-morebtn').getAttribute('aria-label').endsWith('Muted')`;
    expect.soft(await a.ui(seen), `${size} ${name}: seen to be muted`).toBe(true);
    if (!off["Mute Preview Sound"])
      expect.soft(await a.ui(MARK), `${size} ${name}: More's mark`).toEqual(MARKED);
    await shot(a, `${size}-${name}-on`);
    await command(a);
    await pressed(a, false);
  }
}

it("takes no tool's place in the least window, and shows there that it is muted (#378)", async () => {
  const a = await open([1440, 900]);
  await a.emulateViewport(MAIN_MIN.width, MAIN_MIN.height);
  await a.whenSettled();
  expect(await a.ui("[innerWidth, innerHeight]")).toEqual([MAIN_MIN.width, MAIN_MIN.height]);
  await everyLayout(a, "least");
});

it("holds at 200% Interface Size", async () => {
  const a = await open([1440, 900]);
  // the window may grow to its scaled minimum, so the page's own ratio says when the zoom is in
  const base = (await a.ui("window.devicePixelRatio")) as number;
  await a.ui(`${T}.settings.setValue("kinetic.appearance.uiScale", 2).then(() => 0)`);
  await a.waitFor(`Math.abs(window.devicePixelRatio / ${base} - 2) < 0.05`, {
    label: "the 200% zoom",
  });
  await a.whenSettled();
  await everyLayout(a, "200pct");
});
