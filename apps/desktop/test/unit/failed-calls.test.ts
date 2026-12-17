/** Failed calls of a running server: one crash report per distinct error, and a count (#424). */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Diagnostics, initDiagnostics } from "../../src/diagnostics/index.js";
import { FailedCalls, MAX_REMEMBERED } from "../../src/main/failed-calls.js";

let dir: string;
let diagnostics: Diagnostics;
let failed: FailedCalls;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-failed-"));
  vi.stubEnv("KINETIC_DIAGNOSTICS_DIR", dir);
  diagnostics = initDiagnostics({ proc: "cli", appVersion: "1.2.3", capture: false });
  failed = new FailedCalls(diagnostics);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const error = (message: string, frame: string | null, more: object = {}) =>
  Object.assign(new Error(message), {
    stack: `Error: ${message}${frame === null ? "" : `\n    at ${frame}\n    at call (b.js:2:2)`}`,
    ...more,
  });
const reports = () => readdirSync(join(dir, "crashes"));
/** The counts in the log, once the server has ended. */
async function counts() {
  failed.end();
  await diagnostics.flush();
  const [log = ""] = readdirSync(join(dir, "logs"));
  return readFileSync(join(dir, "logs", log), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((e) => e.msg === "mcp call failed repeatedly")
    .map((e) => e.data);
}

it("300 failures of one error make one report, of the first, and the log has the count", async () => {
  for (let i = 0; i < 300; i++) failed.report("look", error(`no frame ${i}`, "draw (a.js:1:1)"));
  // until the report has its id
  await new Promise(setImmediate);
  expect(reports()).toHaveLength(1);
  const [id] = reports();
  const report = JSON.parse(readFileSync(join(dir, "crashes", `${id}`, "report.json"), "utf8"));
  expect(report).toMatchObject({
    message: "no frame 0",
    details: { command: "mcp", tool: "look" },
  });
  expect(await counts()).toEqual([{ tool: "look", occurrences: 300, report: id }]);
});

it("another place, code or tool is another error, and so is another message without a place", async () => {
  failed.report("look", error("x", "draw (a.js:1:1)"));
  failed.report("look", error("x", "draw (a.js:9:9)"));
  failed.report("look", error("x", "draw (a.js:1:1)", { code: "ENOSPC" }));
  failed.report("find", error("x", "draw (a.js:1:1)"));
  failed.report("look", error("x", null));
  failed.report("look", error("y", null));
  failed.report("look", "not an error");
  expect(reports()).toHaveLength(7);
  expect(await counts()).toEqual([]);
});

it("remembers so many errors and no more; one it forgot is reported again, with its count", async () => {
  const at = (n: number) => error("x", `draw (a.js:1:${n})`);
  const reportCrash = vi.fn(async () => "crashes/id");
  const log = vi.fn();
  failed = new FailedCalls({ reportCrash, log });
  for (const n of [0, 1, 1]) failed.report("look", at(n));
  for (let n = 2; n < MAX_REMEMBERED; n++) failed.report("look", at(n));
  // seen again, so the second is now the oldest
  failed.report("look", at(0));
  await Promise.resolve();
  expect(log).not.toHaveBeenCalled();
  failed.report("look", at(MAX_REMEMBERED));
  expect(log.mock.calls.map(([, , data]) => data)).toEqual([
    { tool: "look", occurrences: 2, report: "id" },
  ]);
  expect(reportCrash).toHaveBeenCalledTimes(MAX_REMEMBERED + 1);
  failed.report("look", at(0));
  expect(reportCrash).toHaveBeenCalledTimes(MAX_REMEMBERED + 1);
  failed.report("look", at(1));
  expect(reportCrash).toHaveBeenCalledTimes(MAX_REMEMBERED + 2);
});

it("a report that couldn't be written is tried again at the next failure", async () => {
  const reportCrash = vi.fn(async () => "crashes/id").mockRejectedValueOnce(new Error("ENOSPC"));
  failed = new FailedCalls({ reportCrash, log: vi.fn() });
  const again = () => failed.report("look", error("x", "draw (a.js:1:1)"));
  again();
  await new Promise(setImmediate);
  again();
  await new Promise(setImmediate);
  again();
  expect(reportCrash).toHaveBeenCalledTimes(2);
});
