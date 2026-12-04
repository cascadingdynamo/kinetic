/**
 * The one ending sequence of a window session (owner rule: quit, close and restart all end the
 * same way). `endRun` stops the agents' work, then saves (the last writes, bounded:
 * `finishQuitWrites`), flushes the log and marks the session clean. Every way out runs it, and
 * adds only its own exit:
 * - a closed window, Ctrl+C, SIGTERM, a shutdown: Electron's `app.quit()`, held in `before-quit`
 *   until `endRun` has finished (`holdQuitForWrites`), then let go on;
 * - the test driver: `exitAfterEnd`, then `app.exit(code)`;
 * - the smoke check (`smoke.ts`): `endRun`, then stdout drained and `app.exit(code)`;
 * - later, a restart: `endRun({ strict: true })`, then relaunch and exit.
 * The one exception is Windows logoff and shutdown (`session-end.ts`): Electron ends the process
 * as soon as that event's listeners return, so it writes everything synchronously instead.
 */

export interface EndRunSteps {
  /** Stops the agents' work (a no-op until M3's agent work lands). */
  stopAgents: () => Promise<void>;
  /** The last writes (`finishQuitWrites`): true once every one has landed. */
  finishWrites: () => Promise<boolean>;
  flushLog: () => Promise<void>;
  markClean: () => void;
}

/** Ends the run; true once every settings write landed. `strict`: throws when one didn't. */
export type EndRun = (o?: { strict?: boolean }) => Promise<boolean>;

export function makeEndRun(steps: EndRunSteps): EndRun {
  return async ({ strict = false } = {}) => {
    await steps.stopAgents();
    const written = await steps.finishWrites();
    await steps.flushLog();
    steps.markClean();
    if (strict && !written) throw new Error("settings writes still running at the end");
    return written;
  };
}

/**
 * `endRun`, then `beforeExit` (the test driver answers there), then the exit, which runs
 * whatever fails before it, so the app can't be left running: code 1 when the ending threw
 * (`beforeExit` is told the error, then it is thrown on), 0 otherwise.
 */
export async function exitAfterEnd(o: {
  endRun: EndRun;
  beforeExit?: ((written: boolean, error?: unknown) => Promise<void>) | undefined;
  exit: (code: number) => void;
}): Promise<void> {
  let written = false;
  let failed: { error: unknown } | undefined;
  try {
    written = await o.endRun();
  } catch (error) {
    failed = { error };
  }
  try {
    await o.beforeExit?.(written, failed?.error);
  } finally {
    o.exit(failed ? 1 : 0);
  }
  if (failed) throw failed.error;
}

/** The part of Electron's `app` the quit hold uses. */
export interface QuitApp {
  on(event: "before-quit", fn: (e: { preventDefault(): void }) => void): void;
  quit(): void;
}

/**
 * Holds every quit that goes through `before-quit` (a closed window, Ctrl+C, SIGTERM) until
 * `finish` (`endRun`) has ended, then quits again; `will-quit` can't wait. A quit made during
 * the wait joins it. The quit made after the wait passes once: the `before-quit` it lets
 * through arms the hold again, so a quit that then doesn't go through (a window's close held by
 * an open question, cancelled) runs the ending again the next time. An ending that throws is
 * told to `failed` and the quit still goes on.
 */
export function holdQuitForWrites(
  app: QuitApp,
  finish: () => Promise<unknown>,
  failed: (error: string) => void = () => {},
): void {
  /** The ending is running (a quit made meanwhile joins it). */
  let waiting = false;
  /** The ending is over: the next `before-quit` is the quit after it. */
  let finished = false;
  app.on("before-quit", (e) => {
    if (finished) {
      // this is the quit after the wait: let it go, and arm the hold for the next one
      finished = false;
      return;
    }
    e.preventDefault();
    if (waiting) return;
    waiting = true;
    void finish()
      .catch((error: unknown) => failed(String(error)))
      .finally(() => {
        waiting = false;
        finished = true;
        app.quit();
      });
  });
}
