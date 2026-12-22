/**
 * The one ending sequence of a window session (owner rule: quit, close and restart all end the
 * same way). `endRun` stops the agents' work, cancels the running jobs (`stopJobs`), has the page
 * save what it holds (its pending layout autosave, its settings writes not answered yet: `savePage`, bounded; a gone or crashed
 * page isn't waited for), then saves (the last writes, bounded: `finishQuitWrites`), flushes the
 * log and marks the session clean. Every way out runs it, and
 * adds only its own exit:
 * - a closed window, Ctrl+C, SIGTERM, a shutdown: Electron's `app.quit()`, held in `before-quit`
 *   until `endRun` has finished (`holdQuitForWrites`), then let go on; the window's close button
 *   becomes that quit (close-hold.ts `quitFirst`), so the page is still there to save;
 * - the test driver: `exitAfterEnd`, then `app.exit(code)`;
 * - the smoke check (`smoke.ts`): `endRun`, then stdout drained and `app.exit(code)`;
 * - a restart (`restart.ts`): `endRun({ strict: true })`, then relaunch and exit; a strict ending
 *   that fails throws, and the restart puts the session back to running.
 * Each tells `aboutToExit` once it will exit whatever comes: from then on a launch can't turn the
 * ending back (#147).
 * The one exception is Windows logoff and shutdown (`session-end.ts`): Electron ends the process
 * as soon as that event's listeners return, so it writes everything synchronously instead.
 */

export interface EndRunSteps {
  /** The ending's one bound (`flushBoundMs`), set when it starts: the page's saves and the writes
      share it, the writes never less than half (the log has its own slice, `LOG_SLICE_MS`). */
  boundMs: number;
  /** The clock (a test passes its own). */
  now?: () => number;
  /** Stops the agents' work (a no-op until M3's agent work lands). */
  stopAgents: () => Promise<void>;
  /** Cancels the running jobs (`jobs.ts`: imports) and waits until they have cleaned up after
      themselves, beside the page's saves and within the same bound. Never throws. */
  stopJobs?: (boundMs: number) => Promise<unknown>;
  /** The page saves what it holds within `boundMs` (`savePage`, page-ending.ts): false when it
      couldn't. */
  savePage: (boundMs: number) => Promise<boolean>;
  /** The window goes (hidden) as the ending starts: nothing in it is needed any more (the page
      still saves while hidden: its save is IPC and promises, no timer or frame), and a window
      frozen on screen while a slow page or disk is waited for looks hung (#165). */
  hideWindow?: () => void;
  /** The writes' bound in an ending that exits (a quit, or a restart a quit has joined), its
      window hidden and its page's saves handed to main (`hiddenWaitBoundMs`, #182); undefined
      (or unset): the shared deadline, as a restart's ending and a system quit have. Asked when
      the writes start. */
  hiddenBoundMs?: () => number | undefined;
  /** The last writes within `boundMs` (`finishQuitWrites`): true once every one has landed.
      `strict` (a restart): also true only when nothing is held in memory alone. `lateAfterMs`
      (a hidden wait): the bound they would have had otherwise, for the log. */
  finishWrites: (o: { strict: boolean; boundMs: number; lateAfterMs?: number }) => Promise<boolean>;
  flushLog: () => Promise<void>;
  markClean: () => void;
  /** A strict ending failed and nothing else is ending the app: the session runs on, so it is
      marked running again (not clean). */
  resumed?: () => void;
  /** The app exits now, whatever comes (`EndRun.aboutToExit`). */
  aboutToExit?: () => void;
}

/**
 * A strict ending (a restart) that a launch turned back (#147): not a failure to save, so the
 * restart answers it as cancelled (no "couldn't save" notice) and the app runs on with the
 * launch's folder open.
 */
export class TurnedBackError extends Error {
  constructor() {
    super("a launch turned the ending back");
    this.name = "TurnedBackError";
  }
}

/** Ends the run; true once the page's saves and every settings write landed. `strict`: throws
    when one didn't (or, for a restart, a change is held in memory alone). */
export type EndRunCall = (o?: { strict?: boolean }) => Promise<boolean>;

/** The session's one ending (`makeEndRun`). */
export interface EndRun extends EndRunCall {
  /**
   * The ending turns back (a launch came during it, #147): the waits for the page and the
   * writes end at once and the run answers false (a restart throws); the caller then runs on.
   * The writes still land in the background. Nothing when no ending runs.
   */
  turnBack(): void;
  /** The point of no return: every way out calls it once it will exit, whatever comes (a quit
      after its ending, the test driver's and the smoke check's exit, a restart's relaunch). */
  aboutToExit(): void;
}

