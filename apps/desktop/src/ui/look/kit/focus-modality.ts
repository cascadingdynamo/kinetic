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
import { isOnScreen } from "../../panels/on-screen.js";
import { uiWindowKey, windowDocument } from "../../window-scope.js";
import {
  hostDocument,
  hostWindow,
  isElement,
  isHTMLElement,
  isNode,
  mainDocument,
  mainWindow,
} from "./host-window.js";

export type Modality = "keyboard" | "pointer";

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "OS"]);

let last: Modality = "pointer";
const focusedBy = new WeakMap<object, Modality>();
/** A detached opener can outlive its row. Remember the session while the row is still present. */
const rowSessions = new WeakMap<Element, number | null>();
const tracked = new WeakSet<object>();
/** A new focus, pointer press or rebuild supersedes any pending redraw in that window. */
const following = new WeakMap<Document, { was: HTMLElement }>();

/** Records how `el` got its focus (the focusin listener; tests call it directly). */
export function noteFocus(el: unknown, how: Modality): void {
  if (typeof el === "object" && el !== null) focusedBy.set(el, how);
  if (!isElement(el)) return;
  const session = fallbacks.get(el.ownerDocument)?.rowSession;
  if (session && el.closest?.("[data-focus-scope]")) rowSessions.set(el, session());
  else rowSessions.delete(el);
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
      following.delete(win.document);
      const at = win.document?.activeElement;
      if (at) focusedBy.set(at, "pointer");
      if (parked && parked.at === at) parked.returnTo = null;
    },
    true,
  );
  win.addEventListener(
    "focusin",
    (e) => {
      following.delete(win.document);
      noteFocus(e.target, last);
    },
    true,
  );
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
  if (staleRow(el.ownerDocument, rowSessions.get(el))) return false;
  el.focus();
  if (how !== undefined) focusedBy.set(el, how);
  return el.ownerDocument.activeElement === el;
}

/** Where the keyboard goes in each window's document when focus would otherwise land on its body
    (set by the shell for the main window, by `WindowFrame` for the others). */
const fallbacks = new Map<
  Document | undefined,
  { focus: () => boolean; rowSession: (() => number | null) | undefined }
>();

function staleRow(doc: Document, session: number | null | undefined): boolean {
  return session !== undefined && session !== fallbacks.get(doc)?.rowSession?.();
}

/**
 * Sets where the keyboard goes when focus would otherwise land on the body of `doc` (the main
 * window's unless named): the shell puts it in the topmost open dialog, the active panel, else
 * the main region; an extra window in its own top dialog, else its first control. Returns a
 * function that takes it away again (only if it is still the one set). The shell supplies the
 * session in which row keys are meaningful. Read it at focus and again on each return attempt.
 */
export function setFocusFallback(
  focus: () => boolean,
  doc: Document = mainDocument(),
  rowSession?: () => number | null,
): () => void {
  const fallback = { focus, rowSession };
  fallbacks.set(doc, fallback);
  return () => {
    if (fallbacks.get(doc) === fallback) fallbacks.delete(doc);
  };
}

/** The document focus is given back in: `el`'s, else the window the app acts in now. */
function backIn(el: unknown): Document | undefined {
  if (isNode(el)) return hostDocument(el);
  return windowDocument(uiWindowKey()) ?? mainDocument();
}

/**
 * Gives the focus back to `el` as `restoreFocus` does; when `el` was taken out of the page by a
 * rebuild, to the same control drawn again (`drawnAgain`). When focus would otherwise land on the
 * page itself (`el` is gone, can't take it, or was nothing: the body), it goes to the fallback of
 * the window it was in (`setFocusFallback`; `el`'s document, else the window the app acts in now),
 * so the keyboard is never left on the body, where only the shortcuts hear it, and no other
 * window's focus moves (review F7). Returns whether something took the focus.
 */
export function giveFocusBack(el: unknown, how?: Modality): boolean {
  if (restoreFocus(el, how) || restoreFocus(drawnAgain(el), how ?? focusModality(el))) {
    parked?.stop();
    parked = null;
    return true;
  }
  return parkFocus(backIn(el));
}

/** A rebuild can hide a whole panel. Remember its control only while focus stays parked. */
interface ReturnTarget {
  mark: Mark | null;
  session: number | null | undefined;
  /** If a covering panel left the original mounted, even an unnamed button can be restored. */
  covered: HTMLElement | null;
}

function parkFocus(
  doc: Document | undefined,
  returnTo: ReturnTarget | null = null,
  how?: Modality,
): boolean {
  const took = fallbacks.get(doc)?.focus() ?? false;
  const at = took && doc ? (doc.activeElement ?? null) : null;
  parked?.stop();
  parked = null;
  // parked only while it keeps the focus (the window going away and back keeps it)
  if (at) {
    if (how) noteFocus(at, how);
    const stop = whenFocusMovesOn(at, () => {
      if (parked?.at === at) parked = null;
    });
    parked = { at, returnTo, stop };
  }
  return took;
}

/**
 * What finds a control again once a rebuild has drawn it anew (a layout load rebuilds every panel;
 * the preview's full screen moves its body): its panel's body (`data-panel-body`), its tag and
 * role, and what names it: its command, its tab's panel, its panel host, else its accessible
 * name, id or field name. Repeated controls belong to a stable row (`data-focus-scope`).
 * A position can point at another item after rows move, disappear or scroll out of view.
 */
