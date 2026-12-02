/**
 * The sleeps the no-sleep guard (scripts/test/no-test-sleeps.test.ts, rules in
 * scripts/test/sleep-scan.ts) still allows, and the polling loops it has checked, per file: each
 * listed by the code on its line (trimmed, comments removed), with the reason. A line that holds
 * two sleeps, or a line repeated in the file, is listed once per sleep. The guard fails on a
 * sleep that is not listed and on a listed line the file no longer has, so both lists only
 * shrink. Each sleep entry is a debt (issue #26) unless its reason says why the time is the point.
 *
 * Instead of a sleep, wait for the effect: `app.settle()` after input, `app.waitFor(js)` or
 * `app.expectChange(js)` for a state, `ANIMATIONS_DONE` before a screenshot.
 *
 * This file is not scanned: it holds the listed code as text.
 */
/** The lines (code, trimmed) a file may hold and why: the shape of sleep-scan.ts's SleepOptOut. */
type SleepOptOut = { reason: string; lines: string[] };

const MENU_WINDOW =
  "waits out the menu bar's own 300 ms window on purpose (MenuBar.tsx closedAt: a click on the " +
  "title of a menu that just closed does not reopen it); the `sleep` helper's declaration is " +
  "listed with it.";

export const SLEEP_OPT_OUTS: Record<string, SleepOptOut> = {
  "apps/desktop/test/integration/app-checks.test.ts": {
    reason:
      "deliberate timing, in the page, where the time is the measurement: the announce test's " +
      "churn is paced 60 ms apart to test the 1 s announcement gap, and the hang test's " +
      "responsiveness probe times a zero-delay timer five times, 100 ms apart.",
    lines: [
      "for (const k of [1, 2, 3, 4, 5]) { window.__churn(k); await new Promise((r) => setTimeout(r, 60)); }",
      "await new Promise((r) => setTimeout(r, 0));",
      "await new Promise((r) => setTimeout(r, 100));",
    ],
  },
  "apps/desktop/test/integration/app-crash.test.ts": {
    reason:
      "not yet converted (#26): 'no crash dialog' absence checks wait 1500 ms after launch. " +
      "CrashDialog asks main once per launch (diagnostics:lastSession consumes its answer), so " +
      "the test cannot ask too; it needs a test hook saying the page has its answer.",
    lines: Array(6).fill("await new Promise((r) => setTimeout(r, 1500));"),
  },
  "apps/desktop/test/integration/app-drag.test.ts": {
    reason:
      "deliberate timing, where the time is the point: a panel is held mid-drag for 6 s, longer " +
      "than a toast's 5 s, to show the toast's timer waits for the drop.",
    lines: ["await new Promise((r) => setTimeout(r, 6000));"],
  },
  "apps/desktop/test/integration/app-kit-snapshots.test.ts": {
    reason: "the point of the test: two captures 500 ms apart must be identical (time passing).",
    lines: ["await new Promise((r) => setTimeout(r, 500));"],
  },
  "apps/desktop/test/integration/app-layout.test.ts": {
    reason: MENU_WINDOW,
    lines: [
      "const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));",
      "await sleep(350);",
    ],
  },
  "apps/desktop/test/integration/app-playback.test.ts": {
    reason:
      `${MENU_WINDOW} The wait is inside openView (reopens View), so openView is a sleep ` +
      "helper and its two calls are listed too.",
    lines: [
      "const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));",
      "await sleep(400);",
      "await openView();",
      "await openView();",
    ],
  },
  "apps/desktop/test/integration/driver.ts": {
    reason:
      "not yet converted (#26): crash-during-render kills the render host delayMs after starting " +
      "a frozen render; it needs the host to say the job has reached draw() instead. The wait " +
      "sits in handle(), the driver's command switch, so its one call is listed too.",
    lines: ["await new Promise((r) => setTimeout(r, c.delayMs));", "handle(m).then("],
  },
};

const POLL = "await new Promise((r) => setTimeout(r, 100));";

/** Checked `// wait-loop` polls: each sits in a loop that exits on the state it polls. */
export const WAIT_LOOPS: Record<string, SleepOptOut> = {
  "apps/desktop/test/integration/app-harness.ts": {
    reason:
      "waitFor's own poll: the interval between reads of the condition, bounded by its deadline.",
    lines: ["await new Promise((r) => setTimeout(r, 10));"],
  },
  "apps/desktop/test/integration/app-layout.test.ts": {
    reason:
      "settledRect: polls until the dock shows the same rect twice with no animation or slide " +
      "running (a stable picture has no single event to wait on).",
    lines: ["await new Promise((r) => setTimeout(r, 50));"],
  },
  "apps/desktop/test/integration/render-host.test.ts": {
    reason:
      "waitForLog and waitForReports poll files main writes (the session log, crash reports); " +
      "the test has no event from main for them, and the callers assert on what they return.",
    lines: [POLL, POLL],
  },
};
