/** Exercise the real startup guard and temp folders with a child that never runs Electron. */
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { app } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reportDriverStart } from "../helpers/driver-start.js";
import { failOnGpuExits } from "../helpers/gpu-exit.js";
import { DRIVER_START_MS } from "../helpers/hang-guards.js";
import { launchSecond, startDriver } from "../integration/electron-harness.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const { spawn, ownDisplay } = vi.hoisted(() => ({
  spawn: vi.fn(),
  ownDisplay: vi.fn(async () => ({})),
}));
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("node:fs", async (orig) => {
  const fs = await orig<typeof import("node:fs")>();
  return { ...fs, mkdtempSync: vi.fn(fs.mkdtempSync), rmSync: vi.fn(fs.rmSync) };
});
vi.mock("../integration/display-guard.js", () => ({ assertTestDisplay: vi.fn() }));
vi.mock("../integration/own-display.js", () => ({ ownDisplay }));
vi.mock("electron", () => ({
  app: Object.assign(new EventEmitter(), { getAppMetrics: () => [{ pid: 12 }] }),
}));

const platform = process.platform;
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "kinetic-launch-"));
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, root);
  vi.stubEnv("KINETIC_TEST_BUILT", "1");
  vi.stubEnv("KINETIC_TEST_GPU_DELAY_S", undefined);
  vi.stubEnv("KEEP_TEST_DIAGNOSTICS", undefined);
  vi.stubEnv("KINETIC_USER_DATA", "inherited");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  return () => rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: platform });
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function launch(env: Record<string, string> = {}, didSpawn = true) {
  const child = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    pid: didSpawn ? 99 : undefined,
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
  const paths = await spawned.promise;
  if (didSpawn) child.emit("spawn");
  return {
    child,
    ready,
    profile: paths.KINETIC_USER_DATA ?? "",
    diag: paths.KINETIC_DIAGNOSTICS_DIR ?? "",
  };
}

it.each(["display", "GPU", "spawn", "second folder"])(
  "discards all owned folders on a failure before launch: %s",
  async (at) => {
    const owned = mkdtempSync(join(tmpdir(), "owned-"));
    const fail = () => {
      throw new Error(at);
    };
    if (at === "display") ownDisplay.mockRejectedValueOnce(new Error(at));
    if (at === "GPU") {
      Object.defineProperty(process, "platform", { value: "linux" });
      vi.stubEnv("KINETIC_TEST_GPU_DELAY_S", "bad");
    }
    if (at === "spawn") spawn.mockImplementationOnce(fail);
    if (at === "second folder") {
      const first = mkdtempSync(join(tmpdir(), "first-"));
      vi.mocked(mkdtempSync).mockReturnValueOnce(first).mockImplementationOnce(fail);
    }
    await expect(startDriver({ ownedDirs: [owned] })).rejects.toThrow(at);
    expect(readdirSync(tmpdir())).toEqual([]);
  },
);

it("keeps caller paths and appends cleanup notes to the original launch error", async () => {
  const profile = mkdtempSync(join(tmpdir(), "caller-"));
  const diag = mkdtempSync(join(tmpdir(), "diag-"));
  const owned = mkdtempSync(join(tmpdir(), "owned-"));
  const failure = new Error("no display");
  ownDisplay.mockRejectedValueOnce(failure);
  vi.mocked(rmSync).mockImplementationOnce(() => {
    throw new Error("busy");
  });
  const env = { KINETIC_USER_DATA: profile, KINETIC_DIAGNOSTICS_DIR: diag };
  await expect(startDriver({ env, ownedDirs: [owned] })).rejects.toBe(failure);
  expect(failure.message).toContain(`no display\n(cleanup afterwards: removing ${owned}: busy)`);
  expect(existsSync(profile) && existsSync(diag)).toBe(true);
});

