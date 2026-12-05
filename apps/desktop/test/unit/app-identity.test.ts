/**
 * The app's one identity: the Windows AppUserModelID (the installer's shortcuts use the same id,
 * so a pinned shortcut and the running window share one taskbar button) and the Linux app id
 * (Wayland app_id / X11 WM_CLASS, which the installed .desktop entries declare).
 */
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  setName: vi.fn(),
  setPath: vi.fn(),
  getPath: vi.fn(() => "/appdata"),
  setAppUserModelId: vi.fn(),
  setDesktopName: vi.fn(),
  isPackaged: true,
}));
vi.mock("electron", () => ({ app }));

import { APP_ID, DEV_WM_CLASS, setAppIdentity, WM_CLASS } from "../../src/main/app-identity.js";

const config = createRequire(import.meta.url)("../../electron-builder.config.cjs") as {
  appId: string;
  linux: { desktop?: { entry?: Record<string, string> } };
};

const realPlatform = process.platform;
const onPlatform = (p: NodeJS.Platform) => Object.defineProperty(process, "platform", { value: p });

beforeEach(() => {
  vi.clearAllMocks();
  app.isPackaged = true;
});
afterEach(() => onPlatform(realPlatform));

describe("app identity", () => {
  it("is one id, shared with the installer config", () => {
    expect(APP_ID).toBe("io.github.cascadingdynamo.kinetic");
    expect(WM_CLASS).toBe("kinetic");
    expect(DEV_WM_CLASS).toBe("kinetic-dev");
    expect(config.appId).toBe(APP_ID);
    expect(config.linux.desktop?.entry?.StartupWMClass).toBe(WM_CLASS);
  });

  it("sets the AppUserModelID on Windows only", () => {
    onPlatform("win32");
    setAppIdentity();
    expect(app.setAppUserModelId).toHaveBeenCalledWith(APP_ID);
    expect(app.setDesktopName).not.toHaveBeenCalled();
    vi.clearAllMocks();
    onPlatform("linux");
    setAppIdentity();
    expect(app.setAppUserModelId).not.toHaveBeenCalled();
  });

  it("an unpackaged run is kinetic-dev, the dev launcher's own entry", () => {
    onPlatform("linux");
    app.isPackaged = false;
    setAppIdentity();
    expect(app.setDesktopName).toHaveBeenCalledWith(`${DEV_WM_CLASS}.desktop`);
  });

  it("sets the Linux app id (kinetic.desktop) on Linux only", () => {
    onPlatform("linux");
    setAppIdentity();
    expect(app.setDesktopName).toHaveBeenCalledWith(`${WM_CLASS}.desktop`);
    vi.clearAllMocks();
    onPlatform("darwin");
    setAppIdentity();
    expect(app.setDesktopName).not.toHaveBeenCalled();
    expect(app.setAppUserModelId).not.toHaveBeenCalled();
  });

  it("keeps the name and the Kinetic settings folder", () => {
    onPlatform("linux");
    setAppIdentity();
    expect(app.setName).toHaveBeenCalledWith("Kinetic");
    expect(app.setPath).toHaveBeenCalledWith("userData", expect.stringMatching(/Kinetic$/));
  });
});
