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
 * Needs `vi.useFakeTimers` with `setImmediate` and `Date` left real.
 */
import { createHook } from "node:async_hooks";
import { vi } from "vitest";
import { type FileIo, ioOf } from "../../../src/main/atomic-file.js";

/** Real time a settle waits at most for file work (a hung step fails the test, not this loop). */
export const STEP_WAIT_MS = 10_000;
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
let tracking = false;
function trackFileRequests(): void {
  if (tracking) return;
  tracking = true;
  createHook({
    init(id, type) {
      if (type.startsWith("FSREQ") || type === "FILEHANDLECLOSEREQ") fileRequests.set(id, type);
    },
    destroy(id) {
      fileRequests.delete(id);
    },
  }).enable();
}

export interface FakeTimeIo {
  io: FileIo;
  /** File steps under way now. */
  busy(): number;
  /** Lets real file steps finish (and what they started run on); never moves fake time. */
  settle(): Promise<void>;
  /** Moves fake time on by `ms`, from one due timer to the next, settling before each. */
  advance(ms: number): Promise<void>;
  /** As `advance`, stopping once `done()` (at most `ms`); false if it never was. */
  advanceUntil(done: () => boolean, ms: number): Promise<boolean>;
}

export function fakeTimeIo(
  inner: Partial<FileIo> = {},
  { stepWaitMs = STEP_WAIT_MS }: { stepWaitMs?: number } = {},
): FakeTimeIo {
  trackFileRequests();
  const base = ioOf(inner);
  const running = new Map<symbol, string>();
  const counted =
    <K extends keyof FileIo>(name: K) =>
    async (...args: Parameters<FileIo[K]>): Promise<Awaited<ReturnType<FileIo[K]>>> => {
      const id = Symbol(name);
      running.set(id, name);
      try {
        const step = base[name] as (...a: unknown[]) => Promise<Awaited<ReturnType<FileIo[K]>>>;
        return await step.apply(base, args);
      } finally {
        running.delete(id);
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
  };

  const inFlight = () => running.size > 0 || fileRequests.size > 0;

  /** Until a whole window of `TICKS` ends with nothing in flight: a step one ends can start another. */
  async function settle(): Promise<void> {
    const start = nowMs();
    for (;;) {
      for (let i = 0; i < TICKS; i++) await realTick();
      if (!inFlight()) return;
      while (inFlight()) {
        // timing-budget: a hang bound (10 s for one file step), not a speed claim
        if (nowMs() - start >= stepWaitMs) {
          const steps = running.size > 0 ? [...running.values()] : [...fileRequests.values()];
          throw new Error(`file step ${steps.join(", ")} still running after ${stepWaitMs} ms`);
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
  async function until(done: () => boolean, ms: number, waits: boolean): Promise<boolean> {
    let end = false;
    const mark = setTimeout(() => {
      end = true;
    }, ms);
    try {
      await settle();
      while (!end && !done()) {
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

  return { io, busy: () => running.size, settle, advance, advanceUntil };
}
