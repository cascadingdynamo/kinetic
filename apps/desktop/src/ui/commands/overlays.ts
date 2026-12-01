/** Which command overlay is open: the palette, the shortcut list, the settings or the go-to-frame prompt (one at a time). */
import { useSyncExternalStore } from "react";

export type Overlay = "palette" | "shortcuts" | "goto" | "settings" | null;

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
export function useOverlay(): Overlay {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export type SettingsSection = "size" | "editor";
let settingsSection: SettingsSection = "size";
/** Opens Settings; `section` says where focus starts (the editor command, from "choose an editor"). */
export function openSettings(section: SettingsSection = "size"): void {
  settingsSection = section;
  setOverlay("settings");
}
export function getSettingsSection(): SettingsSection {
  return settingsSection;
}
