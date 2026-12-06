/**
 * "Restart now" (the `app.restart` command): end this run the way every ending does (`endRun`,
 * strict), then start Kinetic again. The new run reopens what start-up always restores: the last
 * project (state.json's `lastProject`, set to the open project before the ending) and the saved
 * layout. Kept free of Electron, so the plan and the order are unit-tested; window-app.ts supplies
 * the real steps.
 */
import type { EndRun } from "./end-run.js";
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

/**
 * How a launch parked during the ending starts again (`laterLaunches`, #147): always this
 * executable (`relaunchPlan`'s rule, never the dev wrapper, which restarts only its own run and
 * without the folder), with the launch's folder after it.
 */
export function laterLaunchPlan(
  f: LaunchFacts,
  folder: string | undefined,
): Extract<RelaunchPlan, { by: "self" }> {
  const env = { ...f.env };
  delete env.KINETIC_RESTART_BY_PARENT;
  const plan = relaunchPlan({ ...f, env });
  if (plan.by !== "self") throw new Error("a later launch always starts this executable");
  return { ...plan, args: [...plan.args, ...(folder !== undefined ? [folder] : [])] };
}

export interface RestartSteps {
  /** Before the ending: the project writes asked for land and the open project becomes the last
      one. Rejects to cancel the restart; then nothing has been ended. */
  prepare(): Promise<void>;
  /** The session's one ending (`end-run.ts`), run strict: it throws when anything couldn't be
      saved. */
  endRun: EndRun;
  /** After the ending: a project write that arrived meanwhile lands before the exit. */
  settle(): Promise<void>;
  /** Arranges the next run (it starts once this process has exited). */
  relaunch(): void;
  /** Ends this run. */
  exit(): void;
  /** The ending passed but a later step failed: the app runs on (the session is marked running
      again, the window shown again). */
  resume(): void;
}

/**
 * The restart: prepare, the one ending (`endRun({ strict: true })`: agents stopped, the last
 * writes, the log, the clean-exit mark), then relaunch and exit. If anything fails nothing is
 * relaunched and the app keeps running (the caller says why), with the session marked running
 * again by the ending (`EndRunSteps.resumed`); it can be asked again. Asked again while it runs, it gives the
 * same restart.
 */
export function createRestart(steps: RestartSteps): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => {
    if (running) return running;
    const run: Promise<void> = (async () => {
      await Promise.resolve(); // `running` is set before anything below can fail
      let ended = false;
      try {
        await steps.prepare();
        // a failed strict ending marks the session running again itself (`resumed`), unless a
        // quit joined it. M3: agent work stopped by an ending that turns back must be resumed
        // or reported here (its stop step ran); until then stopAgents is a no-op (#124).
        await steps.endRun({ strict: true });
        ended = true;
        await steps.settle();
        // A relaunch that throws after arranging the next run (Electron's `app.relaunch` takes
        // effect at whatever exit comes) can't be taken back: the app runs on, and a later quit
        // may start Kinetic again. Rare (the plan is checked before), so accepted.
        steps.relaunch();
      } catch (e) {
        running = undefined;
        // the ending passed (the session marked clean, the window hidden): turn it back
        if (ended) steps.resume();
        throw e;
      }
      steps.exit();
    })();
    running = run;
    return run;
  };
}
