/**
 * Which command overlay is open in each app window (one at a time per window, so none stacks on
 * another): one of those registered in the overlay registry (`overlay-registry.ts`: the palette,
 * the shortcut list, Settings). Each window has its own (ADR 0016): `setOverlay` acts in the
 * current window (`window-scope.ts`) unless told which (`in`), and a window's overlay goes when the
 * window closes. The palette is in one of two stages: its list, or asking for a value in place
 * (`openPaletteAsk`, filled by `requestValue` in `apps/desktop/src/ui/values/`).
 */
import { useSyncExternalStore } from "react";
import type { Tab } from "../../shared/settings/types.js";
import { closeHeld } from "../look/kit/close-guard.js";
import type { Text } from "../look/kit/text.js";
import { onWindowClosed, uiWindowKey } from "../window-scope.js";
import { getOverlays, isOverlay, type OverlayId, subscribeOverlays } from "./overlay-registry.js";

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
/** What an overlay does itself for a command, by the command's id. */
export type OverlayActs = Readonly<Record<string, () => void>>;
/** One window's open overlay and palette stage. */
interface Open {
  readonly overlay: Exclude<Overlay, null>;
  readonly stage: PaletteStage;
  holds?: Set<symbol>;
  acts?: OverlayActs;
}
/** The open overlay of each window that has one. */
const open = new Map<string, Open>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const notify = () => {
  for (const l of [...listeners]) l();
};
/** Where an overlay call acts: the window named, else the current one (main while a bare window
    is current: it draws no overlays). */
const where = (o?: { in?: string }) => o?.in ?? uiWindowKey();
// an overlay removed while open (an extension stopped, a test's dispose) is closed everywhere
subscribeOverlays(() => {
  let gone = false;
  for (const [key, o] of [...open])
    if (!isOverlay(o.overlay)) {
      open.delete(key);
      gone = true;
    }
  if (gone) notify();
});
// a window that closed takes its overlay with it
onWindowClosed((key) => {
  if (open.delete(key)) notify();
});

/** Keep an editor's draft mounted until its own Save or Cancel finishes. Unlike a kit question
    this holds only the current overlay, never another window or the app's quit question. */
export function holdOverlay(windowKey: string): () => void {
  const current = open.get(windowKey);
  if (!current) return () => {};
  const token = Symbol();
  current.holds ??= new Set();
  const holds = current.holds;
  holds.add(token);
  return () => holds.delete(token);
}

function held(key: string) {
  const current = open.get(key);
  return current && (closeHeld() || current.holds?.size);
}

/** Opens an overlay in a window (the current one unless `in` names one; null closes its open
    one). The palette opens in its list stage; it asks only through `openPaletteAsk`. An id no
    overlay registered throws (as an unknown command does): the caller asked for something that
    does not exist. */
export function setOverlay(o: Overlay, opts?: { in?: string }): void {
  if (o !== null && !isOverlay(o)) throw new Error(`No overlay "${o}"`);
  const key = where(opts);
  const now = open.get(key)?.overlay ?? null;
  if (o === now) return;
  // an open question holds its overlay: Escape, the X, a click outside and Ctrl+, all end here
  if (held(key)) return;
  if (o === null) open.delete(key);
  else open.set(key, { overlay: o, stage: LIST });
  notify();
}
export function toggleOverlay(o: Exclude<Overlay, null>, opts?: { in?: string }): void {
  setOverlay(getOverlay(where(opts)) === o ? null : o, opts);
}
/** A window's open overlay (the current window's unless named), outside React. */
export function getOverlay(windowKey: string = uiWindowKey()): Overlay {
  return open.get(windowKey)?.overlay ?? null;
}
/** Gives what the open overlay of `windowKey` does for a command's key in place of the command: the
    draft review's picture plays and steps, not the Preview behind it. It ends with the overlay, or
    with the function returned. */
export function setOverlayActs(windowKey: string, acts: OverlayActs): () => void {
  const current = open.get(windowKey);
  if (!current) return () => {};
  current.acts = acts;
  return () => {
    if (current.acts === acts) delete current.acts;
  };
}
/** What the open overlay of `windowKey` does for the command `id`, if it gave something. */
export function overlayAct(windowKey: string, id: string): (() => void) | undefined {
  return open.get(windowKey)?.acts?.[id];
}
/** Whether an overlay open in any window, or in `windowKey`, lets only safe shortcuts run
    (`OverlayDef.noShortcuts`): every window acts on the same project. */