interface Mark {
  body: string | null;
  tag: string;
  key: string;
}

function keyOf(el: Element): { body: string | null; key: string; named: boolean } {
  const a = (n: string) => el.getAttribute(n) ?? "";
  const cmd = a("data-command");
  const name = [
    cmd,
    a("data-panel"),
    a("data-panel-host"),
    cmd ? "" : a("aria-label") || el.id || a("name"),
  ];
  const body = el.closest("[data-panel-body]")?.getAttribute("data-panel-body") ?? null;
  const scope = el.closest("[data-focus-scope]")?.getAttribute("data-focus-scope");
  return {
    body,
    key: JSON.stringify([body, scope, el.tagName, a("role"), ...name]),
    named: name.some(Boolean),
  };
}

/** Not a twin that is only there to be measured, as the Preview's Export has: that one can't take
    the focus. What was taken out of the page has no style to ask, so its `data-out` tells. */
const inSight = (e: Element): boolean =>
  e.isConnected ? e.checkVisibility({ visibilityProperty: true }) : !e.closest("[data-out]");

/** `tag` elements in sight under `root` with `key`. */
function lookAlikes(root: ParentNode, tag: string, key: string): Element[] {
  return [...root.querySelectorAll(tag)].filter((e) => keyOf(e).key === key && inSight(e));
}

function markOf(el: Element): Mark | null {
  const { body, key, named } = keyOf(el);
  if (body === null && !named) return null;
  // the page, or what a rebuild took out of it
  const root = (body === null ? null : el.closest("[data-panel-body]")) ?? el.getRootNode();
  if (lookAlikes(root as ParentNode, el.tagName, key).some((other) => other !== el)) return null;
  return { body, tag: el.tagName, key };
}

/** Only a unique match can take the next key. */
function findMark(m: Mark, doc: Document): HTMLElement | null {
  const root =
    m.body === null
      ? doc
      : [...doc.querySelectorAll("[data-panel-body]")].find(
          (b) => b.getAttribute("data-panel-body") === m.body,
        );
  if (!root) return null;
  const all = lookAlikes(root, m.tag, m.key);
  return all.length === 1 && isHTMLElement(all[0]) ? all[0] : null;
}

/** `el` drawn again: the control that took its place when a rebuild took it out of the page. */
function drawnAgain(el: unknown): HTMLElement | null {
  if (!isElement(el) || el.isConnected || typeof el.closest !== "function") return null;
  if (staleRow(el.ownerDocument, rowSessions.get(el))) return null;
  const m = markOf(el);
  return m && findMark(m, el.ownerDocument);
}

/** A panel covered by Full Screen Preview is still mounted, but no longer interactive. */
function gone(el: HTMLElement): boolean {
  return !el.isConnected || !!el.closest("[inert]");
}

/**
 * Runs `rebuild`, which may take the control holding the keyboard out of the page and draw it
 * anew (a layout load, the preview's full screen). The keyboard follows it: to the same control
 * once it is drawn (`Mark`). If its panel is absent, park focus immediately. A rebuild that
 * brings the panel back can then restore its control unless the user or a dialog moved on.
 */
export function keepFocusAcross(rebuild: () => void, doc: Document = mainDocument()): void {
  const was = doc.activeElement;
  if (!isHTMLElement(was) || was === doc.body) {
    // Keep following a missing control through overlapping rebuilds. Losing focus while
    // the old control was still available was a blur, not a redraw.
    const pending = following.get(doc);
    if (pending && !gone(pending.was)) following.delete(doc);
    rebuild();
    return;
  }
  const token = { was };
  following.set(doc, token);
  const how = focusModality(was);
  const pending = parked?.at === was ? parked.returnTo : null;
  const mark = pending ? pending.mark : markOf(was);
  const session = pending ? pending.session : rowSessions.get(was);
  rebuild();
  let tries = 30;
  const attempt = () => {
    if (following.get(doc) !== token) return;
    const now = doc.activeElement;
    const missing = gone(was);
    if (now !== was && (!missing || (now && now !== doc.body))) {
      following.delete(doc);
      return;
    }
    if (missing && staleRow(doc, session)) {
      if (parkFocus(doc, null, how)) return;
    } else if (missing) {
      // A removed element need not fire focusout.
      if (parked?.at === was) {
        parked.stop();
        parked = null;
      }
      const back = pending?.covered?.isConnected ? pending.covered : mark && findMark(mark, doc);
      if (back && !gone(back) && restoreFocus(back, how)) return;
      // A visible panel may still be mounting or measuring its controls (Preview's transport).
      if (!mark?.body || !isOnScreen(mark.body) || !tries) {
        const covered = was.isConnected ? was : null;
        const target = pending ?? (mark || covered ? { mark, covered, session } : null);
        if (parkFocus(doc, target, how)) return;
      }
    }
    // Full Screen Preview may move the old body in a later React commit.
    if (tries-- > 0) hostWindow(doc.body).requestAnimationFrame(attempt);
    else following.delete(doc);
  };
  attempt();
}

/** Where the fallback last put the focus. */
let parked: { at: Element; returnTo: ReturnTarget | null; stop(): void } | null = null;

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
  return parked !== null && el === parked.at;
}

// the main window's own; WindowFrame starts it in each extra window
if (typeof window !== "undefined" && "addEventListener" in mainWindow())
  trackFocusModality(mainWindow());
