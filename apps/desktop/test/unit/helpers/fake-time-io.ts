/**
 * A `FileIo` for tests that run on fake timers but touch the real disk. Fake time moves on only
 * while no file step is in flight: a step on a slow disk (Windows: a flush, a scanner on a new
 * file) would otherwise run out a test's budget of fake time before the disk is done. It never
 * waits on a fake timer (a delete or rename tried again waits on one, which only moving the clock
 * ends). Every `FileIo` step counts as in flight: reads, listings, checks and deletes as well as
 * writes. So does any other file request of this thread (an `async_hooks` record of every
 * `FSREQ*` request and file-handle close, from start to end): the steps the app takes outside
 * the seam on purpose (`syncFolder`'s folder flush) and the test's own. A step still running
 * after `stepWaitMs` of real time fails the test, naming the step.
 *
 * A wait for `done()` with no timer of the app's due and nothing in flight fails by name at once
 * (after one more settle): the work it waits on runs outside the io and this thread's file
 * requests, which the helper can't hold time for, and a real-time wait would only hide it.
 *
 * `hold(step)` stops steps of that name at a gate (still counted in flight) so a test can fire timers
 * while a write is half done (a lock retry during a rename): move time with `advanceWhileHeld`,
 * then `release()`. `advance` and `advanceUntil` refuse to run while a step is held, by name.
 *
 * `drain(quiet)` is for teardown, before `vi.useRealTimers()`: it lets every held step go and moves
 * fake time until the app's work has ended. Switching to real time first drops the fake timers
 * that work waits on (a delete tried again), so it would never end, and a wait for it in any later
 * test of the file would hang (#188).
 *
 * Needs `vi.useFakeTimers` with `setImmediate` and `Date` left real.
 */
import { createHook } from "node:async_hooks";
import { vi } from "vitest";
import { type FileIo, ioOf } from "../../../src/main/atomic-file.js";
import { UNIT_STEP_BOUND_MS, UNIT_WAIT_CAP_MS } from "../../helpers/test-timeouts.js";

/**
 * Real time a settle waits with no file step ending (a hung step fails the test, not this loop):
 * the unit step bound, half the smaller of a test's and a hook's bound (from the same file the
 * vitest config reads them from), so a step hung in a test body or in a hook (a teardown's
 * `drain`) fails naming the step before the runner's unnamed timeout.
 */
export const STEP_WAIT_MS = UNIT_STEP_BOUND_MS;
/**
 * Real time one settle takes at most in all, progress or not (`UNIT_WAIT_CAP_MS`): with the step
 * bound restarting on each step that ends, a hang after seconds of progress would otherwise
 * reach the runner's timeout first.
 */
export const SETTLE_CAP_MS = UNIT_WAIT_CAP_MS;
/** The most fake time one step moves, when no timer is due sooner. */
export const MAX_STEP_MS = 1000;
/** Real ticks that let the promise chains a step started (or ended) run on. */
const TICKS = 20;

const realTick = () => new Promise<void>((r) => setImmediate(r));
const nowMs = () => Number(process.hrtime.bigint() / 1_000_000n);

/**
 * File requests of this thread under way, whoever made them (through the io or not), by id:
 * `FSREQCALLBACK` (a readFile without an encoding is one, and `getActiveResourcesInfo` does not
 * list it), `FSREQPROMISE`, and `FILEHANDLECLOSEREQ` (a folder flush ends with one). Tracked from
 * the first `fakeTimeIo()` on: the hook slows every promise a little, so only tests that use it pay.
 */
const fileRequests = new Map<number, string>();
/** File requests ended so far: progress, for settle's no-progress bound. */
let requestsEnded = 0;
let tracking = false;
function trackFileRequests(): void {
  if (tracking) return;
  tracking = true;
  createHook({
    init(id, type) {
      if (type.startsWith("FSREQ") || type === "FILEHANDLECLOSEREQ") fileRequests.set(id, type);
    },
    destroy(id) {
      if (fileRequests.delete(id)) requestsEnded++;
    },
  }).enable();
}

/** A hold on one kind of step (`FakeTimeIo.hold`). */
export interface Gate {
  /** Resolves once a step has reached the gate and waits there. */
  reached: Promise<void>;
  /** Steps waiting at the gate now. */
  waiting(): number;
  /** Lets the waiting steps go on, and every later step of that name straight through. */
  release(): void;
}