export function shortcutsOff(windowKey?: string): boolean {
  const shown = windowKey === undefined ? [...open.values()] : [open.get(windowKey)];
  return getOverlays().some((o) => o.noShortcuts && shown.some((w) => w?.overlay === o.id));
}
/** The open overlay of the window `windowKey`. */
export function useOverlay(windowKey: string): Overlay {
  const get = () => getOverlay(windowKey);
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * Opens the palette in its ask stage with `ask` in the current window, in place of whatever
 * overlay is open there (its list included: never a second sheet); asked again while it asks,
 * the new request replaces the old. False, and nothing opens, while an open question holds the
 * overlay that is open.
 */
export function openPaletteAsk(ask: AskRequest, back: PaletteListPlace | null): boolean {
  if (!isOverlay("palette")) throw new Error('No overlay "palette"');
  const key = uiWindowKey();
  const now = getOverlay(key);
  // an open question holds its overlay (as in `setOverlay`): nothing asks in its place
  if (now !== "palette" && held(key)) return false;
  open.set(key, { overlay: "palette", stage: { stage: "ask", ask, back } });
  notify();
  return true;
}
/**
 * Back from the ask stage (Backspace on its empty field, a click on its chip): the list it came
 * from, as it was, or a fresh list when it opened straight into the ask. Nothing while it lists.
 */
export function paletteBack(windowKey: string = uiWindowKey()): void {
  const o = open.get(windowKey);
  if (o?.overlay !== "palette" || o.stage.stage !== "ask") return;
  open.set(windowKey, { overlay: "palette", stage: { stage: "list", at: o.stage.back } });
  notify();
}
/** A window's palette stage (a fresh list while its palette is closed), outside React. */
export function getPaletteStage(windowKey: string = uiWindowKey()): PaletteStage {
  const o = open.get(windowKey);
  return o?.overlay === "palette" ? o.stage : LIST;
}
/** The palette stage of the window `windowKey`. */
export function usePaletteStage(windowKey: string): PaletteStage {
  const get = () => getPaletteStage(windowKey);
  return useSyncExternalStore(subscribe, get, get);
}
/** Every window whose palette asks now, with its stage. */
export function paletteAsks(): { windowKey: string; stage: PaletteStage & { stage: "ask" } }[] {
  const out: { windowKey: string; stage: PaletteStage & { stage: "ask" } }[] = [];
  for (const [windowKey, o] of open)
    if (o.overlay === "palette" && o.stage.stage === "ask")
      out.push({ windowKey, stage: o.stage as PaletteStage & { stage: "ask" } });
  return out;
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
/** How many times Settings was asked to open (each is a new target for an open window). */
let settingsAsked = 0;
const targetListeners = new Set<() => void>();
/** Opens Settings' window (settings/window.ts sets it at startup; nothing until then). */
let settingsOpener: () => void = () => {};
/**
 * Opens Settings. `target.settingId` shows that setting's section, with the focus in its control
 * ("Open settings" on the editor warning lands in Editor Command); `target.tab` picks App or
 * Project. Without one, it opens on the App tab's first section. It opens in the main window,
 * whichever window asks (until Settings has its own window, plan Task 6).
 */
export function openSettings(target: SettingsTarget = {}): void {
  settingsTarget = target;
  settingsAsked++;
  for (const l of [...targetListeners]) l();
  settingsOpener();
}
/** Sets what opens Settings' window (settings/window.ts); returns its removal. */
export function setSettingsOpener(open: () => void): () => void {
  settingsOpener = open;
  return () => {
    if (settingsOpener === open) settingsOpener = () => {};
  };
}
/** Calls `fn` on each `openSettings` (an open window goes to the new target); returns the stop. */
export function subscribeSettingsTarget(fn: () => void): () => void {
  targetListeners.add(fn);
  return () => {
    targetListeners.delete(fn);
  };
}
/** How many times Settings was asked to open (a snapshot for `subscribeSettingsTarget`). */
export function settingsAskedCount(): number {
  return settingsAsked;
}
/** Where the Settings dialog was last asked to open (read when it opens). */
export function getSettingsTarget(): SettingsTarget {
  return settingsTarget;
}
