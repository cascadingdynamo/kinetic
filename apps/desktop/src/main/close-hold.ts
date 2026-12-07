/**
 * While the page has a question open (the kit's `confirm`), the window's own close is held: the
 * OS's close button, Alt+F4 and `app.quit()` all end in the window's `close` event (the app has no
 * Ctrl+Q: its menu bar is gone and no command binds it), which is cancelled here, and the page
 * is told ("window:closeBlocked") so it brings the question forward. Nothing is answered for the user. The page reports holds with `window:setCloseHeld`
 * (src/ui/look/kit/close-guard.ts). A page that is reloaded or gone holds nothing, and a quit the
 * system asks for (`beginSystemQuit`) is never held.
 */
import type { BrowserWindow, WebContents } from "electron";

const held = new WeakSet<WebContents>();
/** How many project changes each page keeps unsaved (a disk error), as it last told. */
const kept = new WeakMap<WebContents, number>();
/** The system (logout, shutdown, Ctrl+C) has asked the app to end: nothing is held any more. */
let systemQuit = false;

/**
 * Call before quitting on the system's behalf (SIGTERM, SIGINT). A user's own close stays held,
 * but the system will not wait for a question: the quit goes ahead and ends normally, so the
 * next launch reports no crash.
 */
export function beginSystemQuit(): void {
  systemQuit = true;
}

/** The system has asked the app to end (`beginSystemQuit`): its ending keeps the shown bound
    (no hidden wait) and a launch can't turn it back. */
export function systemQuitting(): boolean {
  return systemQuit;
}

/** The page says whether a question is open (or changes are unsaved), and how many project
    changes a disk error keeps unsaved (for the Windows session end's log, `keptChanges`). */
export function setCloseHeld(wc: WebContents, on: boolean, unsaved = 0): void {
  if (on) held.add(wc);
  else held.delete(wc);
  kept.set(wc, unsaved);
}

/** How many project changes `win`'s page last said it keeps unsaved (0 when gone). */
export function keptChanges(win: BrowserWindow): number {
  if (win.isDestroyed()) return 0;
  const wc = win.webContents;
  return wc.isDestroyed() ? 0 : (kept.get(wc) ?? 0);
}

/**
 * Would `win`'s close be held now (a question open, and not a system quit)? The quit hold asks
 * this first, so a quit that will be cancelled ends nothing (end-run.ts).
 */
export function closeHeld(win: BrowserWindow): boolean {
  // a window already gone is never held: its webContents getter throws once it is destroyed
  // (a normal close quits the app from window-all-closed, after the window has gone)
  if (systemQuit || win.isDestroyed()) return false;
  const wc = win.webContents;
  return !wc.isDestroyed() && held.has(wc);
}

/**
 * Holds `win`'s close while its page has a question open. With `quitFirst`, a close that isn't
 * held (the close button, Alt+F4) doesn't close the window yet: it becomes the app's quit, whose
 * one ending (`endRun`, end-run.ts) runs while the page is still there to save what it holds; the
 * quit's own close afterwards (`quitting()` true) passes.
 */
export function holdWindowClose(
  win: BrowserWindow,
  o: {
    quitFirst?: {
      quitting: () => boolean;
      quit: () => void;
      /** A question held the quit's own close: the quit is cancelled (the next close quits). */
      cancelled?: () => void;
    };
  } = {},
): void {
  const wc = win.webContents;
  win.on("close", (e) => {
    if (!closeHeld(win)) {
      const q = o.quitFirst;
      if (q && !q.quitting()) {
        e.preventDefault();
        q.quit();
      }
      return;
    }
    e.preventDefault();
    if (o.quitFirst?.quitting()) o.quitFirst.cancelled?.();
    // a close from the taskbar can reach a minimised or hidden window: bring it, and the
    // question, forward
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    wc.send("window:closeBlocked");
  });
  // Windows logoff and shutdown: the system ends the process right after this event, so a
  // question must not hold anything up
  win.on("session-end", beginSystemQuit);
  // a new page or a dead one holds nothing
  wc.on("did-start-loading", () => held.delete(wc));
  wc.on("render-process-gone", () => held.delete(wc));
}
