/**
 * The close guard: while a question (`confirm`, `confirmEdit`) is open, whatever opened it cannot
 * close: an overlay (Settings: Escape, its X, a click outside and Ctrl+, all end in
 * `setOverlay(null)`), a panel (its close button or close command) or the window itself (the
 * OS's close). The question registers a hold; whoever is about to close asks
 * `closeHeld()` first and stops if it is true. A held close never cancels or answers the question:
 * it brings the question forward (the focus goes to it), with no animation.
 *
 * The same hold is the app's modality: while a question is open nothing else in the app is usable
 * (`modalOpen()`: the shortcut handler and the other global key listeners stand down; the native
 * modal dialog already blocks the pointer and the focus behind it). One place for every window:
 * a hold remembers the window it was opened in (`heldIn()`), and every other window is blocked
 * behind it (a scrim, its content inert: `shell/BlockedScrim.tsx`).
 *
 * Built once here, not by each caller: `confirm` registers its hold itself, and the shell tells
 * main while a hold is open (`onHeldChange`) so main holds the window's close too and sends the
 * page back a "close blocked" (`closeHeld()` again).
 */
import { MAIN_WINDOW, uiWindowKey, windowKindOf } from "../../window-scope.js";

interface Hold {
  focus: () => void;
  /** The window it was opened in. */
  in: string;
  /** Main holds the window's own close too (a question's hold); false for a hold that must never
      trap the window (see `holdClose`). */
  window: boolean;
}
const holds: Hold[] = [];
const watchers = new Set<(held: boolean) => void>();
const holdListeners = new Set<() => void>();
const holdsChanged = () => {
  for (const l of [...holdListeners]) l();
};
const windowHolds = () => holds.filter((h) => h.window).length;

/**
 * Registers a hold: `focus` brings its question forward (its window too). Returns the release. A hold covers the
 * app's overlays, panels and shortcuts, and the window's own close too unless `window: false`:
 * a hold on work whose end is not in the page's hands (a create waiting on main) must not be able
 * to cancel the window's close and the quit for ever when main never answers; the close then runs
 * the one ending as usual.
 */
export function holdClose(
  focus: () => void,
  o: { window?: boolean; in?: string } = {},
): () => void {
  const hold: Hold = { focus, in: o.in ?? uiWindowKey(), window: o.window !== false };
  const before = windowHolds();
  holds.push(hold);
  if (before === 0 && hold.window) for (const w of watchers) w(true);
  holdsChanged();
  return () => {
    const i = holds.indexOf(hold);
    if (i < 0) return;
    holds.splice(i, 1);
    if (hold.window && windowHolds() === 0) for (const w of watchers) w(false);
    holdsChanged();
  };
}

/** The window the newest hold was opened in (`holdClose`'s `in`, else the window current then);
    main when that window is no longer open (review F4: nothing would draw it); undefined while
    nothing holds. Every other window is blocked behind it. */
export function heldIn(): string | undefined {
  const at = holds.at(-1)?.in;
  if (at === undefined || at === MAIN_WINDOW) return at;
  return windowKindOf(at) === undefined ? MAIN_WINDOW : at;
}

/** Calls `l` whenever a hold opens or ends (the blocked windows' scrims follow it). */
export function subscribeHolds(l: () => void): () => void {
  holdListeners.add(l);
  return () => {
    holdListeners.delete(l);
  };
}

/** True while a question is open: the caller must not close. The question is brought forward. */
export function closeHeld(): boolean {
  const top = holds.at(-1);
  if (!top) return false;
  top.focus();
  return true;
}

/** True while a question is open: every shortcut and global key does nothing. */
export function modalOpen(): boolean {
  return holds.length > 0;
}

/** Calls `fn` when the first hold on the window's close opens (true) and the last one ends (false). */
export function onHeldChange(fn: (held: boolean) => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
