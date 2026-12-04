/**
 * The rest of a keystroke stays where it started. A key acts in three events: keydown, keypress
 * (Enter on a focused button clicks it) and keyup (Space on a focused button clicks it), and a
 * held key repeats its keydown. Something that opens on the keydown (the palette running its
 * highlighted command on Enter, a shortcut) moves the focus before the rest arrive; they would
 * then act on whatever the new overlay focused first: Enter on Settings' Done closed Settings the
 * moment the palette opened it. `endHeldKeystrokes()` drops the rest of every keystroke under way
 * at that moment (its keypress and repeats, and its keyup's default), so only a new press acts in the new place.
 * Dialog calls it when it opens.
 */

/** The keys held now, by `code` (the key's place, the same in all three events). */
const held = new Set<string>();
/** The keys whose rest is dropped, until each one's keyup. */
const ending = new Set<string>();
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
      if (ending.has(e.code) || (e.code === "" && ending.size > 0)) drop(e);
    },
    true,
  );
  win.addEventListener(
    "keyup",
    (e) => {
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
  });
}

/** Drops the rest of every keystroke under way: its keypress, its repeats, its keyup's default. */
export function endHeldKeystrokes(): void {
  for (const code of held) ending.add(code);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function")
  trackKeystrokes(window);
