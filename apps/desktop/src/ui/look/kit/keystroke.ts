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

/** The keys held now, by `code` (the key's place, the same in all three events). */
const held = new Set<string>();
/** The keys whose rest is dropped, until each one's keyup. */
const ending = new Set<string>();
/**
 * A keypress with no `code` (some synthetic input) can't be matched to its key: only the first one
 * after `endHeldKeystrokes()` is dropped, and only within the same task (before the next keydown
 * or keyup, too).
 */
let codelessPending = false;
const tracked = new WeakSet<object>();
/** Modifiers act only with another key: theirs is never dropped (a drag may watch Shift's keyup). */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "OS"]);

/** Starts tracking on `win` (capture listeners, so they run before anything else). Idempotent. */
export function trackKeystrokes(win: Window): void {
  if (tracked.has(win)) return;
  tracked.add(win);
  const drop = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  win.addEventListener(
    "keydown",
    (e) => {
      codelessPending = false;
      if (ending.has(e.code)) {
        if (e.repeat) return drop(e);
        // a new press (its keyup was missed): it acts
        ending.delete(e.code);
      }
      if (!MODIFIERS.has(e.key)) held.add(e.code);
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
      held.delete(e.code);
      // its default (Space clicks a focused button) is dropped; listeners still hear the key go up
      if (ending.delete(e.code)) e.preventDefault();
    },
    true,
  );
  // keys let go while the window was away send no keyup here
  win.addEventListener("blur", () => {
    held.clear();
    ending.clear();
    codelessPending = false;
  });
}

/** Drops the rest of every keystroke under way: its keypress, its repeats, its keyup's default. */
export function endHeldKeystrokes(): void {
  for (const code of held) ending.add(code);
  if (held.size === 0) return;
  codelessPending = true;
  setTimeout(() => {
    codelessPending = false;
  }, 0);
}

// the main window's own; WindowFrame starts it in each extra window
if (typeof window !== "undefined" && "addEventListener" in mainWindow())
  trackKeystrokes(mainWindow());
