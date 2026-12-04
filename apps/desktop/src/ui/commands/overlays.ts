/**
 * Which command overlay is open: the palette, the shortcut list, the settings or the quick value
 * box (one at a time, so none stacks on another).
 */
import { useSyncExternalStore } from "react";
import type { Tab } from "../../shared/settings/types.js";
import { closeHeld } from "../look/kit/close-guard.js";
import type { Text } from "../look/kit/text.js";

export type Overlay = "palette" | "shortcuts" | "settings" | "value" | null;

/**
 * What the quick value box was asked for while the overlay is "value": the kind of value, the
 * asking command's title and what to do with the value entered. Filled only by `requestValue`
 * (`apps/desktop/src/ui/values/`), which checks `apply`'s value type against the kind.
 */
export interface ValueBox {
  readonly kindId: string;
  readonly title: Text<"menu" | "title">;
  apply(value: unknown): void;
}

let current: Overlay = null;
let valueBox: ValueBox | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const notify = () => {
  for (const l of listeners) l();
};

/** Opens an overlay (null: closes the open one). The value box opens only through `openValueBox`. */
export function setOverlay(o: Exclude<Overlay, "value">): void {
  if (o === current) return;
  // an open question holds its overlay: Escape, the X, a click outside and Ctrl+, all end here
  if (current !== null && closeHeld()) return;
  current = o;
  valueBox = null;
  notify();
}
export function toggleOverlay(o: Exclude<Overlay, null | "value">): void {
  setOverlay(current === o ? null : o);
}
/** The open overlay, outside React. */
export function getOverlay(): Overlay {
  return current;
}
export function useOverlay(): Overlay {
  return useSyncExternalStore(subscribe, () => current);
}

/** Opens the quick value box with `box` in place of whatever overlay is open; asked again while
    it is open, the new request replaces the old one (never a second box). */
export function openValueBox(box: ValueBox): void {
  current = "value";
  valueBox = box;
  notify();
}
/** The quick value box's request, or null when the box is not open. */
export function getValueBox(): ValueBox | null {
  return valueBox;
}
export function useValueBox(): ValueBox | null {
  return useSyncExternalStore(subscribe, getValueBox);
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