export interface FakeTimeIo {
  io: FileIo;
  /** File steps under way now. */
  busy(): number;
  /** Lets real file steps finish (and what they started run on); never moves fake time. */
  settle(): Promise<void>;
  /**
   * Stops steps named `step` at a gate until `release()`. They still count as in flight (`busy`)
   * but never keep fake time still: only `advanceWhileHeld` moves time meanwhile.
   */
  hold(step: keyof FileIo): Gate;
  /** As `advance`, with held steps left waiting at their gates (the others still settle first). */
  advanceWhileHeld(ms: number): Promise<void>;
  /** Moves fake time on by `ms`, from one due timer to the next, settling before each. */
  advance(ms: number): Promise<void>;
  /** As `advance`, stopping once `done()` (at most `ms`); false if it never was. */
  advanceUntil(done: () => boolean, ms: number): Promise<boolean>;
  /** Moves fake time only between file steps. Throws if `p` is still pending after `ms`. */
  run<T>(p: Promise<T>, ms?: number): Promise<T>;
  /**
   * Teardown: lets every held step go, then moves fake time on until `quiet()` (the app's own
   * "work ended" wait, asked again until it ends with the clock still) resolves. Fails by name
   * when it has not after `ms` of fake time. Timers that have not fired stay: work they would
   * start has not begun, and switching to real time drops them.
   */
  drain(quiet: () => Promise<unknown>, ms?: number): Promise<void>;
}

