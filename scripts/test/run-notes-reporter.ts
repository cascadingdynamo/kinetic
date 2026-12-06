/**
 * A vitest reporter that notes the run's end for the integration runner (run-notes.ts): why it
 * ended, how many unhandled errors it had (a failure no test file shows), and its failed files by
 * name. The runner adds it beside the run's own reporters (`withReport` in test-integration.mjs).
 */
import { basename } from "node:path";
import type { Reporter, TestModule, TestRunEndReason } from "vitest/node";
import { noteRun } from "./run-notes.mjs";

export default class RunNotesReporter implements Reporter {
  onTestRunEnd(
    modules: readonly TestModule[],
    unhandled: readonly unknown[],
    reason: TestRunEndReason,
  ): void {
    noteRun({
      kind: "run",
      reason,
      unhandled: unhandled.length,
      failed: modules
        .filter((m) => m.state() === "failed")
        .map((m) => basename(m.moduleId.split("\\").join("/"))),
    });
  }
}
