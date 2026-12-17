/** Which process has no Dock icon: a command on a Mac. The window app must keep its own. */
import { afterEach, expect, it, vi } from "vitest";

const { app, runInBackground } = vi.hoisted(() => ({
  app: { isPackaged: true },
  runInBackground: vi.fn(),
}));
vi.mock("electron", () => ({ app }));
vi.mock("../../src/main/mac-background.js", () => ({ runInBackground }));

const real = { platform: process.platform, argv: process.argv };
afterEach(() => {
  Object.defineProperty(process, "platform", { value: real.platform });
  process.argv = real.argv;
  vi.unstubAllEnvs();
});

const hidden = async (platform: NodeJS.Platform, args: string[], isPackaged = true) => {
  vi.resetModules();
  runInBackground.mockClear();
  vi.stubEnv("KINETIC_TEST_RUNNER", isPackaged ? undefined : "1");
  app.isPackaged = isPackaged;
  Object.defineProperty(process, "platform", { value: platform });
  process.argv = ["Kinetic", ...args];
  await import("../../src/main/this-launch.js");
  return runInBackground.mock.calls.length === 1;
};

it.each([
  ["darwin", "no arguments", [], false],
  ["darwin", "a folder", [import.meta.dirname], false],
  ["darwin", "mcp", ["mcp"], true],
  ["darwin", "another command", ["validate", "x"], true],
  ["linux", "mcp", ["mcp"], false],
  ["win32", "mcp", ["mcp"], false],
] as const)("on %s with %s", async (platform, _, args, expected) => {
  expect(await hidden(platform, [...args])).toBe(expected);
});

it("hides the window app a test starts, never a packaged one", async () => {
  expect(await hidden("darwin", [], false)).toBe(true);
  vi.stubEnv("KINETIC_TEST_RUNNER", "1");
  app.isPackaged = true;
  vi.resetModules();
  runInBackground.mockClear();
  await import("../../src/main/this-launch.js");
  expect(runInBackground).not.toHaveBeenCalled();
});
