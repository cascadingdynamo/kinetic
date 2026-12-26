/**
 * The test projects' time bounds (unit, contract, integration), set in `vitest.config.ts` from
 * here, so a test helper can keep its own hang bound below them: its named failure ("file step rename still
 * running") must end the test before the runner's unnamed "Hook timed out" (fakeTimeIo's
 * `STEP_WAIT_MS`, which is `UNIT_STEP_BOUND_MS`).
 */

/**
 * A unit test's bound. Several make throwaway git repos and spawn git dozens of times; on Windows
 * a process start costs several times what it does on Linux, and on the CI runner the size
 * report's test took 2.9 s in one run and over vitest's 5 s default in the next. The bound only
 * catches a hung test, so Windows gets more room instead of a flaky failure.
 */
export const UNIT_TIMEOUT_MS = process.platform === "win32" ? 20_000 : 5000;

/** A unit hook's bound (vitest's default, named here so helpers can stay under it). */
export const UNIT_HOOK_TIMEOUT_MS = 10_000;

/**
 * The longest real time a test helper waits for one step before failing it by name: half the
 * smaller of the two bounds above, so a step hung in a test body (5 s on Linux) or in a hook
 * (10 s) fails naming the step, with room to spare, before the runner's unnamed timeout.
 */
export const UNIT_STEP_BOUND_MS = Math.min(UNIT_TIMEOUT_MS, UNIT_HOOK_TIMEOUT_MS) / 2;

/**
 * The longest real time one wait of a test helper may take in all, however much progress it
 * sees (fakeTimeIo's settle restarts its step bound on every step that ends): four fifths of the
 * smaller bound, so a hang that follows a long run of progress still fails by name before the
 * runner's unnamed timeout.
 */
export const UNIT_WAIT_CAP_MS = (Math.min(UNIT_TIMEOUT_MS, UNIT_HOOK_TIMEOUT_MS) * 4) / 5;

/**
 * An integration test's and hook's bound: each launches Electron and renders or encodes real
 * frames. Tests compare their own named waits to these (they must end first), never to a copy
 * of the number.
 */
export const INTEGRATION_TIMEOUT_MS = 60_000;
export const INTEGRATION_HOOK_TIMEOUT_MS = 60_000;

/** Serial file steps allowed for one project edit, including lock and release.
    write-lock.test.ts checks this on the real write path with a simulated slow disk. */
export const PROJECT_WRITE_STEPS = 20;

/** File steps the app's look at project.json and the agent notes adds to each of several edits in
    a row: measured on a 400 ms disk, where twenty took 22 steps each. */
const LOOK_STEPS = 4;

/**
 * How much longer `writes` project writes take in the slow-disk mode (`slowMs` each file step,
 * `app.slowIoMs()`): what a bound that waits them out adds. 0 on a normal disk.
 */
export function slowWritesMs(writes: number, slowMs: number): number {
  return writes * (PROJECT_WRITE_STEPS + LOOK_STEPS) * slowMs;
}

/** File steps of importing one file under 1 MB: 35 each measured for one to four files.
    import-files.test.ts checks this on the real import. */
export const IMPORT_FILE_STEPS = 40;

/** An import also checks each listed path (7 steps measured for assets/images/name.png).
    The project write is counted separately. */
export function slowImportMs(files: number, slowMs: number, listed = 0): number {
  return (files * IMPORT_FILE_STEPS + listed * 8) * slowMs;
}

/** The locked save checks the chosen path. Find also checks the old path three times, the
    picked folder and its parents, and each missing neighbour. See find-file.test.ts. */
export function slowRelinkMs(listed: number, action: "find" | "replace", slowMs: number): number {
  const search = action === "find" ? 20 + 2 * (listed - 1) : 0;
  return slowImportMs(1, slowMs, listed) + (5 + search) * slowMs;
}
