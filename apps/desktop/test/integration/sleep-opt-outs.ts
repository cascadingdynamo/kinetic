/**
 * Sleeps the no-sleep guard (scripts/test/no-test-sleeps.test.ts) still allows, per file: how
 * many, and why. Every entry is a debt (issue #26): the guard fails when a file has more sleeps
 * than listed, and when it has fewer (lower the count), so this list only shrinks. A `sleep`
 * helper's own declaration counts as one.
 *
 * Instead of a sleep, wait for the effect: `app.settle()` after input, `app.waitFor(js)` or
 * `app.expectChange(js)` for a state, `ANIMATIONS_DONE` before a screenshot. A polling interval
 * inside a condition loop carries the `// wait-loop` marker instead of an entry here.
 */
export const SLEEP_OPT_OUTS: Record<string, { count: number; reason: string }> = {
  "apps/desktop/test/integration/app-checks.test.ts": {
    count: 5,
    reason:
      "deliberate timing in the hang and announce tests: the in-page churn is paced 60 ms apart " +
      "to test the 1 s announcement gap, and the responsiveness probe times setTimeout(0) five " +
      "times 100 ms apart (both are the measurement). Debt (#26): the 1500 ms wait for playback " +
      "to reach the hanging clip needs a 'draw() is running' signal from the preview worker.",
  },
  "apps/desktop/test/integration/app-crash.test.ts": {
    count: 6,
    reason:
      "not yet converted (#26): 'no crash dialog' absence checks wait 1500 ms after launch. " +
      "CrashDialog asks main once per launch (diagnostics:lastSession consumes its answer), so " +
      "the test cannot ask too; it needs a test hook saying the page has its answer.",
  },
  "apps/desktop/test/integration/app-kit-snapshots.test.ts": {
    count: 1,
    reason: "the point of the test: two captures 500 ms apart must be identical (time passing).",
  },
  "apps/desktop/test/integration/app-layout.test.ts": {
    count: 2,
    reason:
      "waits out the menu bar's own 300 ms window (MenuBar.tsx closedAt: a click on the title of " +
      "a menu that just closed does not reopen it) on purpose; the helper's declaration is the other.",
  },
  "apps/desktop/test/integration/app-playback.test.ts": {
    count: 2,
    reason:
      "waits out the menu bar's own 300 ms window (MenuBar.tsx closedAt) before reopening View, " +
      "on purpose; the helper's declaration is the other.",
  },
  "apps/desktop/test/integration/driver.ts": {
    count: 1,
    reason:
      "not yet converted (#26): crash-during-render kills the render host delayMs after starting " +
      "a frozen render; it needs the host to say the job has reached draw() instead.",
  },
};
