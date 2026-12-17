/** When a test app keeps out of sight. Whether macOS then shows nothing needs a Mac to look at. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { app, BrowserWindow } = vi.hoisted(() => ({
  app: { setActivationPolicy: vi.fn(), on: vi.fn() },
  BrowserWindow: class {
    show() {}
    showInactive() {}
  },
}));
vi.mock("electron", () => ({ app, BrowserWindow }));

const real = { platform: process.platform, show: BrowserWindow.prototype.show };
const load = async (platform: NodeJS.Platform, github: boolean) => {
  Object.defineProperty(process, "platform", { value: platform });
  vi.stubEnv("KINETIC_VDISPLAY_ACTIVE", undefined);
  vi.stubEnv("CI", github ? "true" : undefined);
  vi.stubEnv("GITHUB_ACTIONS", github ? "true" : undefined);
  await import("../integration/no-dock.js");
};
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: real.platform });
  BrowserWindow.prototype.show = real.show;
  vi.unstubAllEnvs();
});

it("hides a test app on a developer's Mac", async () => {
  await load("darwin", false);
  expect(app.setActivationPolicy).toHaveBeenCalledWith("accessory");
  expect(BrowserWindow.prototype.show).toBe(BrowserWindow.prototype.showInactive);
  const win = { setOpacity: vi.fn(), setIgnoreMouseEvents: vi.fn() };
  app.on.mock.calls.find(([e]) => e === "browser-window-created")?.[1]({}, win);
  expect(win.setOpacity).toHaveBeenCalledWith(0);
  expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
});

it.each([["darwin", true] as const, ["linux", false] as const, ["win32", false] as const])(
  "changes nothing on %s (GitHub: %s)",
  async (platform, github) => {
    await load(platform, github);
    expect(app.setActivationPolicy).not.toHaveBeenCalled();
    expect(BrowserWindow.prototype.show).toBe(real.show);
  },
);
