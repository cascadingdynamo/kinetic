/**
 * The update bridge calls (#27), main side: the page asks for a check or the release page; main
 * checks, and only a tag it has just verified decides the page the browser opens.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CheckResult } from "../../src/shared/update-notice.js";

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

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");

const mainFrame = {};
const wc = { mainFrame, isDestroyed: () => false, send: () => {} };
const ui = { sender: wc, senderFrame: mainFrame };
const other = { sender: { ...wc }, senderFrame: {} };
const verified: CheckResult = {
  kind: "verified",
  tag: "v0.60.0",
  commit: "a".repeat(40),
  name: "Kinetic-0.60.0-windows-x64-setup.exe",
  bytes: 1,
  sha256: "b".repeat(64),
  platform: "win32",
  arch: "x64",
  url: "https://github.com/cascadingdynamo/kinetic/releases/download/v0.60.0/setup.exe",
};
const notice = { version: "0.60.0", url: verified.url };

let dir: string;
let dispose: () => void;
let answer: CheckResult;
const check = vi.fn(async () => answer);
const opened = vi.fn(async (_url: string) => {});
const call = (channel: string, e: unknown) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(e));
};

async function start(updates: boolean) {
  const settings = new SettingsService(await SettingsStores.load(dir, {}));
  const h = registerBridgeHandlers({
    settings,
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    openExternal: opened,
    ...(updates ? { updates: { check, notice: () => notice } } : {}),
  });
  dispose = () => h.dispose();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-update-ipc-"));
  answer = verified;
  check.mockClear();
  opened.mockClear();
});
afterEach(() => {
  dispose();
  rmSync(dir, { recursive: true, force: true });
});

it("checks when the page asks, and says what the check found", async () => {
  await start(true);
  expect(await call("updates:check", ui)).toEqual(verified);
  expect(await call("updates:notice", ui)).toEqual(notice);
  expect(opened).not.toHaveBeenCalled();
});

it("checks again before it opens, and opens only the verified release's page", async () => {
  await start(true);
  expect(await call("updates:open", ui)).toEqual(verified);
  expect(check).toHaveBeenCalledOnce();
  expect(opened.mock.calls).toEqual([
    ["https://github.com/cascadingdynamo/kinetic/releases/tag/v0.60.0"],
  ]);
});

it("opens nothing when the new check verifies nothing", async () => {
  await start(true);
  for (const kind of ["current", "unavailable", "unsupported", "cancelled"] as const) {
    answer = { kind };
    expect(await call("updates:open", ui)).toEqual({ kind });
  }
  expect(opened).not.toHaveBeenCalled();
});

it("answers only the app's own window", async () => {
  await start(true);
  await expect(call("updates:check", other)).rejects.toThrow("only available");
  await expect(call("updates:open", other)).rejects.toThrow("only available");
  expect(check).not.toHaveBeenCalled();
  expect(opened).not.toHaveBeenCalled();
});

it("without a checker, a check can't run and there is no notice", async () => {
  await start(false);
  expect(await call("updates:check", ui)).toEqual({ kind: "unsupported" });
  expect(await call("updates:open", ui)).toEqual({ kind: "unsupported" });
  expect(await call("updates:notice", ui)).toBeNull();
  expect(opened).not.toHaveBeenCalled();
});
