import { RENAME_RETRY_MS } from "./atomic-file.js";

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
 * all have ended; false, logged, when one failed or the bound passed first. Never throws. It waits
 * only for the writes queued before the call (each `whenWritten` covers what its store had
 * queued then): a change asked for during the wait is not waited for.
 */
export async function flushStores(
  waits: readonly (() => Promise<void>)[],
  log: FlushLog,
  boundMs: number = FLUSH_WAIT_MS,
  /** The file steps under way (`traceIo`), named in the log when the bound passes. */
  running?: () => unknown,
  /** The shown bound, in a quit's hidden wait (#182): writes still running then are logged (with
      the steps under way) and waited for on, up to `boundMs`. */
  lateAfterMs?: number,
): Promise<boolean> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    if (lateAfterMs !== undefined && lateAfterMs < boundMs)
      late = setTimeout(
        () =>
          log("Settings writes outlived the shown bound: waiting on, hidden", {
            waitedMs: lateAfterMs,
            hiddenBoundMs: boundMs,
            ...(running ? { running: running() } : {}),
          }),
        lateAfterMs,
      );
    const ended = await Promise.race([
      Promise.all(waits.map((w) => w())).then(() => true),
      new Promise<false>((r) => {
        bound = setTimeout(() => r(false), boundMs);
      }),
    ]);
    if (!ended)
      log("Settings writes still running at quit", {
        waitedMs: boundMs,
        ...(running ? { running: running() } : {}),
      });
    return ended;
  } catch (e) {
    log("Settings writes failed at quit", { error: String(e) });
    return false;
  } finally {
    clearTimeout(bound);
    clearTimeout(late);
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
 * The one rule for every bound in the ending (the page's saves, the settings writes, the log):
 * `FLUSH_WAIT_MS`, plus what the slowest store may still owe at a quit.
 * - When every file step first waits `slowMs` (the slow-disk mode, `KINETIC_SLOW_IO`): the steps
 *   it owes, each `slowMs`. The stores flush side by side, so the slowest one sets it:
 *   project-local, with 2 writes x 6 steps + 8 folder steps = 20 (the other stores owe 12). At
 *   400 ms, 5000 + 8000 = 13 000 ms.
 * - On Windows: each owed write's rename may be retried for as long as an antivirus scan or the
 *   indexer holds the new file (`RENAME_RETRY_MS`, about 2 s), so 2 x 2050 ms more (#165).
 * Never a fixed number in one step and another in the next.
 */
export function flushBoundMs(
  slowMs: number,
  platform: NodeJS.Platform = process.platform,
  /** The base the owed steps go on: `FLUSH_WAIT_MS`, or `HIDDEN_WAIT_MS` (`hiddenWaitBoundMs`). */
  baseMs: number = FLUSH_WAIT_MS,
): number {
  const retries = platform === "win32" ? WRITES_AT_QUIT * RENAME_RETRY_TOTAL_MS : 0;
  return baseMs + (WRITES_AT_QUIT * STEPS_PER_WRITE + PREFS_FOLDER_STEPS) * slowMs + retries;
}

/**
 * The base of a quit's hidden wait (#182): once the page has saved and the window is hidden,
 * nothing frozen is on screen, so a write still running may take this long before the quit gives
 * up on it (and its change is lost). GitHub's Windows runners showed a single small write take
 * 12.9 s (#165); a user's disk under a scan can do the same.
 */
export const HIDDEN_WAIT_MS = 60_000;

/** The hidden wait's base in the integration tests (the test driver passes it): their runner's
    timeouts are 60 s, and a test's quit must end, by name, before them (the harness's hang
    guards). Still above the 12.9 s write stall the Windows runners showed (#165). */
export const TEST_HIDDEN_WAIT_MS = 15_000;

/** The writes' bound in a quit's hidden wait: the one rule (`flushBoundMs`) on `HIDDEN_WAIT_MS`.
    The process exits as soon as the writes land; it waits this long only for one still running. */
export function hiddenWaitBoundMs(
  slowMs: number,
  platform: NodeJS.Platform = process.platform,
  /** `HIDDEN_WAIT_MS`, or `TEST_HIDDEN_WAIT_MS` under the test driver. */
  baseMs: number = HIDDEN_WAIT_MS,
): number {
  return flushBoundMs(slowMs, platform, baseMs);
}

/** The longest a busy rename is retried (`RENAME_RETRY_MS` in all). */
const RENAME_RETRY_TOTAL_MS = RENAME_RETRY_MS.reduce((a, b) => a + b, 0);

/** The log's own short slice of the ending, after the one deadline the page's saves and the
    writes share (`makeEndRun`, end-run.ts). The log isn't on the slowed disk. */
export const LOG_SLICE_MS = 2000;

/** The whole ending's bound (a hang guard waiting for a quit uses it): the shown deadline
    (`flushBoundMs`), which the page may take all of to hand its saves to main, then a quit's
    hidden wait for the writes (`hiddenWaitBoundMs`), then the log's slice. A restart's ending
    (the writes' floor of half a bound past the deadline) is shorter. */
export function endingBoundMs(
  slowMs: number,
  platform: NodeJS.Platform = process.platform,
  hiddenBaseMs: number = HIDDEN_WAIT_MS,
): number {
  return (
    flushBoundMs(slowMs, platform) +
    hiddenWaitBoundMs(slowMs, platform, hiddenBaseMs) +
    LOG_SLICE_MS
  );
}

/**
 * The ending's last saves (the writes step of `endRun`, end-run.ts): the window's bounds (a
 * debounced save run now: it only queues its write), then `flushStores`, whose one bound covers
 * that write too, so a hung disk can't hold the ending past it. True once every write has landed.
 * `strict` (a restart, which must lose nothing): once they have, `saveRest` writes what is still
 * waiting and throws, naming it, when something couldn't be saved or is held in memory alone
 * (`SettingsService.flushOrThrow`, the project's local prefs); that gives false, logged with why.
 */
export async function finishQuitWrites(o: {
  saveBounds: () => void;
  waits: readonly (() => Promise<void>)[];
  log: FlushLog;
  boundMs?: number;
  strict?: boolean;
  saveRest?: () => void;
  /** The file steps under way (`traceIo`), for the log when the bound passes. */
  running?: () => unknown;
  /** A quit's hidden wait: the shown bound (`flushStores`' `lateAfterMs`). */
  lateAfterMs?: number;
}): Promise<boolean> {
  try {
    o.saveBounds();
  } catch (e) {
    o.log("Could not save the window's bounds at quit", { error: String(e) });
  }
  const landed = await flushStores(o.waits, o.log, o.boundMs, o.running, o.lateAfterMs);
  if (!landed || o.strict !== true || !o.saveRest) return landed;
  try {
    o.saveRest();
    return true;
  } catch (e) {
    o.log("Settings not saved at the end", { error: String(e) });
    return false;
  }
}
