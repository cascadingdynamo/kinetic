/**
 * Which command overlay is open (one at a time, so none stacks on another): one of those
 * registered in the overlay registry (`overlay-registry.ts`: the palette, the shortcut list,
 * Settings). The palette is in one of two stages: its list, or asking for a value in place
 * (`openPaletteAsk`, filled by `requestValue` in `apps/desktop/src/ui/values/`).
 */
import { useSyncExternalStore } from "react";
import type { Tab } from "../../shared/settings/types.js";
import { closeHeld } from "../look/kit/close-guard.js";
import type { Text } from "../look/kit/text.js";
import { isOverlay, type OverlayId, subscribeOverlays } from "./overlay-registry.js";

/** The open overlay's id, or null. The ids are those overlays declare (`OverlayIds`). */
export type Overlay = OverlayId | null;

/** One value an ask takes: its kind, and what to do with the value entered. `requestValue`
    checks `apply`'s value type against the kind. */
export interface AskValue {
  readonly kindId: string;
  apply(v: unknown): void;
}

/**
 * What the palette asks for in its ask stage: the asking command's title and its values, with
 * the one being asked (`at`). Every ask today takes one value (`values.length === 1`, `at: 0`);
 * a list leaves room for a later two-value command (a loop range) without a new stage.
 */
export interface AskRequest {
  readonly title: Text<"menu" | "title">;
  readonly values: readonly AskValue[];
  readonly at: number;
}

/** The palette's list as it was when one of its rows ran: its query and highlighted row. */
export interface PaletteListPlace {
  readonly query: string;
  readonly index: number;
}

/**
 * The palette's stage. In `ask`, `back` is the list it came from (Back returns there), or null
 * when it opened straight into the ask (G with no palette open, an agent's request). In `list`,
 * `at` is the query and highlighted row it opens with: the list an ask came from, after Back;
 * null for a fresh list (empty query, first row).
 */
export type PaletteStage =
  | { readonly stage: "list"; readonly at: PaletteListPlace | null }
  | { readonly stage: "ask"; readonly ask: AskRequest; readonly back: PaletteListPlace | null };

const LIST: PaletteStage = { stage: "list", at: null };
let current: Overlay = null;
let stage: PaletteStage = LIST;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const notify = () => {
  for (const l of listeners) l();
};
// an overlay removed while open (an extension stopped, a test's dispose) is closed
subscribeOverlays(() => {
  if (current === null || isOverlay(current)) return;
  current = null;
  stage = LIST;
  notify();
});

/** Opens an overlay (null: closes the open one). The palette opens in its list stage; it asks
    only through `openPaletteAsk`. An id no overlay registered throws (as an unknown command
    does): the caller asked for something that does not exist. */
export function setOverlay(o: Overlay): void {
  if (o !== null && !isOverlay(o)) throw new Error(`No overlay "${o}"`);
  if (o === current) return;
  // an open question holds its overlay: Escape, the X, a click outside and Ctrl+, all end here
  if (current !== null && closeHeld()) return;
  current = o;
  stage = LIST;
  notify();
}
export function toggleOverlay(o: Exclude<Overlay, null>): void {
  setOverlay(current === o ? null : o);
}
/** The open overlay, outside React. */
export function getOverlay(): Overlay {
  return current;
}
export function useOverlay(): Overlay {
  const get = () => current;
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * Opens the palette in its ask stage with `ask`, in place of whatever overlay is open (its list
 * included: never a second sheet); asked again while it asks, the new request replaces the old.
 * False, and nothing opens, while an open question holds the overlay that is open.
 */
export function openPaletteAsk(ask: AskRequest, back: PaletteListPlace | null): boolean {
  if (!isOverlay("palette")) throw new Error('No overlay "palette"');
  // an open question holds its overlay (as in `setOverlay`): nothing asks in its place
  if (current !== null && current !== "palette" && closeHeld()) return false;
  current = "palette";
  stage = { stage: "ask", ask, back };
  notify();
  return true;
}
/**
 * Back from the ask stage (Backspace on its empty field, a click on its chip): the list it came
 * from, as it was, or a fresh list when it opened straight into the ask. Nothing while it lists.
 */
export function paletteBack(): void {
  if (current !== "palette" || stage.stage !== "ask") return;
  stage = { stage: "list", at: stage.back };
  notify();
}
/** The palette's stage (a fresh list while the palette is closed), outside React. */
export function getPaletteStage(): PaletteStage {
  return current === "palette" ? stage : LIST;
}
export function usePaletteStage(): PaletteStage {
  return useSyncExternalStore(subscribe, getPaletteStage);
}

let listPlace: PaletteListPlace | null = null;
/**
 * Runs `run` (a row of the palette's list) with the list's place known to it: a command that asks
 * in its synchronous part gets it as its ask's `back`. Returns what `run` returns.
 */
export function runFromPaletteList<T>(place: PaletteListPlace, run: () => T): T {
  const prev = listPlace;
  listPlace = place;
  try {
    return run();
  } finally {
    listPlace = prev;
  }
}
/** The palette list's place while one of its rows runs (`runFromPaletteList`), else null. */
export function getPaletteListPlace(): PaletteListPlace | null {
  return listPlace;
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
