import { describe, expect, it } from "vitest";
import { rendererLoss } from "../integration/renderer-loss.js";

describe("rendererLoss: a loss the test did not cause (#197, #217)", () => {
  it("a kill from another process is an end from outside, with the memory then", () => {
    const loss = rendererLoss("killed", 15, 180);
    expect(loss.outside).toBe(true);
    expect(loss.message).toMatch(
      /^the page's renderer was ended from outside the test \(killed, exit code 15, 180 MB of memory available then\)/,
    );
    expect(loss.message).toMatch(/out-of-memory killer/);
  });
  it("a crash of its own (crashed, oom, launch-failed) is a crash, never the machine's", () => {
    for (const reason of ["crashed", "oom", "launch-failed", "abnormal-exit"]) {
      const loss = rendererLoss(reason, 11, 180);
      expect(loss.outside, reason).toBe(false);
      expect(loss.message).toBe(
        `the page's renderer crashed (${reason}, exit code 11); the app reloaded the page, so the test's page state is gone`,
      );
    }
  });
});
