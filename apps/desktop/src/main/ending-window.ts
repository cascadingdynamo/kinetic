/**
 * The window during the ending (`hideWindow` in end-run.ts): it goes as the ending starts (the
 * page still saves while hidden), as a window frozen on screen through the saves looks hung. A
 * restart's relaunch shows the new window; if the app runs on after all (a failed restart, a quit
 * a question cancelled) it is shown again. A window that isn't visible (a test's) is left alone.
 */

/** The part of a BrowserWindow this uses (Electron's, or a test's). */
export interface EndingWindowLike {
  isVisible(): boolean;
  isDestroyed(): boolean;
  hide(): void;
  show(): void;
}

/** The window's saved bounds (window-app.ts `trackWindowState`). */
export interface EndingBounds {
  /** Saves a change still waiting for its debounce now. */
  saveNow(): void;
  /** On: what the window does is not saved (a hidden window may report no longer being
      maximized); off: it is again. */
  hold(on: boolean): void;
}

export function endingWindow(
  win: EndingWindowLike,
  bounds: EndingBounds,
): { hide(): void; runOn(): void } {
  let hidden = false;
  return {
    hide() {
      if (win.isDestroyed() || !win.isVisible()) return;
      // its bounds as the user left them, before hiding can change what the window reports
      bounds.saveNow();
      bounds.hold(true);
      hidden = true;
      win.hide();
    },
    runOn() {
      if (!hidden || win.isDestroyed()) return;
      hidden = false;
      win.show();
      bounds.hold(false);
    },
  };
}
