/**
 * "Restart now" (the `app.restart` command): save everything, then start Kinetic again and end
 * this run. The new run reopens what start-up always restores: the last project (state.json's
 * `lastProject`, set to the open project before the save) and the saved layout. Kept free of
 * Electron, so the plan and the order are unit-tested; window-app.ts supplies the real steps.
 */
import { userArgs } from "./launch-args.js";

/**
 * The exit code that asks the dev wrapper (`apps/desktop/bin/kinetic.mjs`, `npm run desktop:dev`)
 * to start the app again. Equal to `RESTART_EXIT` in `apps/desktop/bin/restart-exit.mjs`
 * (a unit test checks it).
 */
export const RESTART_EXIT = 76;

/**
 * How the next run starts: `self` relaunches this executable (Electron's `app.relaunch`, which
 * starts it once this process has exited); `parent` exits with `RESTART_EXIT` for the wrapper
 * that is waiting on this process to start it.
 */
export type RelaunchPlan = { by: "self"; execPath: string; args: string[] } | { by: "parent" };

export interface LaunchFacts {
  /** process.argv */
  argv: readonly string[];
  /** process.execPath */
  execPath: string;
  /** process.defaultApp: run as `electron main.cjs` (the script path is argv[1]). */
  defaultApp: boolean;
  isPackaged: boolean;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
}

/**
 * - Under the dev wrapper (it sets `KINETIC_RESTART_BY_PARENT=1`; never honoured in a packaged
 *   build): the wrapper starts it again, so the terminal keeps the running app (Ctrl+C still
 *   stops it) instead of a detached one.
 * - An AppImage: the AppImage file itself (`APPIMAGE`), since the executable lives in a mount
 *   that goes away when this run ends. Its AppRun adds `--no-sandbox` again where it is needed.
 * - Otherwise this executable, with the script path of a dev build and the Chromium switches a
 *   launcher put in front (`--no-sandbox`), never the project folder this run was given: the next
 *   run opens the project that is open now, through `lastProject`.
 */
export function relaunchPlan(f: LaunchFacts): RelaunchPlan {
  if (!f.isPackaged && f.env.KINETIC_RESTART_BY_PARENT === "1") return { by: "parent" };
  const appImage = f.env.APPIMAGE;
  if (f.platform === "linux" && appImage) return { by: "self", execPath: appImage, args: [] };
  const kept: string[] = [];
  let i = 1;
  // the switches a launcher put in front (`userArgs`' rule), before and after a dev script
  const takeSwitches = () => {
    const rest = f.argv.slice(i);
    const n = rest.length - userArgs(rest).length;
    kept.push(...rest.slice(0, n));
    i += n;
  };
  takeSwitches();
  const script = f.defaultApp ? f.argv[i] : undefined;
  if (script !== undefined) {
    kept.push(script);
    i++;
    takeSwitches();
  }
  return { by: "self", execPath: f.execPath, args: kept };
}

export interface RestartSteps {
  /** Writes everything this run holds: settings, state (bounds, layout, last project), the
      project's local prefs, the log, and the clean-exit mark. Rejects if it can't. */
  save(): Promise<void>;
  /** Arranges the next run (it starts once this process has exited). */
  relaunch(): void;
  /** Ends this run. */
  exit(): void;
}

/**
 * The restart: save, relaunch, exit, in that order. If saving fails nothing is relaunched and the
 * app keeps running (the caller says why); it can be asked again. Asked again while it runs, it
 * gives the same restart.
 */
export function createRestart(steps: RestartSteps): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => {
    if (running) return running;
    const run: Promise<void> = (async () => {
      await Promise.resolve(); // `running` is set before anything below can fail
      try {
        await steps.save();
      } catch (e) {
        running = undefined;
        throw e;
      }
      steps.relaunch();
      steps.exit();
    })();
    running = run;
    return run;
  };
}
