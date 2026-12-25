/**
 * The sleeps the no-sleep guard (scripts/test/no-test-sleeps.test.ts, rules in
 * scripts/test/sleep-scan.ts) still allows, and the polling loops it has checked, per file: each
 * listed by the code on its line (trimmed, comments removed), with the reason. A line that holds
 * two sleeps, or a line repeated in the file, is listed once per sleep. The guard fails on a
 * sleep that is not listed and on a listed line the file no longer has, so both lists only
 * shrink. Each sleep entry is a debt (issue #26) unless its reason says why the time is the point.
 *
 * Instead of a sleep, wait for the effect: `app.settle()` after input, `app.waitFor(js)` or
 * `app.expectChange(js)` for a state, `app.whenSettled()` for a write, slide or render to finish,
 * `ANIMATIONS_DONE` before a screenshot.
 *
 * This file is not scanned: it holds the listed code as text.
 */
/** The lines (code, trimmed) a file may hold and why: the shape of sleep-scan.ts's SleepOptOut. */
type SleepOptOut = { reason: string; lines: string[] };

export const SLEEP_OPT_OUTS: Record<string, SleepOptOut> = {
  "apps/desktop/test/integration/app-driver.ts": {
    reason:
      "KINETIC_TEST_LIBRARY_DELAY_MS: the time is the point, a library read made slow on " +
      "purpose (a slow disk), so the chooser's first open is tested against a late read.",
    lines: ["await new Promise((r) => setTimeout(r, ms));"],
  },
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
  "apps/desktop/test/integration/app-export-smooth.test.ts": {
    reason:
      "a measurement run by hand, where the time is the point: playing as long without an export " +
      "as with one.",
    lines: ["await new Promise((r) => setTimeout(r, shortMs));"],
  },
  "apps/desktop/test/integration/app-kit-snapshots.test.ts": {
    reason: "the point of the test: two captures 500 ms apart must be identical (time passing).",
    lines: ["await new Promise((r) => setTimeout(r, 500));"],
  },
  "apps/desktop/test/integration/app-windows.test.ts": {
    reason:
      "the time is the measurement, in the page: a main-realm 100 ms timer must fire on time " +
      "while the main page is hidden (backgroundThrottling off, ADR 0016).",
    lines: ["setTimeout(tick, 100);", "setTimeout(tick, 100);"],
  },
  "apps/desktop/test/integration/export-editing.ts": {
    reason:
      "for measurements run by hand, where the time is the point: the pace of a hand's input.",
    lines: [
      "await new Promise((r) => setTimeout(r, STEP_MS));",
      "paced((n) => a.moveHeld([Math.round(x + sway(n) * w * reach), y])),",
      "const play = (about: About) => playing(() => measure(about, () => paced(() => {})));",
      "const { x, y, stretch } = await dragged(about, ruler, SCRUB);",
      "const { x, y, stretch } = await dragged(about, held, 0.5);",
      "paced((n) => {",
    ],
  },
};

const POLL = "await new Promise((r) => setTimeout(r, 100));";

/** Checked `// wait-loop` polls: each sits in a loop that exits on the state it polls. */
export const WAIT_LOOPS: Record<string, SleepOptOut> = {
  "apps/desktop/test/integration/electron-harness.ts": {
    reason:
      "processesGone: polls whether the quit app's other processes still run (a process's end " +
      "has no event for a process that isn't our child); bounded by PROCESSES_GONE_MS.",
    lines: ["await new Promise((r) => setTimeout(r, 25));"],
  },
  "apps/desktop/test/integration/app-harness.ts": {
    reason:
      "waitFor's own poll: the interval between reads of the condition, bounded by its deadline.",
    lines: ["await new Promise((r) => setTimeout(r, 10));"],
  },
  "apps/desktop/test/integration/app-driver.ts": {
    reason:
      "resizedTo (win(key).setBounds, setContentSize): polls the window's size until the window manager has applied it " +
      "(Electron has no event for it; a late first configure can put it back), asking again " +
      "meanwhile; bounded by SET_BOUNDS_WAIT_MS.",
    lines: ["await new Promise((r) => setTimeout(r, 10));"],
  },
  "apps/desktop/test/integration/own-display.ts": {
    reason:
      "start: polls the file's own kwin's socket until it takes a connection (kwin says nothing " +
      "when it is ready, as in the runner); ends when the compositor exits, bounded by START_MS.",
    lines: ["await new Promise((r) => setTimeout(r, 50));"],
  },
  "apps/desktop/test/integration/render-host.test.ts": {
    reason:
      "waitForLog and waitForReports poll files main writes (the session log, crash reports); " +
      "the test has no event from main for them, and the callers assert on what they return.",
    lines: [POLL, POLL],
  },
};
