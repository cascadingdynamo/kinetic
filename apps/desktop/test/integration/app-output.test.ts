/**
 * The Output run log: saved to the diagnostics folder for agents, and included in crash reports.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, INPUT_WAIT_MS, launchApp } from "./app-harness.js";

const apps: AppHarness[] = [];
const temps: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit().catch(() => {});
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-output-it-"));
  temps.push(d);
  return d;
};
const lines = (file: string) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { text: string; level: string })
    : [];

describe("Output run log", () => {
  it("opening a project adds 'Opened <name>', saved to the run file and latest.jsonl", async () => {
    const diagnosticsDir = temp();
    const app = await launchApp({ size: [1280, 800], diagnosticsDir, folder: EXAMPLE_PROJECT });
    apps.push(app);
    const latest = join(diagnosticsDir, "output", "latest.jsonl");
    await vi.waitFor(
      () =>
        expect(lines(latest).map((l) => l.text)).toEqual([expect.stringMatching(/^Opened \S+/)]),
      { timeout: INPUT_WAIT_MS },
    );
    const runs = readdirSync(join(diagnosticsDir, "output")).filter((f) => f.startsWith("run-"));
    expect(runs).toHaveLength(1);
    expect(lines(join(diagnosticsDir, "output", runs[0] as string))).toEqual(lines(latest));
  }, 60000);

  it("output:append rejects a malformed entry and caps long text", async () => {
    const diagnosticsDir = temp();
    const app = await launchApp({ size: [1280, 800], diagnosticsDir });
    apps.push(app);
    const bad = await app.ui(
      `window.kinetic.output.append({ id: 1, time: 1, level: "loud", source: "x", text: "y" }).then(() => "accepted", () => "rejected")`,
    );
    expect(bad).toBe("rejected");
    await app.ui(
      `window.kinetic.output.append({ id: 2, time: 2, level: "info", source: "x", text: "t".repeat(9000), detail: "d".repeat(30000) }).then(() => true)`,
    );
    const saved = readFileSync(join(diagnosticsDir, "output", "latest.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { text: string; detail: string; level: string });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.text).toHaveLength(4096);
    expect(saved[0]?.detail).toHaveLength(16384);
  }, 60000);

  it("a crash report includes the output of this run", async () => {
    const diagnosticsDir = temp();
    const app = await launchApp({ size: [1280, 800], diagnosticsDir, folder: EXAMPLE_PROJECT });
    apps.push(app);
    await vi.waitFor(
      async () => expect(await app.ui("!document.querySelector('[data-start-screen]')")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    await app.ui(`setTimeout(() => { throw new Error("Test window error"); }, 0), true`);
    const crashes = join(diagnosticsDir, "crashes");
    const reportFile = () => {
      const id = existsSync(crashes)
        ? readdirSync(crashes).find((i) => existsSync(join(crashes, i, "report.json")))
        : undefined;
      return id ? join(crashes, id, "report.json") : undefined;
    };
    await vi.waitFor(() => expect(reportFile()).toBeDefined(), { timeout: INPUT_WAIT_MS });
    const report = JSON.parse(readFileSync(reportFile() as string, "utf8")) as {
      id: string;
      outputTail?: { text: string }[];
    };
    expect(report.outputTail?.map((e) => e.text)).toEqual([expect.stringMatching(/^Opened /)]);
  }, 90000);
});
