/** What a command does with what macOS hands it. That it isn't in the Dock: mcp-server.test.ts. */
import { dirname } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  app: { setActivationPolicy: vi.fn(), on: vi.fn(), isPackaged: true },
  execFile: vi.fn(),
}));
vi.mock("electron", () => ({ app: mocks.app }));
vi.mock("node:child_process", () => ({ execFile: mocks.execFile }));

import { runInBackground } from "../../src/main/mac-background.js";

const { app, execFile } = mocks;
const heard = (event: string) => app.on.mock.calls.find(([e]) => e === event)?.[1];
const opened = () => {
  vi.runAllTimers();
  return execFile.mock.calls.map(([, args]) => args);
};
const APP = "/Apps/Kinetic.app";
const preventDefault = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  app.isPackaged = true;
  vi.spyOn(process, "execPath", "get").mockReturnValue(`${APP}/Contents/MacOS/Kinetic`);
  runInBackground();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("opens a window in a process of its own, and leaves the Dock each time macOS puts it there", () => {
  expect(app.setActivationPolicy.mock.calls).toEqual([["accessory"]]);
  heard("activate")();
  expect(app.setActivationPolicy.mock.calls).toEqual([["accessory"], ["accessory"]]);
  expect(opened()).toEqual([["-n", APP]]);
  heard("activate")();
  expect(opened()).toHaveLength(2);
});

it("opens one window for all that comes at once, with the last folder", () => {
  const folder = import.meta.dirname;
  heard("activate")();
  for (const path of [dirname(folder), folder, `${folder}/gone.json`])
    heard("open-file")({ preventDefault }, path);
  expect(preventDefault).toHaveBeenCalledTimes(3);
  expect(opened()).toEqual([["-n", APP, "--args", folder]]);
  // the folder isn't kept for the next time
  heard("activate")();
  expect(opened()[1]).toEqual(["-n", APP]);
});

it("opens the user's normal Kinetic, not one on the profile of the server", () => {
  vi.stubEnv("KINETIC_USER_DATA", "p");
  vi.stubEnv("KINETIC_DIAGNOSTICS_DIR", "d");
  vi.stubEnv("HOME", "/Users/me");
  heard("activate")();
  expect(opened()).toEqual([["-n", APP]]);
  const env = execFile.mock.calls[0]?.[2].env;
  expect(env).toMatchObject({ HOME: "/Users/me" });
  expect(env).not.toHaveProperty("KINETIC_USER_DATA");
  expect(env).not.toHaveProperty("KINETIC_DIAGNOSTICS_DIR");
});

it("opens nothing from source, where the bundle is Electron's", () => {
  app.isPackaged = false;
  heard("activate")();
  expect(app.setActivationPolicy).toHaveBeenCalledTimes(2);
  expect(opened()).toEqual([]);
});
