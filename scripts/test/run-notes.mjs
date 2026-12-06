/**
 * What a test run tells the integration runner beyond its exit code (#217 review, C1): one JSON
 * line per note in the file KINETIC_RUN_NOTES names (the runner sets it for each attempt; unset,
 * nothing is written). The run-notes reporter notes the run's end; a global setup's teardown
 * that fails notes itself through `failTeardown`, and the one that runs last throws it. The runner runs a file the out-of-memory killer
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

// the teardown failures not thrown yet: on globalThis, as each global setup file may load its own
// copy of this module
const FAILED = Symbol.for("kinetic.teardownFailures");

/**
 * Fails a global setup's teardown: noted for the runner and kept, not thrown. vitest stops a
 * project's teardowns at the first that throws, so a throw here would skip the teardowns after it
 * (a dist check that fails would leave tmp-guard's unrun, #217 review N2). The teardown that runs
 * last (`throwTeardownFailures`, from teardown-done.ts) throws them all.
 */
export function failTeardown(message) {
  noteRun({ kind: "teardown", message });
  globalThis[FAILED] ??= [];
  globalThis[FAILED].push(message);
}

/** Throws every teardown failure kept so far, once; does nothing when there is none. */
export function throwTeardownFailures() {
  const failed = globalThis[FAILED] ?? [];
  globalThis[FAILED] = [];
  if (failed.length) throw new Error(failed.join("\n\n"));
}
