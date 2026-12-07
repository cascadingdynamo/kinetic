/**
 * Every hang guard of the integration harness ends what it guards, by name, before the test
 * runner's own timeouts would end the test unnamed (test/helpers/hang-guards.ts): on each
 * platform and in each disk mode the test runs use. A longer app bound (the hidden wait, #182)
 * fails here, not as an unnamed "Hook timed out" on one CI runner.
 */
import { describe, expect, it } from "vitest";
import {
  DRIVER_START_MS,
  outlivedIsFailure,
  PROCESSES_GONE_MS,
  quitHangGuardMs,
  SECOND_LAUNCH_MS,
  SLOW_IO_MODES,
} from "../helpers/hang-guards.js";
import { INTEGRATION_HOOK_TIMEOUT_MS, INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";

const RUNNER_MS = Math.min(INTEGRATION_TIMEOUT_MS, INTEGRATION_HOOK_TIMEOUT_MS);

describe("the integration harness's hang guards", () => {
  for (const platform of ["linux", "win32", "darwin"] as const)
    for (const slow of SLOW_IO_MODES)
      it(`a quit, then its processes' end, fits the runner's timeouts (${platform}, slow disk ${slow} ms)`, () => {
        // a quit in a test or in an afterEach: the guard, then tearDown's wait for the processes
        expect(quitHangGuardMs(slow, platform) + PROCESSES_GONE_MS).toBeLessThan(RUNNER_MS);
      });

  it("a launch that never starts, and a second launch that never exits, fit them too", () => {
    expect(DRIVER_START_MS + PROCESSES_GONE_MS).toBeLessThan(RUNNER_MS);
    expect(SECOND_LAUNCH_MS + PROCESSES_GONE_MS).toBeLessThan(RUNNER_MS);
  });
});

describe("a write that outlived the shown bound at a test's quit", () => {
  it("fails the quit on a normal disk", () => {
    expect(outlivedIsFailure({}, "linux")).toBe(true);
    expect(outlivedIsFailure({}, "win32")).toBe(true);
    expect(outlivedIsFailure({ CI: "true" }, "linux")).toBe(true);
  });

  it("is only said in the slow-disk mode and on the Windows CI runners (#165)", () => {
    expect(outlivedIsFailure({ KINETIC_SLOW_IO: "400" }, "linux")).toBe(false);
    expect(outlivedIsFailure({ CI: "true" }, "win32")).toBe(false);
  });
});