/**
 * One ending at a time: a call while one runs joins it (a quit during a restart, or the other
 * way round), so the steps run once and the clean-exit mark is written once. A strict call that
 * joins makes the writes strict if they haven't started. A strict ending that fails throws to its
 * strict callers; it turns back (`resumed`) only when no lax caller (a quit, which ends the app
 * anyway) has joined, so a quit never exits with the session marked running.
 *
 * One deadline: `boundMs` from the start. The page's saves and the writes share it: the page may
 * take up to all of it to hand its saves to main (it never waits for main's disk, which the
 * writes step waits for). The writes get what is left and never less than half, so a page that
 * doesn't answer can't take their time. The window is hidden first, so a hung disk holds the
 * ending out of sight. A quit's writes then get the hidden wait (`hiddenBoundMs`, #182): the
 * process stays up, unseen, only while a write is still running; the whole ending is the shown
 * bound plus the hidden wait plus the log's slice at most (`endingBoundMs`). A launch during the
 * ending turns it back (`turnBack`).
 */
export function makeEndRun(steps: EndRunSteps): EndRun {
  let current:
    | {
        done: Promise<boolean>;
        strict: boolean;
        quitJoined: boolean;
        resumedOnce?: boolean;
        /** A launch turned it back (`turnBack`). */
        turned?: boolean;
        /** Resolves when the ending turns back (`turnBack`). */
        back: Promise<"back">;
        turnBack: () => void;
      }
    | undefined;
  const now = steps.now ?? Date.now;
  const call: EndRunCall = async ({ strict = false } = {}) => {
    let run = current;
    if (run) {
      // A strict call joining writes that already started (lax, a quit's) gets their looser
      // result: true once they landed, without the restart's check for what is held in memory
      // alone. The app is quitting anyway, so nothing is lost by the restart not happening.
      if (strict) run.strict = true;
      // A quit joining a restart: the restart's strict writes go on, but the quit wins the end
      // (the app exits, never turned back, `quitJoined`).
      else run.quitJoined = true;
    } else {
      let backNow: () => void = () => {};
      const back = new Promise<"back">((r) => {
        backNow = () => r("back");
      });
      const started: NonNullable<typeof current> = {
        done: Promise.resolve(true),
        strict,
        quitJoined: !strict,
        back,
        turnBack: () => {
          started.turned = true;
          backNow();
        },
      };
      /** `p`, or false once the ending turns back. */
      const unlessBack = async (p: Promise<boolean>) => (await Promise.race([p, back])) === true;
      started.done = (async () => {
        const deadline = now() + steps.boundMs;
        const left = () => Math.max(0, deadline - now());
        try {
          steps.hideWindow?.();
          await steps.stopAgents();
          // the page hands its saves to main (it doesn't wait for main's disk): the shown
          // deadline is all it gets, so a hung page costs that and no more
          const jobs = steps.stopJobs?.(left());
          const pageSaved = await unlessBack(steps.savePage(left()));
          if (jobs) await Promise.race([jobs, back]);
          // the writes' floor is half the bound, whatever came before them took. M3: the agents'
          // stop gets its own bounded slice before the deadline starts (it isn't part of it).
          const shownMs = Math.max(left(), steps.boundMs / 2);
          // A quit (or a restart a quit has joined) exits once its writes are done, and nobody
          // sees it wait: the window is hidden. So a write still running gets the hidden wait
          // (#182), not lost at the shown bound. A restart keeps the shown bound: one that fails
          // runs on, the change still in memory and the window back; so does a system quit.
          const hiddenMs = started.quitJoined ? steps.hiddenBoundMs?.() : undefined;
          // Turned back already (during the page's saves): the app runs on, so the writes step
          // is skipped. The queued writes land anyway; its New Project step would close the
          // creates again and abandon one still running, removing its folder.
          const written =
            started.turned !== true &&
            (await unlessBack(
              steps.finishWrites(
                hiddenMs !== undefined && hiddenMs > shownMs
                  ? { strict: started.strict, boundMs: hiddenMs, lateAfterMs: shownMs }
                  : { strict: started.strict, boundMs: shownMs },
              ),
            )) &&
            pageSaved;
          await steps.flushLog();
          steps.markClean();
          return written;
        } finally {
          current = undefined;
        }
      })();
      current = started;
      run = started;
    }
    const written = await run.done;
    if (strict && !written) {
      if (!run.quitJoined && !run.resumedOnce) {
        run.resumedOnce = true;
        steps.resumed?.();
      }
      throw run.turned === true
        ? new TurnedBackError()
        : new Error("settings not all saved at the end");
    }
    return written;
  };
  return Object.assign(call, {
    turnBack: () => current?.turnBack(),
    aboutToExit: () => steps.aboutToExit?.(),
  });
}

