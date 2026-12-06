/**
 * The extra windows' bridge calls (`windows:*`, ADR 0016), main side: only the main window's main
 * frame may call them (the frame check of the whole window layer is made here, at `prepare`:
 * Electron's open handler is told no opener frame), and every argument is checked.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowSpec } from "../../src/shared/windows.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: () => {},
    removeAllListeners: () => {},
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: { writeText: () => {} },
  dialog: {},
  shell: {},
}));

const { registerBridgeHandlers, isAppPage } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");

const mainFrame = {};
const wc = { mainFrame, isDestroyed: () => false, send: vi.fn() };
const win = { isDestroyed: () => false, webContents: wc };
/** The main window's main frame; a subframe of it; an extra window's page; any other page. */
const ui = { sender: wc, senderFrame: mainFrame };
const subframe = { sender: wc, senderFrame: {} };
const childFrame = {};
const child = { sender: { mainFrame: childFrame }, senderFrame: childFrame };
const call = (channel: string, e: unknown, ...args: unknown[]) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(e, ...args));
};

const host = {
  prepare: vi.fn(),
  close: vi.fn(),
  closeHeard: vi.fn(),
  focus: vi.fn(),
  setKeepOnTop: vi.fn(),
  setZoom: vi.fn(),
  displays: vi.fn(() => [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 10, height: 10 },
      workArea: { x: 0, y: 0, width: 10, height: 9 },
      primary: true,
      hasMain: true,
    },
  ]),
};
let dispose: () => void;
let dir: string;

beforeEach(async () => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), "kinetic-windows-ipc-"));
  const settings = new SettingsService(await SettingsStores.load(dir));
  const h = registerBridgeHandlers({
    settings,
    getWindow: () => win as never,
    windows: () => host,
  });
  dispose = () => h.dispose();
});
afterEach(() => {
  dispose();
  rmSync(dir, { recursive: true, force: true });
});

const SPEC: WindowSpec = {
  key: "settings",
  title: "Settings",
  size: { width: 720, height: 560 },
  min: { width: 480, height: 360 },
  remember: "state",
};

describe("isAppPage", () => {
  it("is true only for the main window's main frame", () => {
    expect(isAppPage(ui as never, win as never)).toBe(true);
    expect(isAppPage(subframe as never, win as never)).toBe(false);
    expect(isAppPage(child as never, win as never)).toBe(false);
    expect(isAppPage(ui as never, undefined)).toBe(false);
    expect(isAppPage(ui as never, { ...win, isDestroyed: () => true } as never)).toBe(false);
  });
});

describe("windows:prepare", () => {
  it("hands a checked spec from the main frame to the host", async () => {
    await call("windows:prepare", ui, SPEC);
    expect(host.prepare).toHaveBeenCalledWith(SPEC);
  });

  it("refuses a subframe, an extra window's page and any other page", async () => {
    for (const e of [subframe, child])
      await expect(call("windows:prepare", e, SPEC)).rejects.toThrow(/Kinetic window/);
    expect(host.prepare).not.toHaveBeenCalled();
  });

  it("refuses a spec it cannot use", async () => {
    const bad: unknown[] = [
      { ...SPEC, key: "main" },
      { ...SPEC, key: "Settings" },
      { ...SPEC, key: "9lives" },
      { ...SPEC, key: `a${"b".repeat(64)}` },
      { ...SPEC, size: { width: 199, height: 560 } },
      { ...SPEC, min: { width: 480, height: 10001 } },
      { ...SPEC, remember: "disk" },
      { ...SPEC, title: "x".repeat(201) },
      { ...SPEC, preload: "/evil.js" },
      { ...SPEC, place: { x: 1, y: 2, width: 0, height: 5 } },
      null,
      "settings",
    ];
    for (const spec of bad)
      await expect(call("windows:prepare", ui, spec), JSON.stringify(spec)).rejects.toThrow();
    expect(host.prepare).not.toHaveBeenCalled();
  });
});

describe("the other windows calls", () => {
  it("close, focus and keep on top pass a checked key to the host", async () => {
    await call("windows:close", ui, "settings");
    await call("windows:focus", ui, "panel:1");
    await call("windows:setKeepOnTop", ui, "panel:1", true);
    await call("windows:closeHeard", ui, "panel:1");
    expect(host.closeHeard).toHaveBeenCalledWith("panel:1");
    expect(host.close).toHaveBeenCalledWith("settings");
    expect(host.focus).toHaveBeenCalledWith("panel:1");
    expect(host.setKeepOnTop).toHaveBeenCalledWith("panel:1", true);
  });

  it("refuse a bad key or flag, and any caller but the main frame", async () => {
    await expect(call("windows:close", ui, "../x")).rejects.toThrow();
    await expect(call("windows:focus", ui, 7)).rejects.toThrow();
    await expect(call("windows:setKeepOnTop", ui, "panel:1", "yes")).rejects.toThrow();
    for (const [ch, ...args] of [
      ["windows:close", "settings"],
      ["windows:closeHeard", "settings"],
      ["windows:focus", "settings"],
      ["windows:setKeepOnTop", "settings", true],
      ["windows:displays"],
    ] as const)
      await expect(call(ch, subframe, ...args)).rejects.toThrow(/Kinetic window/);
    expect(host.close).not.toHaveBeenCalled();
  });

  it("displays answers the host's list", async () => {
    expect(await call("windows:displays", ui)).toEqual(host.displays());
  });
});
