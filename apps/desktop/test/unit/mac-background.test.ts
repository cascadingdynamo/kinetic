/** What a command does with what macOS hands it. That it isn't in the Dock: mcp-server.test.ts. */
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  app: { setActivationPolicy: vi.fn(), on: vi.fn(), isPackaged: true },
  execFile: vi.fn(),
}));
vi.mock("electron", () => ({ app: mocks.app }));
vi.mock("node:child_process", () => ({ execFile: mocks.execFile }));

import { runInBackground } from "../../src/main/mac-background.js";

const { app, execFile } = mocks;
const heard = (event: string) => app.on.mock.calls.find(([e]) => e === event)?.[1];
const opened = () => execFile.mock.calls.map(([, args]) => args);

beforeEach(() => {
  vi.clearAllMocks();
  app.isPackaged = true;
  vi.stubEnv("KINETIC_USER_DATA", undefined);
  vi.spyOn(process, "execPath", "get").mockReturnValue("/Apps/Kinetic.app/Contents/MacOS/Kinetic");
});

it("opens a window in a process of its own, with the folder if it is one", () => {
  runInBackground();
  expect(app.setActivationPolicy).toHaveBeenCalledWith("accessory");
  heard("activate")();
  // macOS puts it in the Dock when it hands it something
  expect(app.setActivationPolicy).toHaveBeenCalledTimes(2);
  const folder = import.meta.dirname;
  const preventDefault = vi.fn();
  heard("open-file")({ preventDefault }, folder);
  heard("open-file")({ preventDefault }, `${folder}/gone.json`);
  expect(preventDefault).toHaveBeenCalledTimes(2);
  expect(opened()).toEqual([
    ["-n", "/Apps/Kinetic.app"],
    ["-n", "/Apps/Kinetic.app", "--args", folder],
    ["-n", "/Apps/Kinetic.app"],
  ]);
});

it("keeps to the profile it was started with", () => {
  vi.stubEnv("KINETIC_USER_DATA", "/a profile");
  runInBackground();
  heard("activate")();
  expect(opened()).toEqual([["-n", "/Apps/Kinetic.app", "--env", "KINETIC_USER_DATA=/a profile"]]);
});

it("opens nothing from source, where the bundle is Electron's", () => {
  app.isPackaged = false;
  runInBackground();
  heard("activate")();
  expect(app.setActivationPolicy).toHaveBeenCalledTimes(2);
  expect(opened()).toEqual([]);
});
