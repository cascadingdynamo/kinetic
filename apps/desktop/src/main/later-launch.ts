/**
 * A launch that arrives while the app is ending (#147). The ending process holds the
 * single-instance lock until it exits, so a new launch hands its folder over (the
 * `second-instance` event) and quits; opened in an app on its way out, that folder was lost.
 *
 * Now a launch during the ending turns it back: the window shows at once, the ending stops
 * waiting and finishes as one a question cancelled does (the app runs on), and the folder opens
 * then. The user asked for Kinetic, so Kinetic stays. Once the app will exit whatever comes (the
 * point of no return, `aboutToExit`: the moment before a quit lets go, a restart's relaunch, the
 * test driver's and the smoke check's exit, a system quit), a launch can't turn it back; it is
 * logged and not opened. That window is a few milliseconds for a user's quit. The lock isn't let
 * go early to save it: Chromium still shuts down on the profile after that point, and a second
 * browser on the same profile clashes with it (on Windows, cache access-denied errors and
 * Preferences overwritten).
 *
 * Why not start the new launch beside the ending one (release the lock when the window hides):
 * the settings stores write whole files from memory with no lock between processes, so the old
 * process's late write could undo the new one's change. Kept free of Electron, so it is
 * unit-tested; window-app.ts supplies the steps.
 */

export interface LaterLaunches {
  /** A launch handed over its folder (undefined: it had none). */
  arrived(folder: string | undefined): void;
  /** An ending started: a launch from now on turns it back. */
  ending(): void;
  /** A launch turned the current ending back (the app must run on). */
  turnedBack(): boolean;
  /** The app runs on after all: the folder of a launch that turned the ending back opens now. */
  runOn(): void;
  /** The point of no return: from now on a launch is only logged. */
  aboutToExit(): void;
}

export function laterLaunches(o: {
  /** Opens a launch's folder in this app (the usual hand-over: open it, bring the window up). */
  open: (folder: string | undefined) => void;
  /** Turns the ending back: shows the window and ends the ending's waits (`EndRun.turnBack`). */
  turnBack: () => void;
  /** A launch came too late to be opened (the app is exiting). */
  lost: (folder: string | undefined) => void;
  /** False: the ending can't be turned back (the system asked the app to end). */
  canTurnBack?: () => boolean;
}): LaterLaunches {
  let state: "running" | "ending" | "exiting" = "running";
  /** The latest launch during the ending (a box, so a launch without a folder counts). */
  let parked: { folder: string | undefined } | undefined;
  return {
    arrived(folder) {
      if (state === "running") o.open(folder);
      else if (state === "exiting" || o.canTurnBack?.() === false) o.lost(folder);
      else {
        // the latest launch with a folder wins (what the user asked for last); one without a
        // folder (the app's own icon) only brings the app back, so it keeps a folder parked
        const first = parked === undefined;
        if (first || folder !== undefined) parked = { folder };
        if (first) o.turnBack();
      }
    },
    ending() {
      if (state === "running") {
        state = "ending";
        parked = undefined;
      }
    },
    turnedBack() {
      return state === "ending" && parked !== undefined;
    },
    runOn() {
      state = "running";
      const p = parked;
      parked = undefined;
      if (p) o.open(p.folder);
    },
    aboutToExit() {
      state = "exiting";
      const p = parked;
      parked = undefined;
      // turned back too late (a restart past its relaunch, the driver's exit): said, not opened
      if (p) o.lost(p.folder);
    },
  };
}
