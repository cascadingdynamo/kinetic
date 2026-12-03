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
/** Real ticks that let the promise chains a step started (or ended) run on. */
const TICKS = 20;

const realTick = () => new Promise<void>((r) => setImmediate(r));
/** File requests of this thread under way, whoever made them (through the io or not). */
const fsRequests = () =>
  process
    .getActiveResourcesInfo()
    .filter((r) => r.startsWith("FSReq") || r === "FileHandleCloseReq");
const nowMs = () => Number(process.hrtime.bigint() / 1_000_000n);

export interface FakeTimeIo {
  io: FileIo;
  /** File steps under way now. */
  busy(): number;
  /** Lets real file steps finish (and what they started run on); never moves fake time. */
  settle(): Promise<void>;
  /** Moves fake time on by `ms`, in 100 ms steps, settling after each. */
  advance(ms: number): Promise<void>;
  /** Moves fake time on, in 100 ms steps, until `done()` (at most `ms`); false if it never was. */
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

  async function advance(ms: number): Promise<void> {
    for (let t = 0; t < ms; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      await settle();
    }
  }

  async function advanceUntil(done: () => boolean, ms: number): Promise<boolean> {
    for (let t = 0; t < ms && !done(); t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      await settle();
    }
    return done();
  }

  return { io, busy: () => running.size, settle, advance, advanceUntil };
}
