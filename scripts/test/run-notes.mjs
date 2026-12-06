/**
 * What a test run tells the integration runner beyond its exit code (#217 review, C1): one JSON
 * line per note in the file KINETIC_RUN_NOTES names (the runner sets it for each attempt; unset,
 * nothing is written). The run-notes reporter notes the run's end; a global setup's teardown
 * that fails notes itself through `failTeardown`. The runner runs a file the out-of-memory killer
 * hit once more only when these explain the whole failure (`oomRetry` in test-integration.mjs),
 * so a failure no test file shows (an unhandled error, a temp folder a test left, dist rebuilt
 * mid-run) is never retried away.
 */
import { appendFileSync } from "node:fs";

export const RUN_NOTES_VAR = "KINETIC_RUN_NOTES";

/** Appends one note, when the run has a notes file. */
export function noteRun(note, env = process.env) {
  const file = env[RUN_NOTES_VAR];
  if (!file) return;
  try {
    appendFileSync(file, `${JSON.stringify(note)}\n`);
  } catch {}
}

/** Fails a global setup's teardown: noted for the runner, then thrown as vitest expects. */
export function failTeardown(message) {
  noteRun({ kind: "teardown", message });
  throw new Error(message);
}
