/**
 * Which app window the page acts in now (ADR 0016): the seam that lets the shared parts (the
 * command registry, the overlays, the toasts, the questions) follow the window without importing
 * the window layer. `ui/windows/index.ts` installs the page's one layer here when it makes it
 * (`setWindowScope`); until then, and in unit tests, there is only the main window.
 *
 * Kept apart from `ui/windows/` on purpose: the window layer mounts the frame, which mounts the
 * overlays and keys, which ask this; an import of the layer from there would be a cycle.
 */

import { mainDocument } from "./look/kit/host-window.js";

/** The main window's key (never an extra window's). */
export const MAIN_WINDOW = "main";

/** What the window layer tells the shared parts. */
export interface WindowScope {
  /** The app window that had the focus last. */
  current(): string;
  /** An open window's kind id (`MAIN_WINDOW` for the main window); undefined when it is not open. */
  kindOf(key: string): string | undefined;
  /** An open window's document; undefined when it is not open. */
  documentOf(key: string): Document | undefined;
  /** Whether an open window draws the app's own UI (toasts, overlays, questions): the main
      window and every `"tool"` window; not a `"bare"` one (the clean preview), nor a closed one. */
  drawsUi(key: string): boolean;
  /** Brings a window forward and gives it the focus. */
  focus(key: string): void;
}

const MAIN_ONLY: WindowScope = {
  current: () => MAIN_WINDOW,
  kindOf: (key) => (key === MAIN_WINDOW ? MAIN_WINDOW : undefined),
  documentOf: (key) => (key === MAIN_WINDOW ? mainDocument() : undefined),
  drawsUi: (key) => key === MAIN_WINDOW,
  focus: () => {},
};
let scope: WindowScope = MAIN_ONLY;
/** The window a command runs in during the synchronous part of its run (`runInWindow`). */
let running: string | undefined;
const closedListeners = new Set<(key: string) => void>();

/** Installs the window layer's answers; the returned function puts the main-only scope back. */
export function setWindowScope(s: WindowScope): () => void {
  scope = s;
  return () => {
    if (scope === s) scope = MAIN_ONLY;
  };
}

/**
 * The window the page acts in now: the one a key press is being handled in (`runInWindow`), else
 * the app window that had the focus last.
 */
export function currentWindowKey(): string {
  return running ?? scope.current();
}

/**
 * The window the app's own UI shows in now: the current window when it draws UI, else the main
 * window (review F1). A toast, an overlay, an ask or a question raised while the clean preview is
 * current goes to main: never to a window that draws none of them.
 */
export function uiWindowKey(): string {
  return uiWindowOf(currentWindowKey());
}

/** `key` when that window draws the app's UI, else the main window. */
export function uiWindowOf(key: string): string {
  return key === MAIN_WINDOW || scope.drawsUi(key) ? key : MAIN_WINDOW;
}

/** Whether the window `key` draws the app's UI (see `WindowScope.drawsUi`). */
export function drawsUi(key: string): boolean {
  return key === MAIN_WINDOW || scope.drawsUi(key);
}

/** The window named by the `runInWindow` running now (a key press or a palette row of that
    window); undefined outside one (an extension, a button, an agent). */
export function runningInWindow(): string | undefined {
  return running;
}

/** Runs `fn` with `key` as the current window (a shortcut pressed in that window). */
export function runInWindow<T>(key: string, fn: () => T): T {
  const prev = running;
  running = key;
  try {
    return fn();
  } finally {
    running = prev;
  }
}

/**
 * The window the action running now ran in, kept for after an `await` (review I1, I7): a notice
 * goes where the action ran, and `runningInWindow` holds only during the synchronous part of a
 * run. Call it first, before any `await`; the function it returns runs `fn` back in that window,
 * or outside every window when the action ran in none (an agent, background work: main shows its
 * notices, owner G2).
 *
 *     const back = carryWindow();
 *     await save();
 *     back(() => toast(t("saved")));
 */
export function carryWindow(): <T>(fn: () => T) => T {
  const at = running;
  return <T>(fn: () => T): T => {
    const prev = running;
    running = at;
    try {
      return fn();
    } finally {
      running = prev;
    }
  };
}

/** The kind id of an open window (`MAIN_WINDOW` for the main one). */
export function windowKindOf(key: string): string | undefined {
  return scope.kindOf(key);
}

/** An open window's document (the main window's is the page's own). */
export function windowDocument(key: string): Document | undefined {
  return scope.documentOf(key);
}

/** Brings an app window forward and gives it the focus. */
export function focusAppWindow(key: string): void {
  scope.focus(key);
}

/** Calls `fn` with a window's key once it has closed: what it held (its toasts, its overlay) goes. */
export function onWindowClosed(fn: (key: string) => void): () => void {
  closedListeners.add(fn);
  return () => {
    closedListeners.delete(fn);
  };
}

/** The window layer says a window has closed. */
export function windowClosed(key: string): void {
  for (const fn of [...closedListeners]) {
    try {
      fn(key);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}
