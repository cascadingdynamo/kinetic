/**
 * While the page has a question open (the kit's `confirm`), the window's own close is held: the
 * OS's close button, Alt+F4, Ctrl+Q and `app.quit()` all end in the window's `close` event, which
 * is cancelled here, and the page is told ("window:closeBlocked") so it brings the question
 * forward. Nothing is answered for the user. The page reports holds with `window:setCloseHeld`
 * (src/ui/look/kit/close-guard.ts). A page that is reloaded or gone holds nothing, and a quit the
 * system asks for (`beginSystemQuit`) is never held.
 */
import type { BrowserWindow, WebContents } from "electron";

const held = new WeakSet<WebContents>();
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

/** The page says whether a question is open. */
export function setCloseHeld(wc: WebContents, on: boolean): void {
  if (on) held.add(wc);
  else held.delete(wc);
}

/** Holds `win`'s close while its page has a question open. */
export function holdWindowClose(win: BrowserWindow): void {
  const wc = win.webContents;
  win.on("close", (e) => {
    if (systemQuit || !held.has(wc) || wc.isDestroyed()) return;
    e.preventDefault();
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
