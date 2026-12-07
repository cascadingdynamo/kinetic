/**
 * The windows during the ending (`hideWindow` in end-run.ts): they go as the ending starts (the
 * page still saves while hidden), as a window frozen on screen through the saves looks hung. Every
 * app window goes, the main one and the extra ones (window-host.ts): first each one's place is
 * saved and held, then each is hidden. A restart's relaunch shows the new window; if the app runs
 * on after all (a failed restart, a quit a question cancelled) the hidden ones are shown again. A
 * window that isn't visible (a test's) is left alone. The extra windows are destroyed only by the
 * app's exit, after the ending's page save.
 */

/** The part of a BrowserWindow this uses (Electron's, or a test's). */
export interface EndingWindowLike {
  isVisible(): boolean;
  isDestroyed(): boolean;
  hide(): void;
  show(): void;
}

/** A window's saved place (window-place.ts `trackPlace`). */
export interface EndingBounds {
  /** Saves a change still waiting for its debounce now. */
  saveNow(): void;
  /** On: what the window does is not saved (a hidden window may report no longer being
      maximized); off: it is again. */
  hold(on: boolean): void;
}

export interface EndingEntry {
  win: EndingWindowLike;
  bounds: EndingBounds;
}

/** `windows` gives the app's windows now (the main one first). */
export function endingWindow(windows: () => readonly EndingEntry[]): {
  hide(): void;
  runOn(): void;
} {
  let hidden: EndingEntry[] = [];
  return {
    hide() {
      const shown = windows().filter((e) => !e.win.isDestroyed() && e.win.isVisible());
      // every place as the user left it, before hiding can change what a window reports
      for (const e of shown) {
        e.bounds.saveNow();
        e.bounds.hold(true);
      }
      for (const e of shown) e.win.hide();
      hidden = [...hidden, ...shown];
    },
    runOn() {
      const back = hidden;
      hidden = [];
      for (const e of back) {
        if (e.win.isDestroyed()) continue;
        e.win.show();
        e.bounds.hold(false);
      }
    },
  };
}
