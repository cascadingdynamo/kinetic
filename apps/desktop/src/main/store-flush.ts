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
