/**
 * Settings' window kind and its one window's key (`single`), apart from `window.ts` so the view
 * and its controls can name their window without importing the window that mounts them.
 */
import { runInWindow } from "../window-scope.js";

export const SETTINGS_WINDOW = "settings";

/** Runs `fn` as an action of Settings' window (a control's change, a reset, a menu item, the
    footer's Undo): what it says goes to Settings' footer, its questions ask there (review I1). A
    click is not a key press, so nothing else marks where it ran. */
export function inSettings<T>(fn: () => T): T {
  return runInWindow(SETTINGS_WINDOW, fn);
}
