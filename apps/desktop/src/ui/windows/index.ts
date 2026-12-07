/**
 * The window registry, the page's front door to extra windows (ADR 0016; guide:
 * docs/guide/app-shell.md, Windows). The only file of `ui/windows/` other UI code imports, and
 * the only place in the UI that opens a window (a guard: scripts/test/no-window-open.test.ts).
 *
 * A kind registers with `registerWindowKind`; `openWindow(kindId, o)` opens one. The page's one
 * window layer is made here from the real bridge, `window.open` and the React mount.
 */
import { onEndingInput } from "../shell/app-ending.js";
import { MAIN_WINDOW, currentWindowKey as scopeCurrent, setWindowScope } from "../window-scope.js";
import { mountWindow } from "./mount.js";
import {
  type AppWindowRef,
  createWindowLayer,
  type OpenWindowOptions,
  type WindowLayer,
} from "./open.js";

import { getWindowKind } from "./registry.js";

export { registerWindowKind, type WindowKind } from "./registry.js";
export type { AppWindowRef, OpenWindowOptions };
export { MAIN_WINDOW };

let layer: WindowLayer | undefined;

/** The page's window layer, made on first use. */
function windows(): WindowLayer {
  if (!layer) {
    const made = createWindowLayer({
      bridge: window.kinetic.windows,
      main: window,
      open: (url, name) => window.open(url, name),
      mount: mountWindow,
    });
    // the ending blurs each window's focused field before the page saves (ADR 0016)
    onEndingInput(() => made.blurWindows());
    // the shared parts (keys, overlays, toasts, questions) follow the window through this
    setWindowScope({
      current: () => made.currentWindowKey(),
      kindOf: (key) => (key === MAIN_WINDOW ? MAIN_WINDOW : made.getWindow(key)?.kind),
      documentOf: (key) => (key === MAIN_WINDOW ? document : made.getWindow(key)?.win.document),
      drawsUi: (key) => {
        const open = made.getWindow(key);
        return open !== undefined && getWindowKind(open.kind)?.chrome === "tool";
      },
      focus: (key) => made.focusWindow(key),
    });
    layer = made;
  }
  return layer;
}

/** Opens a window of a registered kind (a `single` kind's open window is focused instead). */
export function openWindow<P>(kindId: string, o?: OpenWindowOptions<P>): Promise<AppWindowRef> {
  return windows().openWindow(kindId, o);
}
/** The user's own close of a window from the page (Escape in Settings): as its X, through its
    kind's `onCloseRequest`. */
export function requestCloseWindow(key: string): Promise<void> {
  return windows().handleCloseRequest(key);
}
/** Closes a window (no `onCloseRequest`: that is for the user's own close). */
export function closeWindow(key: string): Promise<void> {
  return windows().closeWindow(key);
}
/** Brings a window forward and gives it the focus (`MAIN_WINDOW` for the main one). */
export function focusWindow(key: string): void {
  windows().focusWindow(key);
}
export function getWindow(key: string): AppWindowRef | undefined {
  return windows().getWindow(key);
}
/** The open extra windows, in the order they opened (the same array until that changes). */
export function listWindows(): readonly AppWindowRef[] {
  return windows().listWindows();
}
/** Calls `fn` when a window opens or closes, keep on top changes or the current window moves. */
export function subscribeWindows(fn: () => void): () => void {
  return windows().subscribeWindows(fn);
}
/** The app window the page acts in now: the one a key press is handled in, else the one that had
    the focus last (`MAIN_WINDOW` when none has). */
export function currentWindowKey(): string {
  windows();
  return scopeCurrent();
}
export function keepOnTop(key: string): boolean {
  return windows().keepOnTop(key);
}
/** Keeps a window above others, or not (runtime state, never saved). */
export function setKeepOnTop(key: string, on: boolean): void {
  windows().setKeepOnTop(key, on);
}
/** Starts hearing main's close requests and the windows main closed (the shell's start); returns the stop. */
export function startWindows(): () => void {
  return windows().start();
}
