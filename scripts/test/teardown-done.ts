/**
 * The global setup listed first in every vitest project (vitest.config.ts), so its teardown runs
 * last: vitest runs a project's teardowns in reverse and stops at the first that throws. Its note
 * says every other teardown ended cleanly, however one could fail (through failTeardown or not).
 * The integration runner reruns a file the out-of-memory killer hit only with this note
 * (`oomRetry` in test-integration.mjs; #217 review, N1). It also throws the failures the other
 * teardowns kept through failTeardown, once they have all run (N2).
 */
import { noteRun, throwTeardownFailures } from "./run-notes.mjs";

export default function setup(): () => void {
  return () => {
    // the failures the other teardowns kept (failTeardown), thrown here so they all ran first
    throwTeardownFailures();
    noteRun({ kind: "teardown-done" });
  };
}