it("spawn failure without a PID or exit cancels startup without arming a GPU hold", async () => {
  Object.defineProperty(process, "platform", { value: "linux" });
  vi.stubEnv("KINETIC_TEST_GPU_DELAY_S", "4");
  const { child, ready } = await launch({}, false);
  expect(vi.getTimerCount()).toBe(1);
  const error = Object.assign(new Error("spawn failed"), { code: "ENOENT" });
  child.emit("error", error);
  child.emit("close", -2);
  child.emit("message", { ready: true });
  await expect(ready).rejects.toBe(error);
  expect(vi.getTimerCount()).toBe(0);
  expect(readdirSync(tmpdir())).toEqual([]);
});

it("an exit before ready cancels the startup deadline and the active GPU hold", async () => {
  Object.defineProperty(process, "platform", { value: "linux" });
  vi.stubEnv("KINETIC_TEST_GPU_DELAY_S", "4");
  const { child, ready } = await launch();
  expect(vi.getTimerCount()).toBe(2);
  child.emit("exit", 1);
  await expect(ready).rejects.toThrow("electron exited (1)");
  expect(vi.getTimerCount()).toBe(0);
});

it("an exit stays terminal while a reported process holds the folders", async () => {
  const probe = vi
    .spyOn(process, "kill")
    .mockReturnValueOnce(true)
    .mockImplementation(() => {
      throw new Error("gone");
    });
  const { child, ready } = await launch();
  child.emit("message", { startStage: "window created", pids: [42] });
  child.emit("exit", 1);
  child.emit("message", { ready: true, pids: [] });
  await expect(fakeTimeIo().run(ready)).rejects.toThrow("electron exited (1)");
  expect(probe).toHaveBeenCalledWith(42, 0);
  expect(readdirSync(tmpdir())).toEqual([]);
});

it.each(["unset", "inherited", "empty override"])(
  "the render driver gets a disposable profile with %s user data",
  async (source) => {
    if (source === "unset") vi.stubEnv("KINETIC_USER_DATA", undefined);
    const { child, ready, profile, diag } = await launch(
      source === "empty override" ? { KINETIC_USER_DATA: "", KINETIC_DIAGNOSTICS_DIR: "" } : {},
    );
    const temporary = [profile, diag].every((dir) => dirname(dir) === tmpdir() && existsSync(dir));
    child.emit("exit", 1);
    await expect(ready).rejects.toThrow("electron exited (1)");
    expect(temporary).toBe(true);
    expect(existsSync(profile)).toBe(false);
    expect(existsSync(diag)).toBe(false);
  },
);

it("no window app the harness starts makes a sound", async () => {
  const { child, ready } = await launch();
  child.emit("exit", 1);
  await expect(ready).rejects.toThrow("electron exited (1)");
  const second = new EventEmitter();
  spawn.mockReturnValueOnce(second);
  const code = launchSecond({ userDataDir: tmpdir(), folder: tmpdir() });
  await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
  second.emit("exit", 0);
  expect(await code).toBe(0);
  for (const [, args] of spawn.mock.calls) expect(args).toContain("--mute-audio");
});

it.each(["linux", "darwin", "win32"])(
  "only on Linux may an app's GPU process exit any number of times: %s",
  async (os) => {
    Object.defineProperty(process, "platform", { value: os });
    const { child, ready } = await launch();
    child.emit("exit", 1);
    await expect(ready).rejects.toThrow("electron exited (1)");
    const lifted = spawn.mock.calls[0]?.[1].includes("--disable-gpu-process-crash-limit");
    expect(lifted).toBe(os === "linux");
  },
);

it("an exit of the GPU process fails the test, also one while the app starts", async () => {
  const { child, ready } = await launch();
  const gpuExit = { at: "then", reason: "crashed", exitCode: 139, resizedMsAgo: null };
  child.emit("message", { startError: "the shell never mounted" });
  child.emit("message", { gpuExit });
  child.emit("exit", null);
  await expect(ready).rejects.toThrow("the shell never mounted");
  expect(failOnGpuExits).toThrow(/code 139/);
});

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