export function fakeTimeIo(
  inner: Partial<FileIo> = {},
  {
    stepWaitMs = STEP_WAIT_MS,
    settleCapMs = SETTLE_CAP_MS,
    now = nowMs,
  }: {
    stepWaitMs?: number;
    settleCapMs?: number;
    /** The real clock the bounds read (a test of the bounds passes its own). */
    now?: () => number;
  } = {},
): FakeTimeIo {
  trackFileRequests();
  const base = ioOf(inner);
  const running = new Map<symbol, string>();
  /** Steps of this io ended so far: progress, for settle's no-progress bound. */
  let stepsEnded = 0;
  /** The steps of `running` waiting at a gate: they wait for the test, not for the disk. */
  const heldSteps = new Map<symbol, string>();
  const gates = new Map<string, { opened: Promise<void>; arrive: () => void; open: () => void }>();
  const counted =
    <K extends keyof FileIo>(name: K) =>
    async (...args: Parameters<FileIo[K]>): Promise<Awaited<ReturnType<FileIo[K]>>> => {
      const id = Symbol(name);
      running.set(id, name);
      try {
        const gate = gates.get(name);
        if (gate) {
          heldSteps.set(id, name);
          gate.arrive();
          await gate.opened;
        }
        heldSteps.delete(id);
        const step = base[name] as (...a: unknown[]) => Promise<Awaited<ReturnType<FileIo[K]>>>;
        return await step.apply(base, args);
      } finally {
        heldSteps.delete(id);
        running.delete(id);
        stepsEnded++;
      }
    };
  const io: FileIo = {
    rename: counted("rename"),
    writeFile: counted("writeFile"),
    writeNew: counted("writeNew"),
    readFile: counted("readFile"),
    rm: counted("rm"),
    realpath: counted("realpath"),
    stat: counted("stat"),
    access: counted("access"),
    chmod: counted("chmod"),
    unlink: counted("unlink"),
    link: counted("link"),
    lstat: counted("lstat"),
    mkdir: counted("mkdir"),
    readdir: counted("readdir"),
    firstEntry: counted("firstEntry"),
    readlink: counted("readlink"),
    rmdir: counted("rmdir"),
    open: counted("open"),
    stamp: counted("stamp"),
    freeBytes: counted("freeBytes"),
  };

  const inFlight = () => running.size > heldSteps.size || fileRequests.size > 0;

  function hold(step: keyof FileIo): Gate {
    if (gates.has(step)) throw new Error(`step ${step} is already held`);
    let arrive = () => {};
    let open = () => {};
    const reached = new Promise<void>((r) => {
      arrive = r;
    });
    const opened = new Promise<void>((r) => {
      open = r;
    });
    const gate = { opened, arrive, open };
    gates.set(step, gate);
    return {
      reached,
      waiting: () => [...heldSteps.values()].filter((n) => n === step).length,
      release() {
        if (gates.get(step) === gate) gates.delete(step);
        open();
      },
    };
  }

  const assertNoneHeld = () => {
    if (heldSteps.size > 0)
      throw new Error(
        `step ${[...heldSteps.values()].join(", ")} is held: use advanceWhileHeld, or release it first`,
      );
  };

  /** Until a whole window of `TICKS` ends with nothing in flight: a step one ends can start another. */
  async function settle(): Promise<void> {
    // a no-progress bound: it starts again whenever a step or a file request ends, so only a
    // step that hangs (nothing ends for stepWaitMs) fails, however much work a settle has; and
    // the whole settle is capped, so the named failure still comes before the runner's timeout
    const begun = now();
    let start = begun;
    let ended = stepsEnded + requestsEnded;
    for (;;) {
      for (let i = 0; i < TICKS; i++) await realTick();
      if (!inFlight()) return;
      while (inFlight()) {
        if (stepsEnded + requestsEnded !== ended) {
          ended = stepsEnded + requestsEnded;
          start = now();
        }
        const t = now();
        // timing-budget: hang bounds (no step ending; the whole settle), not speed claims
        const stalled = t - start >= stepWaitMs;
        if (stalled || t - begun >= settleCapMs) {
          const steps =
            running.size > heldSteps.size
              ? [...running].filter(([id]) => !heldSteps.has(id)).map(([, n]) => n)
              : [...fileRequests.values()];
          throw new Error(
            stalled
              ? `file step ${steps.join(", ")} still running after ${stepWaitMs} ms with no step ending`
              : `file step ${steps.join(", ")} still running after ${settleCapMs} ms of settling in all`,
          );
        }
        await realTick();
      }
    }
  }

  /**
   * Nothing of the app's is due and nothing is in flight, yet `done()` is false: one more settle
   * (a whole window of ticks with nothing in flight), then, if that changed nothing, it fails by
   * name at once. Waiting real time here would hide the work: what `done()` waits on must be an
   * io step, a file request of this thread or a timer, so the helper can hold time for it.
   */
  async function idle(done: () => boolean): Promise<void> {
    await settle();
    if (!done() && vi.getTimerCount() === 1 && !inFlight())
      throw new Error("no timer due and no file step in flight: work outside the io?");
  }

  /**
   * Runs the due timers one at a time, settling before each, until `ms` of fake time has passed
   * or `done()`. A timer of its own at `ms` marks the end, so the clock never passes it, and one
   * `MAX_STEP_MS` ahead caps each step. Steps cost one per timer or second, not one per 100 ms
   * (155 s of fake time took 1550 steps, past the unit tests' 5 s bound on a loaded machine).
   * When `waits` (a `done()` to wait for) and the app has no timer left, moving the clock can't
   * help: it settles once more, then fails by name (`idle`).
   */
  async function until(
    done: () => boolean,
    ms: number,
    waits: boolean,
    whileHeld = false,
  ): Promise<boolean> {
    let end = false;
    const mark = setTimeout(() => {
      end = true;
    }, ms);
    try {
      await settle();
      while (!end && !done()) {
        if (!whileHeld) assertNoneHeld();
        // only the end mark is left: nothing of the app's is due, so time is not what it waits on
        if (waits && vi.getTimerCount() === 1) {
          await idle(done);
          if (done()) break;
          if (vi.getTimerCount() === 1) continue; // a step ran: look again
        }
        const step = setTimeout(() => {}, MAX_STEP_MS);
        await vi.advanceTimersToNextTimerAsync();
        clearTimeout(step);
        await settle();
        if (!whileHeld) assertNoneHeld();
      }
      // what else is due at `ms` itself, as advanceTimersByTime would run it
      if (end && !done()) {
        await vi.advanceTimersByTimeAsync(0);
        await settle();
      }
    } finally {
      clearTimeout(mark);
    }
    return done();
  }

  const advanceUntil = (done: () => boolean, ms: number) => until(done, ms, true);
  const advance = async (ms: number) => {
    await until(() => false, ms, false);
  };

  const advanceWhileHeld = async (ms: number) => {
    await until(() => false, ms, false, true);
  };

  async function run<T>(p: Promise<T>, ms = 10_000): Promise<T> {
    let done = false;
    const end = () => {
      done = true;
    };
    void p.then(end, end);
    if (!(await advanceUntil(() => done, ms)))
      throw new Error(`run: the work had not ended after ${ms} ms of fake time`);
    return p;
  }

  async function drain(quiet: () => Promise<unknown>, ms = 60_000): Promise<void> {
    for (const gate of gates.values()) gate.open();
    gates.clear();
    let over = false;
    const mark = setTimeout(() => {
      over = true;
    }, ms);
    try {
      for (;;) {
        let ended = false;
        let failed: { error: unknown } | undefined;
        const end = () => {
          ended = true;
        };
        void quiet().then(end, (error: unknown) => {
          failed = { error };
          end();
        });
        await settle();
        // the app's own wait failed: that is the test's failure, not an end of the work
        if (failed)
          throw new Error(
            `drain: the app's work ended with an error: ${failed.error instanceof Error ? failed.error.message : String(failed.error)}`,
            { cause: failed.error },
          );
        // ended with the clock still: nothing a timer of the last step started is left running
        if (ended) return;
        if (over)
          throw new Error(`drain: the app's work had not ended after ${ms} ms of fake time`);
        await advanceUntil(() => ended || over, ms);
      }
    } finally {
      clearTimeout(mark);
    }
  }

  return {
    io,
    run,
    drain,
    busy: () => running.size,
    settle,
    hold,
    advance,
    advanceWhileHeld,
    advanceUntil,
  };
}
