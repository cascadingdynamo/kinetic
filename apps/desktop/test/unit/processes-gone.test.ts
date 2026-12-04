import { spawn } from "node:child_process";
import { once } from "node:events";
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
    const pid = c.pid ?? -1;
    await processesGone([pid], 5000);
    // the pid is gone from the system; Node's own `exit` for it may come a moment later (on
    // Windows it often does), so the test asks the system, then waits for that event if it
    // hasn't come yet (the test's timeout bounds it)
    expect(() => process.kill(pid, 0)).toThrow();
    if (c.exitCode === null && c.signalCode === null) await once(c, "exit");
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
