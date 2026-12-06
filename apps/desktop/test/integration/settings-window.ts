/**
 * Settings' own window (plan Task 6, #120) as the integration tests drive it: open it from main
 * (Ctrl+, or "Open Settings" on a setting), get its driver, size it. One place for every file
 * that opens Settings.
 */
import { ANIMATIONS_DONE, type AppHarness, press, type WindowDriver } from "./app-harness.js";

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

/** Gives Settings' window this size, its place kept, and waits until its page has drawn at it. */
export async function sizeSettings(s: WindowDriver, width: number, height: number) {
  await s.setBounds({ ...(await s.bounds()), width, height });
  await s.settle();
}
