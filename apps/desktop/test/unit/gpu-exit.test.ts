import { EventEmitter } from "node:events";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gpuPid, tellGpuExits } from "../helpers/driver-start.js";
import { failOnGpuExits, type GpuExit, isKnownGpuExit, noteGpuExit } from "../helpers/gpu-exit.js";
import { endGpu } from "../integration/app-harness.js";
import "../integration/test-gate-setup.js"; // its hooks run here as in every integration test

const gpu = vi.hoisted(() => ({ pid: 34 }));
vi.mock("electron", () => ({
  app: Object.assign(new EventEmitter(), {
    getAppMetrics: () => [
      { type: "Browser", pid: 12 },
      { type: "GPU", pid: gpu.pid },
    ],
  }),
}));

const known: GpuExit = {
  at: "2026-12-24T10:00:00.000Z",
  reason: "crashed",
  exitCode: 133,
  resizedMsAgo: 1200,
};

const onWindows = { exitCode: -2147483645, resizedMsAgo: 181 };

describe("isKnownGpuExit: Electron's own fault, or a finding", () => {
  it.each<[string, Partial<GpuExit>, NodeJS.Platform, boolean]>([
    ["Linux, as the probe saw it", {}, "linux", true],
    ["Linux, 5 s after the size changed", { resizedMsAgo: 5000 }, "linux", true],
    ["Linux, later than that", { resizedMsAgo: 5001 }, "linux", false],
    ["Linux, no size changed at all", { resizedMsAgo: null }, "linux", false],
    ["Linux, another code", { exitCode: 139 }, "linux", false],
    ["Linux, Windows' code", onWindows, "linux", false],
    ["Windows, as the probe saw it", onWindows, "win32", true],
    ["Windows, 0.5 s after the size changed", { ...onWindows, resizedMsAgo: 500 }, "win32", true],
    ["Windows, later than that", { ...onWindows, resizedMsAgo: 501 }, "win32", false],
    ["Windows, no size changed at all", { ...onWindows, resizedMsAgo: null }, "win32", false],
    ["Windows, another code", { ...onWindows, exitCode: -1073741819 }, "win32", false],
    ["Windows, Linux's code", { ...onWindows, exitCode: 133 }, "win32", false],
    ["a Mac, Linux's code", {}, "darwin", false],
    ["a Mac, Windows' code", onWindows, "darwin", false],
  ])("%s", (_name, over, platform, expected) => {
    expect(isKnownGpuExit({ ...known, ...over }, platform)).toBe(expected);
  });
});

describe("what a test hears of an exit", () => {
  const platform = process.platform;
  let written: string[];
  beforeEach(() => {
    Object.defineProperty(process, "platform", { value: "linux" });
    written = [];
    vi.spyOn(process.stderr, "write").mockImplementation((text) => written.push(String(text)) > 0);
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.restoreAllMocks();
  });

  it("the known one is one line to count, and fails nothing", () => {
    noteGpuExit(known, "app-focus-rebuild.test.ts");
    expect(written).toEqual([
      expect.stringMatching(/^gpu exit: .*code 133.*1200 ms.*\(app-focus-rebuild\.test\.ts\)\n$/),
    ]);
    expect(failOnGpuExits).not.toThrow();
  });

  it("every other one fails the test, once, with its time, code and the last change of size", () => {
    noteGpuExit({ ...known, exitCode: 139 });
    noteGpuExit({ ...known, reason: "killed", exitCode: 9, resizedMsAgo: null });
    expect(failOnGpuExits).toThrow(
      /2026-12-24T10:00:00\.000Z.*crashed.*code 139.*1200 ms after.*\n.*killed.*code 9.*never/,
    );
    expect(failOnGpuExits).not.toThrow();
    expect(written).toEqual([]);
  });
});

describe("a test whose result can't show an exit leaves it to the next one", () => {
  it("one that skips itself", (ctx) => {
    noteGpuExit({ ...known, exitCode: 139 });
    ctx.skip("on purpose");
  });
  it.fails("one that is expected to fail", () => {
    noteGpuExit({ ...known, exitCode: 134 });
    throw new Error("as expected");
  });
  it("the next one", () => {
    expect(failOnGpuExits).toThrow(/code 139.*\n.*code 134/);
  });
});

describe("what the app's driver tells of an exit", () => {
  let told: GpuExit[];
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse(known.at) });
    told = [];
    tellGpuExits((m) => told.push(m.gpuExit));
  });
  afterEach(() => {
    app.removeAllListeners();
    vi.useRealTimers();
  });
  const gone = (reason: string, exitCode: number, type = "GPU") =>
    app.emit("child-process-gone", {}, { type, reason, exitCode });
  const open = (offscreen: boolean) => {
    const window = Object.assign(new EventEmitter(), {
      webContents: { isOffscreen: () => offscreen },
    });
    app.emit("browser-window-created", {}, window);
    return window;
  };

  it.each(["resize", "enter-full-screen"])("how long after an off-screen window's %s", (event) => {
    const window = open(true);
    window.emit(event);
    vi.advanceTimersByTime(1200);
    gone("crashed", 133);
    expect(told).toEqual([{ ...known, at: "2026-12-24T10:00:01.200Z" }]);
  });

  it("a window on screen doesn't count, nor does another process", () => {
    open(false).emit("resize");
    gone("crashed", 133, "Utility");
    gone("crashed", 133);
    expect(told).toEqual([{ ...known, resizedMsAgo: null }]);
  });

  it("a kill after a test asked for the pid is its own, once; a crash never is", () => {
    expect(gpuPid()).toBe(34);
    gone("killed", 9);
    expect(told).toEqual([]);
    gone("killed", 9);
    gpuPid();
    gone("crashed", 139);
    gpuPid("outside");
    gone("killed", 15);
    expect(told.map((e) => e.exitCode)).toEqual([9, 139, 15]);
  });

  it("endGpu's kill is the test's own, however often it asks; the next one isn't", async () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      setTimeout(() => {
        gpu.pid++;
        gone("killed", 9);
      }, 200);
      return true;
    });
    await endGpu({ gpuPid: async (from) => gpuPid(from) });
    kill.mockRestore();
    expect(told).toEqual([]);
    gone("killed", 9);
    expect(told).toHaveLength(1);
  });
});
