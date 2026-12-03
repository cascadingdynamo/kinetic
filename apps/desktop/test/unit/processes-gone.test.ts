import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { processesGone } from "../integration/electron-harness.js";

describe("processesGone", () => {
  it("resolves at once for no processes, or ones already gone", async () => {
    await processesGone([], 10);
    const c = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => c.once("exit", r));
    await processesGone([c.pid ?? -1], 1000);
  });

  it("waits for a process that is still ending", async () => {
    const c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 300)"]);
    await processesGone([c.pid ?? -1], 5000);
    expect(c.exitCode !== null || c.signalCode !== null).toBe(true);
  });

  it("fails naming a process that outlives the bound", async () => {
    const c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"]);
    try {
      await expect(processesGone([c.pid ?? -1], 100)).rejects.toThrow(
        `processes ${c.pid} still ran 100ms after the app quit`,
      );
    } finally {
      c.kill();
    }
  });
});