/**
 * The log's flush (an append the ending waits on), bounded so a hung disk can't hold the quit.
 * A flush still running at the bound is said on stderr (not in the log, which is what's stuck);
 * a flush that fails is the log's own business and says nothing here. `wait` is the clock
 * (a test passes a gate).
 */
export async function boundLogFlush(
  flush: () => Promise<void>,
  o: {
    /** The bound (`LOG_SLICE_MS`, the log's own slice of the ending). */
    boundMs: number;
    wait?: (ms: number) => Promise<void>;
    timedOut?: (ms: number) => void;
  },
): Promise<void> {
  const boundMs = o.boundMs;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref()));
  const timedOut =
    o.timedOut ??
    ((ms: number) => {
      process.stderr.write(`kinetic: the log was still being written ${ms} ms into the quit\n`);
    });
  let ended = false;
  const flushed = flush().then(
    () => {
      ended = true;
    },
    () => {
      ended = true;
    },
  );
  await Promise.race([flushed, wait(boundMs)]);
  if (!ended) timedOut(boundMs);
}

/**
 * `endRun`, then `beforeExit` (the test driver answers there), then the exit, which runs
 * whatever fails before it, so the app can't be left running: code 1 when the ending threw
 * (`beforeExit` is told the error, then it is thrown on), 0 otherwise.
 */
export async function exitAfterEnd(o: {
  /** The ending; its `aboutToExit` is called first: from the start this way out always exits. */
  endRun: EndRunCall & { aboutToExit?: () => void };
  beforeExit?: ((written: boolean, error?: unknown) => Promise<void>) | undefined;
  exit: (code: number) => void;
}): Promise<void> {
  let written = false;
  let failed: { error: unknown } | undefined;
  try {
    o.endRun.aboutToExit?.();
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
 * `finish` (`endRun`) has ended, then quits again; `will-quit` can't wait. First it asks the
 * close guard (`closeHeld`, close-hold.ts): when a question holds the window's close, the quit
 * won't happen, so nothing is ended (no agents stopped, no session marked clean in a live app)
 * and the quit goes on to be cancelled by the guard, as before. A system quit is never held. A
 * quit made during the wait joins it. The quit made after the wait passes once: the
 * `before-quit` it lets through arms the hold again. An ending that throws is told to `failed`
 * and the quit still goes on. An ending a launch turned back (`turnedBack`) runs on as one a
 * question cancelled does.
 */
export function holdQuitForWrites(
  app: QuitApp,
  finish: () => Promise<unknown>,
  o: {
    closeHeld?: () => boolean;
    /** The session runs on after all (a question opened during the ending): mark it running. */
    resumed?: () => void;
    failed?: (error: string) => void;
    /** The quit after the wait is let through: the windows' close that follows must pass. */
    lettingGo?: () => void;
    /** The ending turned back (a launch came during it, #147): the app runs on, as when a
        question opened during it. */
    turnedBack?: () => boolean;
    /** The ending is over and the app quits now (never told when it runs on): `aboutToExit`. */
    exiting?: () => void;
  } = {},
): void {
  const failed = o.failed ?? (() => {});
  const resumed = o.resumed ?? (() => {});
  let guardFailed = false;
  /** Asks the close guard; one that throws counts as "not held" (the ending must run), said once. */
  const closeHeld = () => {
    try {
      return o.closeHeld?.() ?? false;
    } catch (error) {
      if (!guardFailed) failed(String(error));
      guardFailed = true;
      return false;
    }
  };
  /** The ending is running (a quit made meanwhile joins it). */
  let waiting = false;
  /** The ending is over: the next `before-quit` is the quit after it. */
  let finished = false;
  app.on("before-quit", (e) => {
    if (finished) {
      // this is the quit after the wait: let it go, and arm the hold for the next one
      finished = false;
      o.lettingGo?.();
      return;
    }
    // a question holds the close: this quit will be cancelled, so end nothing
    if (!waiting && closeHeld()) return;
    e.preventDefault();
    if (waiting) return;
    waiting = true;
    void finish()
      .catch((error: unknown) => failed(String(error)))
      .finally(() => {
        waiting = false;
        if (closeHeld() || o.turnedBack?.() === true) {
          // A question opened while the ending ran (the close would be cancelled) or a launch
          // turned it back (#147): the app runs on. The session goes back to running, there is no quit again, and the hold is
          // armed for the next one. stopAgents is a no-op until M3: agent work added then must
          // make its stop resumable (or block input during the hold), since it was stopped.
          // the chain is voided: a resume that throws is logged, never an unhandled rejection
          try {
            resumed();
          } catch (error) {
            failed(String(error));
          }
          return;
        }
        try {
          o.exiting?.();
        } catch (error) {
          failed(String(error));
        }
        finished = true;
        app.quit();
      });
  });
}
