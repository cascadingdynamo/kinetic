/**
 * The settings writes, finished before the app exits (issue #113): a change made just before a
 * quit (the last project, a layout, a setting) would otherwise be lost while its write is still
 * on its way to a slow disk. The wait is bounded, so a write that never ends (a hung network
 * drive) can't hold the quit: it is logged, and the quit goes on with the old file whole.
 */

/** Real time the quit waits for the settings writes at most (as the app's ending bounds its stop). */
export const FLUSH_WAIT_MS = 5000;

/** Where a flush says what it couldn't finish (the diagnostics log). */
export type FlushLog = (message: string, data?: Record<string, unknown>) => void;

/**
 * Waits for every `waits` (each store's `whenWritten`) at most `boundMs` of real time. True once
 * all have ended; false, logged, when one failed or the bound passed first. Never throws.
 */
export async function flushStores(
  waits: readonly (() => Promise<void>)[],
  log: FlushLog,
  boundMs: number = FLUSH_WAIT_MS,
): Promise<boolean> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  try {
    const ended = await Promise.race([
      Promise.all(waits.map((w) => w())).then(() => true),
      new Promise<false>((r) => {
        bound = setTimeout(() => r(false), boundMs);
      }),
    ]);
    if (!ended) log("Settings writes still running at quit", { waitedMs: boundMs });
    return ended;
  } catch (e) {
    log("Settings writes failed at quit", { error: String(e) });
    return false;
  } finally {
    clearTimeout(bound);
  }
}

/** File steps one settings write takes at most through the io (`writeTextAtomic`): realpath,
    readlink (a dangling link), stat, writeFile, chmod, rename. The folder flush is not slowed. */
export const STEPS_PER_WRITE = 6;
/** Writes a store may still owe at a quit: the one in flight and the one folded behind it (each
    store folds its changes: `FoldedWrites`). */
export const WRITES_AT_QUIT = 2;
/** Project-local prefs check their folder before each write (`ensureFolder`): the first time
    lstat, mkdir, lstat, lstat, writeNew (the folder and its `.gitignore` made); after that lstat,
    lstat, writeNew. */
export const PREFS_FOLDER_STEPS = 5 + 3;

/**
 * The quit's bound when every file step first waits `slowMs` (the slow-disk mode,
 * `KINETIC_SLOW_IO`): `FLUSH_WAIT_MS` plus the steps the slowest store may still owe, each
 * `slowMs`. The stores flush side by side, so the slowest one sets it: project-local, with
 * 2 writes x 6 steps + 8 folder steps = 20 (the other stores owe 12). At 400 ms,
 * 5000 + 8000 = 13 000 ms.
 */
export function flushBoundMs(slowMs: number): number {
  return FLUSH_WAIT_MS + (WRITES_AT_QUIT * STEPS_PER_WRITE + PREFS_FOLDER_STEPS) * slowMs;
}

/**
 * A quit's last saves, the one sequence every way out runs: the window's bounds (a debounced save
 * run now: it only queues its write), then `flushStores`, whose one bound covers that write too,
 * so a hung disk can't hold the quit past it. True once every write has landed.
 */
export async function finishQuitWrites(o: {
  saveBounds: () => void;
  waits: readonly (() => Promise<void>)[];
  log: FlushLog;
  boundMs?: number;
}): Promise<boolean> {
  try {
    o.saveBounds();
  } catch (e) {
    o.log("Could not save the window's bounds at quit", { error: String(e) });
  }
  return flushStores(o.waits, o.log, o.boundMs);
}

/**
 * The app's quit, in order: the last saves (`finish`, true once every write landed), the log,
 * the clean-exit mark, then `beforeExit` (the test driver answers there) and the exit. The exit
 * runs whatever fails before it, so a quit can't hang: code 1 when a step before `beforeExit`
 * threw (it is told the error, then the error is thrown on), 0 otherwise.
 */
export async function runQuit(o: {
  finish: () => Promise<boolean>;
  flushLog: () => Promise<void>;
  markClean: () => void;
  beforeExit?: ((written: boolean, error?: unknown) => Promise<void>) | undefined;
  exit: (code: number) => void;
}): Promise<void> {
  let written = false;
  let failed: { error: unknown } | undefined;
  try {
    written = await o.finish();
    await o.flushLog();
    o.markClean();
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
