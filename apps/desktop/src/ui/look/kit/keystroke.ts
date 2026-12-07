/**
 * The rest of a keystroke stays where it started. A key acts in three events: keydown, keypress
 * (Enter on a focused button clicks it) and keyup (Space on a focused button clicks it), and a
 * held key repeats its keydown. Something that opens on the keydown (the palette running its
 * highlighted command on Enter, a shortcut) moves the focus before the rest arrive; they would
 * then act on whatever the new overlay focused first: Enter on Settings' Done closed Settings the
 * moment the palette opened it.
 *
 * The direct guard is where the key is handled: a handler that acts on a keydown cancels it
 * (`preventDefault`), and a cancelled keydown sends no keypress (TextField's `onEnter`, NumberField's
 * Enter, the command registry's shortcuts, InlineNumber). This module is the backstop for the rest: auto-repeats,
 * a keyup's default, and openers that don't cancel. `endHeldKeystrokes()` drops the rest of every
 * keystroke under way at that moment (its keypress and repeats, and its keyup's default), so only
 * a new press acts in the new place. Dialog calls it when it opens and when it closes, a Menu
 * item when it is chosen, InlineNumber when it opens.
 * A keypress with no `code` (some synthetic input) can't be matched to its key; one is dropped as a
 * last resort, but nothing relies on it now that the openers cancel their keydowns.
 */

import { mainWindow } from "./host-window.js";

/** The keys each window has seen go down and not up yet, by `code` (the key's place, the same in
    all three events). A window's own: its blur clears only its keys. */
const heldSets = new Set<Set<string>>();
const tracked = new WeakSet<object>();
/**
 * The keys whose rest is dropped, until each one's keyup (or a new press of it): a keystroke's,
 * not a window's, so its rest is dropped in whichever window it lands (a command that moved the
 * focus to another window, review T2).
 */
const ending = new Set<string>();
/**
 * A keypress with no `code` (some synthetic input) can't be matched to its key: only the first one
 * after `endHeldKeystrokes()` is dropped, and only within the same task (before the next keydown
 * or keyup, too).
 */
let codelessPending = false;
/** Modifiers act only with another key: theirs is never dropped (a drag may watch Shift's keyup). */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "OS"]);

/**
 * Starts tracking on `win` (capture listeners, so they run before anything else). Idempotent.
 * A keyup or a repeat in a window that never saw its key go down (the focus moved there mid-
 * keystroke) is the rest of a keystroke that began elsewhere: its default is dropped, so Space
 * let go over a button there clicks nothing.
 */
export function trackKeystrokes(win: Window): void {
  if (tracked.has(win)) return;
  tracked.add(win);
  const held = new Set<string>();
  heldSets.add(held);
  const drop = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  win.addEventListener(
    "keydown",
    (e) => {
      codelessPending = false;
      const modifier = MODIFIERS.has(e.key);
      if (e.repeat && !modifier && !held.has(e.code)) return drop(e);
      if (ending.has(e.code)) {
        if (e.repeat) return drop(e);
        // a new press (its keyup was missed): it acts
        ending.delete(e.code);
      }
      if (!modifier) held.add(e.code);
    },
    true,
  );
  win.addEventListener(
    "keypress",
    (e) => {
      if (e.code === "") {
        if (!codelessPending) return;
        codelessPending = false;
        drop(e);
      } else if (ending.has(e.code)) drop(e);
    },
    true,
  );
  win.addEventListener(
    "keyup",
    (e) => {
      codelessPending = false;
      const saw = held.delete(e.code);
      // its default (Space clicks a focused button) is dropped; listeners still hear the key go up
      if (ending.delete(e.code) || (!saw && !MODIFIERS.has(e.key))) e.preventDefault();
    },
    true,
  );
  // keys let go while the window was away send no keyup here
  win.addEventListener("blur", () => {
    held.clear();
    codelessPending = false;
  });
  // a window that is gone holds nothing
  win.addEventListener("pagehide", () => heldSets.delete(held));
}

/** Drops the rest of every keystroke under way: its keypress, its repeats, its keyup's default. */
export function endHeldKeystrokes(): void {
  let any = false;
  for (const held of heldSets)
    for (const code of held) {
      ending.add(code);
      any = true;
    }
  if (!any) return;
  codelessPending = true;
  setTimeout(() => {
    codelessPending = false;
  }, 0);
}

// the main window's own; WindowFrame starts it in each extra window
if (typeof window !== "undefined" && "addEventListener" in mainWindow())
  trackKeystrokes(mainWindow());
