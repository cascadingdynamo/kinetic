/** Which command overlay is open: the palette, the shortcut list, the settings or the restart
    prompt (one at a time). */
import { useSyncExternalStore } from "react";
import type { Tab } from "../../shared/settings/types.js";
import { closeHeld } from "../look/kit/close-guard.js";

export type Overlay = "palette" | "shortcuts" | "settings" | "restart" | null;

let current: Overlay = null;
const listeners = new Set<() => void>();

export function setOverlay(o: Overlay): void {
  if (o === current) return;
  // an open question holds its overlay: Escape, the X, a click outside and Ctrl+, all end here
  if (current !== null && closeHeld()) return;
  current = o;
  for (const l of listeners) l();
}
/** The overlay open now. */
export function getOverlay(): Overlay {
  return current;
}
export function toggleOverlay(o: Exclude<Overlay, null>): void {
  setOverlay(current === o ? null : o);
}
export function useOverlay(): Overlay {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Where Settings opens: a tab, and a setting whose row gets the focus (its section shown). */
export interface SettingsTarget {
  tab?: Tab;
  settingId?: string;
}
let settingsTarget: SettingsTarget = {};
/**
 * Opens Settings. `target.settingId` shows that setting's section, with the focus in its control
 * ("Open settings" on the editor warning lands in Editor Command); `target.tab` picks App or
 * Project. Without one, it opens on the App tab's first section.
 */
export function openSettings(target: SettingsTarget = {}): void {
  settingsTarget = target;
  setOverlay("settings");
}
/** Where the Settings dialog was last asked to open (read when it opens). */
export function getSettingsTarget(): SettingsTarget {
  return settingsTarget;
}
