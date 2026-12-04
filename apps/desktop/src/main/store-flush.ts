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
/** Writes a store may still owe at a quit: the one in flight and the one folded behind it. */
export const WRITES_AT_QUIT = 2;
/** Project-local prefs' folder steps before its write (`ensureFolder`): lstat, mkdir, lstat,
    lstat, writeNew. */
export const PREFS_FOLDER_STEPS = 5;

/**
 * The quit's bound when every file step first waits `slowMs` (the slow-disk mode,
 * `KINETIC_SLOW_IO`): `FLUSH_WAIT_MS` plus the steps a store may still owe, each `slowMs`. The
 * stores flush side by side, so it is one store's worth: 2 x 6 + 5 = 17 steps (at 400 ms,
 * 5000 + 6800 = 11 800 ms).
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
