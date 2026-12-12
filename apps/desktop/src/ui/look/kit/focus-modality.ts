/**
 * How the user last gave input, and how each element got its focus: by keyboard (a key that is
 * not only a modifier) or by pointer. One tracker for the app: the shortcut handler uses it so
 * Space and Enter go to a control only when the keyboard put the focus there (after a mouse
 * click, Space plays), and Menu uses it to show the focused item only when opened by keys.
 * A pointer press makes the element that has the focus count as pointer-focused, whether or not
 * the press moves it. Focus the app moves itself (a dialog opening) takes the input that caused it; focus the app
 * gives back (`restoreFocus`, when an editor, dialog or menu closes) keeps how that element was
 * reached before, so a control reached with the mouse still lets Space play.
 */
import { uiWindowKey, windowDocument } from "../../window-scope.js";
import { hostDocument, isHTMLElement, isNode, mainDocument, mainWindow } from "./host-window.js";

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
  // a press counts for the focus it leaves in place too: a click on what takes no focus (a
  // Timeline clip, the Preview) leaves it on a control the keyboard reached earlier, and Space
  // after that click must play, not act on the control (#271)
  win.addEventListener(
    "pointerdown",
    () => {
      last = "pointer";
      const at = win.document?.activeElement;
      if (at) focusedBy.set(at, "pointer");
    },
    true,
  );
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

/** Does the focused target belong to a menu list? Its items own their
    keystrokes, including those a particular item has no action for. */
export function insideMenu(target: EventTarget | null): boolean {
  const el = target as Partial<Element> | null;
  return typeof el?.closest === "function" && el.closest('[role="menu"]') != null;
}

/** How `el` last got its focus, if the tracker saw it. */
export function focusModality(el: unknown): Modality | undefined {
  return typeof el === "object" && el !== null ? focusedBy.get(el) : undefined;
}

/**
 * Gives the focus back to `el` (still in the page, not the body) as it was reached before:
 * `how`, or what the tracker last recorded for it. Without this, focus moved after Esc or Enter
 * would count as keyboard focus even on a control the user clicked. Returns whether `el` has the
 * focus now.
 */
export function restoreFocus(el: unknown, how: Modality | undefined = focusModality(el)): boolean {
  if (!isHTMLElement(el) || !el.isConnected || el === el.ownerDocument.body) return false;
  el.focus();
  if (how !== undefined) focusedBy.set(el, how);
  return el.ownerDocument.activeElement === el;
}

/** Where the keyboard goes in each window's document when focus would otherwise land on its body
    (set by the shell for the main window, by `WindowFrame` for the others). */
const fallbacks = new Map<Document | undefined, () => boolean>();

/**
 * Sets where the keyboard goes when focus would otherwise land on the body of `doc` (the main
 * window's unless named): the shell puts it in the topmost open dialog, the active panel, else
 * the main region; an extra window in its own top dialog, else its first control. Returns a
 * function that takes it away again (only if it is still the one set).
 */
export function setFocusFallback(f: () => boolean, doc: Document = mainDocument()): () => void {
  fallbacks.set(doc, f);
  return () => {
    if (fallbacks.get(doc) === f) fallbacks.delete(doc);
  };
}

/** The document focus is given back in: `el`'s, else the window the app acts in now. */
function backIn(el: unknown): Document | undefined {
  if (isNode(el)) return hostDocument(el);
  return windowDocument(uiWindowKey()) ?? mainDocument();
}

/**
 * Gives the focus back to `el` as `restoreFocus` does. When focus would otherwise land on the page
 * itself (`el` is gone, can't take it, or was nothing: the body), it goes to the fallback of the
 * window it was in (`setFocusFallback`; `el`'s document, else the window the app acts in now), so
 * the keyboard is never left on the body, where only the shortcuts hear it, and no other window's
 * focus moves (review F7). Returns whether something took the focus.
 */
export function giveFocusBack(el: unknown, how?: Modality): boolean {
  if (restoreFocus(el, how)) {
    unwatchParked();
    unwatchParked = () => {};
    parked = null;
    return true;
  }
  const doc = backIn(el);
  const took = fallbacks.get(doc)?.() ?? false;
  const at = took && doc ? (doc.activeElement ?? null) : null;
  unwatchParked();
  parked = at;
  // parked only while it keeps the focus (the window going away and back keeps it)
  if (at)
    unwatchParked = whenFocusMovesOn(at, () => {
      if (parked === at) parked = null;
    });
  return took;
}

/** Where the fallback last put the focus. */
let parked: Element | null = null;
/** Stops watching the last parked focus. */
let unwatchParked = () => {};

/**
 * Calls `moved` once, when the focus has moved on from `el` to somewhere else in the page; returns
 * a function that stops watching. The one rule for "the focus left": a `focusout` that names where
 * the focus went (`relatedTarget`) is that move. One that names nowhere is either the window going
 * to the background, when the focus comes back to `el` with the window, or a script's blur to the
 * page itself: the next `focusin` in the page tells which (back on `el` keeps watching, anywhere
 * else is the move). So a focus parked by the fallback, or main's temporary tabindex, outlasts a
 * switch to another app but not a script's blur.
 */
export function whenFocusMovesOn(el: Element, moved: () => void): () => void {
  const doc = el.ownerDocument;
  let away = false;
  const stop = () => {
    el.removeEventListener("focusout", out);
    if (away) doc.removeEventListener("focusin", into, true);
    away = false;
  };
  const done = () => {
    stop();
    moved();
  };
  const into = (e: Event) => {
    if (e.target !== el) done();
  };
  const out = (e: Event) => {
    if ((e as FocusEvent).relatedTarget !== null) return done();
    if (away) return;
    away = true;
    doc.addEventListener("focusin", into, true);
  };
  el.addEventListener("focusout", out);
  return stop;
}

/**
 * Whether `el` has the focus only because the fallback parked it there: a component with a better
 * place for it (the tab strip's shown tab, once its list of hidden tabs empties) may move it on.
 */
export function isParkedFocus(el: unknown): boolean {
  return el !== null && el === parked;
}

// the main window's own; WindowFrame starts it in each extra window
if (typeof window !== "undefined" && "addEventListener" in mainWindow())
  trackFocusModality(mainWindow());
