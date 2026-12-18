/** Exercise the real startup guard and temp folders with a child that never runs Electron. */
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { app } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reportDriverStart } from "../helpers/driver-start.js";
import { DRIVER_START_MS } from "../helpers/hang-guards.js";
import { startDriver } from "../integration/electron-harness.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("../integration/display-guard.js", () => ({ assertTestDisplay: vi.fn() }));
vi.mock("../integration/own-display.js", () => ({ ownDisplay: async () => ({}) }));
vi.mock("electron", () => ({
  app: Object.assign(new EventEmitter(), { getAppMetrics: () => [{ pid: 12 }] }),
}));

beforeEach(() => {
  vi.stubEnv("KINETIC_TEST_BUILT", "1");
  vi.stubEnv("KINETIC_TEST_GPU_DELAY_S", undefined);
  vi.stubEnv("KEEP_TEST_DIAGNOSTICS", undefined);
  vi.stubEnv("KINETIC_USER_DATA", "inherited");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function launch(env: Record<string, string> = {}) {
  const child = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
  });
  const spawned = Promise.withResolvers<NodeJS.ProcessEnv>();
  spawn.mockImplementationOnce((_exe, _args, options) => {
    spawned.resolve(options.env);
    return child;
  });
  const ready = startDriver({ env });
  const profile = (await spawned.promise).KINETIC_USER_DATA ?? "";
  child.emit("spawn");
  return { child, ready, profile };
}

it.each(["unset", "inherited", "empty override"])(
  "the render driver gets a disposable profile with %s user data",
  async (source) => {
    if (source === "unset") vi.stubEnv("KINETIC_USER_DATA", undefined);
    const { child, ready, profile } = await launch(
      source === "empty override" ? { KINETIC_USER_DATA: "" } : {},
    );
    const temporary = dirname(profile) === tmpdir() && existsSync(profile);
    child.emit("exit", 1);
    await expect(ready).rejects.toThrow("electron exited (1)");
    expect(temporary).toBe(true);
    expect(existsSync(profile)).toBe(false);
  },
);

it("keeps the test's own profile and cancels the guard on ready", async () => {
  const given = mkdtempSync(join(tmpdir(), "kinetic-test-owned-"));
  try {
    const { child, ready, profile } = await launch({ KINETIC_USER_DATA: given });
    child.emit("message", { ready: true });
    const driver = await ready;
    await fakeTimeIo().advance(DRIVER_START_MS);
    expect(child.kill).not.toHaveBeenCalled();
    const done = driver.kill();
    child.emit("exit", null);
    await done;
    expect(profile).toBe(given);
    expect(existsSync(given)).toBe(true);
  } finally {
    rmSync(given, { recursive: true, force: true });
  }
});

it("a silent child that never reaches driver main still reports the spawn", async () => {
  const { child, ready } = await launch();
  await fakeTimeIo().advance(DRIVER_START_MS);
  child.emit("exit", null);
  await expect(ready).rejects.toThrow(/driver did not start: .*Electron spawned/);
});

it("progress names the last stage without extending the deadline or losing stderr", async () => {
  const clock = fakeTimeIo();
  const { child, ready } = await launch();
  child.emit("message", { startStage: "driver main loaded" });
  await clock.advance(125);
  child.emit("message", { startStage: "window created" });
  child.stderr.emit("data", Buffer.from("GPU stalled"));
  await clock.advance(DRIVER_START_MS - 126);
  expect(child.kill).not.toHaveBeenCalled();
  await clock.advance(1);
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  child.stderr.emit("data", Buffer.from(" while loading"));
  child.emit("exit", null);
  await expect(ready).rejects.toThrow(
    /driver did not start: .*window created at 125 ms.*\nGPU stalled while loading/,
  );
});

it("a late ready message cannot undo a startup failure before the process exits", async () => {
  const { child, ready, profile } = await launch();
  child.emit("message", { startError: "the shell never mounted" });
  child.emit("message", { ready: true });
  child.emit("exit", null);
  await expect(ready).rejects.toThrow(/^driver did not start: the shell never mounted/);
  expect(existsSync(profile)).toBe(false);
});

it("the shared observer reports the first page once and includes the Windows crash handler", () => {
  vi.stubEnv("CHROME_CRASHPAD_PIPE_NAME", "crashpad_34_test");
  const events: unknown[] = [];
  reportDriverStart((message) => events.push(message));
  const webContents = new EventEmitter();
  app.emit("ready");
  app.emit("browser-window-created", {}, { webContents });
  webContents.emit("did-finish-load");
  webContents.emit("did-finish-load");
  expect(events).toEqual([
    { startStage: "driver main loaded", pids: [process.pid] },
    { startStage: "Electron ready", pids: [12, 34] },
    { startStage: "window created", pids: [12, 34] },
    { startStage: "page loaded", pids: [12, 34] },
  ]);
});
