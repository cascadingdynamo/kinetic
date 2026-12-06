/**
 * What a test run tells the integration runner beyond its exit code (run-notes.ts): the run's end
 * as vitest reports it, with the failures no test file shows (unhandled errors), and a global
 * setup's teardown that failed. The runner retries a file the out-of-memory killer hit only when
 * these explain the whole failure (#217 review, C1).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { failTeardown, RUN_NOTES_VAR } from "./run-notes.mjs";
import RunNotesReporter from "./run-notes-reporter.js";
import teardownDone from "./teardown-done.js";

let dir = "";
let file = "";
const saved = process.env[RUN_NOTES_VAR];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-run-notes-"));
  file = join(dir, "notes.jsonl");
  process.env[RUN_NOTES_VAR] = file;
});
afterEach(() => {
  if (saved === undefined) delete process.env[RUN_NOTES_VAR];
  else process.env[RUN_NOTES_VAR] = saved;
  rmSync(dir, { recursive: true, force: true });
});
const lines = () =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

/** A test module as vitest's reporter API gives it, as far as the reporter reads it. */
const err = (message: string) => ({ message, stack: `Error: ${message}\n    at x` });
/** Also its own errors, its suites' (a hook that failed) and its tests'. */
const mod = (
  path: string,
  state: string,
  e: { own?: string[]; suites?: string[][]; tests?: string[][] } = {},
) => ({
  moduleId: path,
  state: () => state,
  errors: () => (e.own ?? []).map(err),
  children: {
    *allSuites() {
      for (const s of e.suites ?? []) yield { errors: () => s.map(err) };
    },
    *allTests() {
      for (const t of e.tests ?? []) yield { result: () => ({ errors: t.map(err) }) };
    },
  },
});

describe("the run-notes reporter", () => {
  it("notes the run's end: why it ended, its unhandled errors, its failed files by name", () => {
    const r = new RunNotesReporter();
    r.onTestRunEnd(
      [
        mod("/repo/apps/desktop/test/integration/app-drag.test.ts", "failed", {
          own: ["file"],
          suites: [["beforeAll"], []],
          tests: [[], ["a", "afterEach"]],
        }),
        mod("/repo/apps/desktop/test/integration/app-look.test.ts", "passed"),
      ] as never,
      [new Error("boom")] as never,
      "failed",
    );
    // every error a failed file holds: the module's, its suites' (hooks) and its tests'
    expect(lines()).toEqual([
      {
        kind: "run",
        reason: "failed",
        unhandled: 1,
        failed: ["app-drag.test.ts"],
        errors: { "app-drag.test.ts": ["file", "beforeAll", "a", "afterEach"] },
      },
    ]);
  });
});

describe("a global setup's teardown that fails", () => {
  it("is noted for the runner, and thrown by the teardown that runs last, so the teardowns between still run (N2)", () => {
    const last = teardownDone();
    // global-setup's dist check fails first: tmp-guard's teardown after it must still run
    expect(() => failTeardown("apps/desktop/dist changed during the run")).not.toThrow();
    expect(() => failTeardown("tests left 1 temp folder")).not.toThrow();
    expect(last).toThrow(/dist changed during the run\n[\s\S]*tests left 1 temp folder/);
    // noted, and no note that every teardown ended cleanly
    expect(lines()).toEqual([
      { kind: "teardown", message: "apps/desktop/dist changed during the run" },
      { kind: "teardown", message: "tests left 1 temp folder" },
    ]);
    // thrown once: the next run starts clean
    teardownDone()();
    expect(lines().at(-1)).toEqual({ kind: "teardown-done" });
  });

  it("every project lists the teardown-done setup first, so its teardown runs last (a guard)", () => {
    // vitest runs a project's teardowns in reverse and stops at the first that throws: the note
    // of the one listed first is there only when every other teardown ended cleanly (N1)
    const config = readFileSync(join(import.meta.dirname, "..", "..", "vitest.config.ts"), "utf8");
    const lists = [...config.matchAll(/globalSetup:\s*\[([^\]]*)\]/g)].map((m) =>
      [...(m[1] ?? "").matchAll(/"([^"]+)"/g)].map((f) => f[1] as string),
    );
    const projects = [...config.matchAll(/\bname: "([^"]+)"/g)].length;
    expect(lists).toHaveLength(projects);
    for (const list of lists) expect(list[0]).toBe("scripts/test/teardown-done.ts");
  });

  it("the teardown-done setup notes that every teardown ended", () => {
    const teardown = teardownDone();
    expect(existsSync(file)).toBe(false); // nothing at the start
    teardown();
    expect(lines()).toEqual([{ kind: "teardown-done" }]);
  });
});
