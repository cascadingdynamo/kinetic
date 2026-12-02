import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastSession, markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import { installSmokeHook, smokeExit } from "../../src/main/smoke.js";

function setup(env: Record<string, string | undefined>) {
  const lines: string[] = [];
  const exits: number[] = [];
  const hook = installSmokeHook({
    env,
    userData: "/home/u/.config/Kinetic",
    sandbox: true,
    print: (l) => lines.push(l),
    exit: (c) => {
      exits.push(c);
    },
  });
  return { hook, lines, exits };
}

describe("smoke hook", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does nothing without KINETIC_SMOKE", () => {
    const { hook, lines, exits } = setup({});
    expect(hook).toBeUndefined();
    vi.advanceTimersByTime(120_000);
    expect(lines).toEqual([]);
    expect(exits).toEqual([]);
  });

  it("prints the ok line and exits 0 when the window is ready", () => {
    const { hook, lines, exits } = setup({ KINETIC_SMOKE: "1" });
    hook?.ready();
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { smoke: "ok", userData: "/home/u/.config/Kinetic", sandbox: true },
    ]);
    expect(exits).toEqual([0]);
    vi.advanceTimersByTime(120_000);
    expect(exits).toEqual([0]);
  });

  it("prints the fail line and exits 1 after 60 s without a ready signal", () => {
    const { lines, exits } = setup({ KINETIC_SMOKE: "1" });
    vi.advanceTimersByTime(59_999);
    expect(exits).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(JSON.parse(lines[0] ?? "")).toEqual({ smoke: "fail", reason: expect.any(String) });
    expect(exits).toEqual([1]);
  });
});

describe("smoke exit", () => {
  it("leaves the crash marker clean, after flushing diagnostics", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-smoke-"));
    try {
      markRunning(dir);
      const order: string[] = [];
      await smokeExit(0, {
        flush: async () => {
          order.push("flush");
        },
        markCleanExit: () => {
          order.push("clean");
          markCleanExit(dir);
        },
        drain: async () => {
          order.push("drain");
        },
        exit: (c) => order.push(`exit${c}`),
      });
      expect(order).toEqual(["flush", "clean", "drain", "exit0"]);
      expect(lastSession(dir, []).crashed).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
