/**
 * A vitest reporter that notes the run's end for the integration runner (run-notes.ts): why it
 * ended, how many unhandled errors it had (a failure no test file shows), its failed files by
 * name, and every error each of them holds. The runner adds it beside the run's own reporters (`withReport` in test-integration.mjs).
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
    const failed = modules.filter((m) => m.state() === "failed");
    const name = (m: TestModule) => basename(m.moduleId.split("\\").join("/"));
    noteRun({
      kind: "run",
      reason,
      unhandled: unhandled.length,
      failed: failed.map(name),
      // every error a failed file holds (its own, its hooks', its tests'), for the runner to
      // tell a file that failed only because its test app was lost from one that also failed
      errors: Object.fromEntries(failed.map((m) => [name(m), errorsOf(m)])),
    });
  }
}

/** The messages of every error in a test module: its own, its suites' and its tests'. */
function errorsOf(m: TestModule): string[] {
  const all: { message: string }[] = [...m.errors()];
  for (const s of m.children.allSuites()) all.push(...s.errors());
  for (const t of m.children.allTests()) all.push(...(t.result().errors ?? []));
  return all.map((e) => e.message);
}
