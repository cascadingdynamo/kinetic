/**
 * A launch that arrives while the app is ending (#147). The ending process holds the
 * single-instance lock until it exits, so a new launch hands its folder over (the
 * `second-instance` event) and quits; opened in an app on its way out, that folder was lost.
 * Now the ending parks it, and as the app exits starts Kinetic again with it (Electron's
 * `app.relaunch`, which starts the new run only once this process has exited). If the app runs on
 * after all (a question cancelled the quit, a restart failed), it opens the folder itself.
 *
 * Why not let the new launch start beside the ending one (release the lock when the window
 * hides): the settings stores write whole files from memory, with no lock between processes, so
 * the old process's late write could land after the new one's and undo its change (the last
 * project, the layout). Waiting for the exit keeps one writer per settings file. Kept free of
 * Electron, so it is unit-tested; window-app.ts supplies the steps.
 */

export interface LaterLaunches {
  /** A launch handed over its folder (undefined: it had none). */
  arrived(folder: string | undefined): void;
  /** An ending started: launches are parked from now on. */
  ending(): void;
  /** The app runs on after all: a parked launch is opened here, and launches open at once again. */
  runOn(): void;
  /** The app exits now: a parked launch is started again (once); a later one at once. */
  exiting(): void;
}

export function laterLaunches(o: {
  /** Opens a launch's folder in this app (the usual hand-over: open it, bring the window up). */
  open: (folder: string | undefined) => void;
  /** Starts Kinetic again with the folder once this process has exited. */
  relaunch: (folder: string | undefined) => void;
}): LaterLaunches {
  let state: "running" | "ending" | "exiting" = "running";
  /** The latest launch during the ending (a box, so a launch without a folder counts). */
  let parked: { folder: string | undefined } | undefined;
  return {
    arrived(folder) {
      if (state === "running") o.open(folder);
      else if (state === "exiting") o.relaunch(folder);
      // the latest launch wins: it is what the user asked for last
      else parked = { folder };
    },
    ending() {
      if (state === "running") state = "ending";
    },
    runOn() {
      state = "running";
      const p = parked;
      parked = undefined;
      if (p) o.open(p.folder);
    },
    exiting() {
      if (state === "exiting") return;
      state = "exiting";
      const p = parked;
      parked = undefined;
      if (p) o.relaunch(p.folder);
    },
  };
}
