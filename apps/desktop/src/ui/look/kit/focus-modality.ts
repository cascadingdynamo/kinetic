/**
 * How the user last gave input, and how each element got its focus: by keyboard (a key that is
 * not only a modifier) or by pointer. One tracker for the app: the shortcut handler uses it so
 * Space and Enter go to a control only when the keyboard put the focus there (after a mouse
 * click, Space plays), and Menu uses it to show the focused item only when opened by keys.
 * Focus the app moves itself (a dialog opening or closing) takes the input that caused it.
 */
export type Modality = "keyboard" | "pointer";

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "OS"]);

let last: Modality = "pointer";
const focusedBy = new WeakMap<object, Modality>();
const tracked = new WeakSet<object>();

/** Records how `el` got its focus (the focusin listener; tests call it directly). */
export function noteFocus(el: unknown, how: Modality): void {
  if (typeof el === "object" && el !== null) focusedBy.set(el, how);
}

/** Starts tracking on `win` (capture listeners, so they run before anything else). Idempotent. */
export function trackFocusModality(win: Window): void {
  if (tracked.has(win)) return;
  tracked.add(win);
  win.addEventListener(
    "keydown",
    (e) => {
      if (!MODIFIERS.has(e.key)) last = "keyboard";
    },
    true,
  );
  win.addEventListener("pointerdown", () => (last = "pointer"), true);
  win.addEventListener("focusin", (e) => noteFocus(e.target, last), true);
}

/** The kind of input the user gave last. */
export function lastModality(): Modality {
  return last;
}

/** True when the keyboard put the focus on `el` (Tab, an arrow in a menu, a key that opened it). */
export function focusedByKeyboard(el: unknown): boolean {
  return typeof el === "object" && el !== null && focusedBy.get(el) === "keyboard";
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function")
  trackFocusModality(window);
