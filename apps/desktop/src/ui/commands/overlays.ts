/** Which command overlay is open: the palette, the shortcut list or the settings (one at a time). */
import { useSyncExternalStore } from "react";
import type { Tab } from "../../shared/settings/types.js";

export type Overlay = "palette" | "shortcuts" | "settings" | null;

let current: Overlay = null;
const listeners = new Set<() => void>();

export function setOverlay(o: Overlay): void {
  if (o === current) return;
  current = o;
  for (const l of listeners) l();
}
export function toggleOverlay(o: Exclude<Overlay, null>): void {
  setOverlay(current === o ? null : o);
}
/** The open overlay, outside React. */
export function getOverlay(): Overlay {
  return current;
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
