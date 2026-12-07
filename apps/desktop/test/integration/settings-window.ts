/**
 * Settings' own window (plan Task 6, #120) as the integration tests drive it: open it from main
 * (Ctrl+, or "Open Settings" on a setting), get its driver, size it. One place for every file
 * that opens Settings.
 */
import { vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  INPUT_WAIT_MS,
  press,
  type WindowDriver,
} from "./app-harness.js";

/** Settings' window is open (read in main). */
export const SETTINGS_OPEN = 'window.__kineticWindows.keys().includes("settings")';
/** Settings' window is closed (read in main). */
export const SETTINGS_CLOSED = `!${SETTINGS_OPEN}`;
/** Settings is drawn (read in Settings' window). */
export const SETTINGS_SHOWN = "!!document.querySelector('[data-settings]')";

/** Waits for Settings' window to be open and drawn, its animations done (unless `animations`
    is false: a test that reads the cue on a setting while it runs); returns its driver. */
export async function settingsWindow(
  a: AppHarness,
  o: { animations?: false } = {},
): Promise<WindowDriver> {
  await a.waitFor(SETTINGS_OPEN, { label: "Settings' window open" });
  // open is done once it has the focus: the system gives a new window the focus when it maps it,
  // later than the open under load (review M9), and keys and focus reads before then go wrong
  await a.waitFor('window.__kineticWindows.current() === "settings"', {
    label: "Settings' window has the focus",
  });
  const s = a.win("settings");
  await s.waitFor(SETTINGS_SHOWN, { label: "Settings drawn" });
  if (o.animations !== false)
    await s.waitFor(ANIMATIONS_DONE, { label: "Settings' open animation finished" });
  return s;
}

/** Opens Settings with Ctrl+, in main. */
export async function openSettingsWindow(a: AppHarness): Promise<WindowDriver> {
  press(a, ",", ["control"]);
  return await settingsWindow(a);
}

/** Opens Settings on setting `id` (no id: as Ctrl+, does), as "Open Settings" on it does. */
export async function openSettingsOn(a: AppHarness, id?: string): Promise<WindowDriver> {
  const target = id === undefined ? "{}" : `{ settingId: ${JSON.stringify(id)} }`;
  await a.ui(`(window.__kineticTest.openSettings(${target}), 0)`);
  return await settingsWindow(a);
}

/** Gives Settings' page area this size (the window grows by the frame the system draws, if any),
    its place kept, and waits until its page has drawn at it.
    Throws when the window manager gave another size (a display too small, say): a layout check
    at a size it never got would pass without testing anything (review M3). */
export async function sizeSettings(s: WindowDriver, width: number, height: number) {
  const got = await s.setContentSize({ width, height });
  if (got.width !== width || got.height !== height)
    throw new Error(
      `sizeSettings: asked for ${width}×${height}, the window manager gave ${got.width}×${got.height}`,
    );
  await s.settle();
}

/** Settings' minimum page area (settings/window.ts): its window is never smaller than this at
    Interface Size 100%, and the window's minimum scales with the size (review I6). */
export const SETTINGS_MIN = { width: 560, height: 420 } as const;

/** Waits until Settings' window has grown to its minimum at Interface Size `zoom` (a window
    smaller than that grows when the size goes up: the window manager applies it after the
    zoom), and its page has drawn at the new size. */
export async function grownToMinimum(s: WindowDriver, zoom: number): Promise<void> {
  const w = Math.round(SETTINGS_MIN.width * zoom);
  const h = Math.round(SETTINGS_MIN.height * zoom);
  const grown = async () => {
    const b = await s.bounds();
    if (b.width < w || b.height < h)
      throw new Error(`Settings' window ${b.width}×${b.height}, not yet ${w}×${h}`);
  };
  await vi.waitFor(grown, { timeout: INPUT_WAIT_MS });
  await s.settle();
}

/** True when nothing in Settings sticks out sideways (no cut-off control, no side scroll). */
export const NO_OVERFLOW = `(() => {
  const d = document.querySelector('[data-settings]');
  const pane = d.querySelector('.k-settings-pane');
  if (pane.scrollWidth > pane.clientWidth) return 'pane scrolls sideways';
  const box = pane.getBoundingClientRect();
  for (const e of pane.querySelectorAll('.k-settings-row > *')) {
    const b = e.getBoundingClientRect();
    if (b.right > box.right + 0.5 || b.left < box.left - 0.5) return 'outside: ' + e.className;
  }
  // no text runs out of its box unclipped (a cut title ends in an ellipsis instead)
  for (const e of pane.querySelectorAll('*'))
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible')
      return 'text overflows: ' + e.className;
  return 'ok';
})()`;
