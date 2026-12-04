/**
 * A `FileIo` for tests that run on fake timers but touch the real disk. Fake time moves on only
 * while no file step is in flight: a step on a slow disk (Windows: a flush, a scanner on a new
 * file) would otherwise run out a test's budget of fake time before the disk is done. It never
 * waits on a fake timer (a delete or rename tried again waits on one, which only moving the clock
 * ends). Every `FileIo` step counts as in flight, not only the writes and renames: reads, checks
 * and deletes too. So does any other file request of this thread under way (Node's `FSReq*`
 * resources): the steps the app takes outside the seam on purpose (`syncFolder`'s folder flush)
 * or not through it yet (a stat, a backup check), and the test's own. A step still running after
 * `stepWaitMs` of real time fails the test, naming the step.
 *
 * Needs `vi.useFakeTimers` with `setImmediate` and `Date` left real.
 */
import { vi } from "vitest";
import { type FileIo, ioOf } from "../../../src/main/atomic-file.js";

/** Real time a settle waits at most for file work (a hung step fails the test, not this loop). */
export const STEP_WAIT_MS = 10_000;
/** The most fake time one step moves, when no timer is due sooner. */
export const MAX_STEP_MS = 1000;
/**
 * Real time a wait for `done()` gives work it cannot see (a module the runner loads, a reply
 * from another thread) when the app has no timer left to fire: moving the clock then could not
 * help, and jumping to the end would only fail the wait early.
 */
export const IDLE_WAIT_MS = 250;
/** Real ticks that let the promise chains a step started (or ended) run on. */
const TICKS = 20;

const realTick = () => new Promise<void>((r) => setImmediate(r));
/**
 * Requests of this thread under way, whoever made them (through the io or not): file requests
 * (`FSReqPromise`, `FSReqCallback`), handle closes (`CloseReq`, `FileHandleCloseReq`: a folder
 * flush ends with one) and other thread-pool requests (`…Request`, `…ReqWrap`). Long-lived
 * handles (timers, immediates, the runner's pipes) are not requests.
 */
const fsRequests = () =>
  process
    .getActiveResourcesInfo()
    .filter((r) => r.startsWith("FSReq") || /(Req|Request|ReqWrap)$/.test(r));
const nowMs = () => Number(process.hrtime.bigint() / 1_000_000n);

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
    readlink: counted("readlink"),
  };

  async function settle(): Promise<void> {
    const start = nowMs();
    for (let i = 0; i < TICKS; i++) await realTick();
    while (running.size > 0 || fsRequests().length > 0) {
      if (nowMs() - start >= stepWaitMs) {
        const steps = [...running.values(), ...(running.size > 0 ? [] : fsRequests())];
        throw new Error(`file step ${steps.join(", ")} still running after ${stepWaitMs} ms`);
      }
      await realTick();
    }
    for (let i = 0; i < TICKS; i++) await realTick();
  }

  /**
   * Runs the due timers one at a time, settling before each, until `ms` of fake time has passed
   * or `done()`. A timer of its own at `ms` marks the end, so the clock never passes it, and one
   * `MAX_STEP_MS` ahead caps each step. Steps cost one per timer or second, not one per 100 ms
   * (155 s of fake time took 1550 steps, past the unit tests' 5 s bound on a loaded machine).
   * When `waits` (a `done()` to wait for) and the app has no timer left, it first gives
   * `done()` up to `IDLE_WAIT_MS` of real time.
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
          const idle = nowMs();
          while (vi.getTimerCount() === 1 && !done() && nowMs() - idle < IDLE_WAIT_MS)
            await realTick();
          await settle();
          if (done()) break;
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
