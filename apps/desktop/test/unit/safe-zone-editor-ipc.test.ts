import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_SETS, type ZoneSet } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BridgeHandlers, BridgeServices } from "../../src/main/ipc.js";
import { safeZonesDir } from "../../src/main/library.js";
import * as files from "../../src/main/safe-zone-files.js";
import type { KineticBridge } from "../../src/shared/bridge.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Handler = (event: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const sender = { mainFrame: {} };
const win = { isDestroyed: () => false, webContents: sender };
let ui: { sender: object; senderFrame: object };
let page: KineticBridge;
async function invoke(channel: string, ...args: unknown[]) {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`Missing handler for ${channel}`);
  return handler(ui, ...args);
}

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: () => {},
    removeAllListeners: () => {},
  },
  BrowserWindow: { fromWebContents: () => win },
  contextBridge: { exposeInMainWorld: (_name: string, bridge: KineticBridge) => (page = bridge) },
  ipcRenderer: { invoke },
  dialog: {},
  shell: {},
}));

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
vi.stubGlobal("window", { addEventListener: () => {} }); // the preload hears drops
await import("../../src/ui/preload.js");
const set = BUILTIN_SETS[0] as ZoneSet;
const chooseExport = vi.fn<() => Promise<string | null>>();
const chooseImport = vi.fn<() => Promise<string | null>>();
let home: string;
let output: string;
let bridge: BridgeHandlers;

async function start(overrides: Partial<BridgeServices> = {}) {
  bridge = registerBridgeHandlers({
    settings: new SettingsService(await SettingsStores.load(home, {})),
    getWindow: () => win as never,
    safeZonesDir: safeZonesDir(home),
    safeZoneFiles: { chooseExport, chooseImport },
    ...overrides,
  });
}

beforeEach(() => {
  home = realTempDir("kinetic-zone-ipc-");
  output = join(home, "outside.json");
  ui = { sender, senderFrame: sender.mainFrame };
  chooseExport.mockReset().mockResolvedValue(output);
  chooseImport.mockReset().mockResolvedValue(output);
});
afterEach(() => {
  vi.restoreAllMocks();
  bridge.dispose();
  rmSync(home, { recursive: true, force: true });
});

it("opens a saved set by file name and lets only one edit use its opening revision", async () => {
  await start();
  const lib = page.library;
  const saved = await lib.saveSafeZoneSet(set, null);
  if (!saved.ok) throw new Error(saved.reason);
  expect(await lib.safeZones()).toMatchObject([{ file: saved.file }]);
  const opened = await lib.openSafeZoneSet(saved.file);
  if (!opened.ok) throw new Error(opened.reason);
  expect(opened.source).toEqual({ file: saved.file, revision: expect.any(String) });
  const first = { ...opened.set, name: "First" };
  const next = { ...opened.set, name: "Second" };
  expect(
    await Promise.all([
      lib.saveSafeZoneSet(first, opened.source),
      lib.saveSafeZoneSet(next, opened.source),
    ]),
  ).toMatchObject([{ ok: true }, { ok: false, reason: expect.stringMatching(/changed/) }]);
  expect(await lib.openSafeZoneSet(saved.file)).toMatchObject({ ok: true, set: first });
});

it("uses only main's chosen paths, exports exclusively and imports an unsaved copy", async () => {
  await start();
  const ignored = join(home, "from-page.json");
  expect(await invoke("library:exportSafeZoneSet", set, ignored)).toEqual({ ok: true });
  expect(chooseExport).toHaveBeenCalledWith(win, "safe-zones.json");
  expect(existsSync(ignored)).toBe(false);
  const copy = readFileSync(output);
  expect(await page.library.exportSafeZoneSet({ ...set, name: "New" })).toMatchObject({
    ok: false,
  });
  expect(await invoke("library:importSafeZoneSet", ignored)).toEqual({
    ok: true,
    set: { ...set, id: "draft" },
  });
  expect(chooseImport).toHaveBeenCalledWith(win, "safe-zones.json");
  expect(await page.library.safeZones()).toEqual([]);
  expect(await page.library.openSafeZoneSet(output)).toMatchObject({ ok: false });
  expect(await page.library.saveSafeZoneSet(set, { file: output, revision: "" })).toMatchObject({
    ok: false,
  });
  expect(readFileSync(output)).toEqual(copy);
});

it("returns null on picker cancellation without creating anything", async () => {
  await start();
  chooseExport.mockResolvedValue(null);
  chooseImport.mockResolvedValue(null);
  expect(await page.library.importSafeZoneSet()).toBeNull();
  expect(await page.library.exportSafeZoneSet(set)).toBeNull();
  expect(existsSync(safeZonesDir(home))).toBe(false);
  expect(existsSync(output)).toBe(false);
});

it.each(["library", "pickers"])(
  "refuses a missing %s before asking for a path",
  async (missing) => {
    await start(missing === "library" ? { safeZonesDir: undefined } : { safeZoneFiles: undefined });
    await expect(page.library.importSafeZoneSet()).rejects.toThrow(/unavailable/);
    await expect(page.library.exportSafeZoneSet(set)).rejects.toThrow(/unavailable/);
    if (missing === "library") {
      await expect(page.library.openSafeZoneSet("a.json")).rejects.toThrow(/unavailable/);
      await expect(page.library.saveSafeZoneSet(set, null)).rejects.toThrow(/unavailable/);
    }
    expect(chooseImport).not.toHaveBeenCalled();
    expect(chooseExport).not.toHaveBeenCalled();
  },
);

it("refuses another window or a child frame before calling the library or pickers", async () => {
  await start();
  const opened = vi.spyOn(files, "openSafeZoneSet");
  for (ui of [
    { sender: {}, senderFrame: sender.mainFrame },
    { sender, senderFrame: {} },
  ]) {
    await expect(page.library.openSafeZoneSet("a.json")).rejects.toThrow(/only available/);
    await expect(page.library.saveSafeZoneSet(set, null)).rejects.toThrow(/only available/);
    await expect(page.library.exportSafeZoneSet(set)).rejects.toThrow(/only available/);
    await expect(page.library.importSafeZoneSet()).rejects.toThrow(/only available/);
  }
  expect(opened).not.toHaveBeenCalled();
  expect(chooseImport).not.toHaveBeenCalled();
  expect(chooseExport).not.toHaveBeenCalled();
  expect(existsSync(safeZonesDir(home))).toBe(false);
});

it("checks the page again after each picker", async () => {
  await start();
  const read = vi.spyOn(files, "importSafeZoneSet");
  const switched = async () => {
    sender.mainFrame = {};
    return output;
  };
  chooseImport.mockImplementation(switched);
  chooseExport.mockImplementation(switched);
  await expect(page.library.importSafeZoneSet()).rejects.toThrow(/only available/);
  ui = { sender, senderFrame: sender.mainFrame };
  await expect(page.library.exportSafeZoneSet(set)).rejects.toThrow(/only available/);
  expect(read).not.toHaveBeenCalled();
  expect(existsSync(output)).toBe(false);
});

it("refuses new work and late choices while a restart is saving", async () => {
  const end = Promise.withResolvers<undefined>();
  await start({ restart: () => end.promise });
  const picked = Promise.withResolvers<string>();
  chooseExport.mockReturnValue(picked.promise);
  chooseImport.mockReturnValue(picked.promise);
  const exported = page.library.exportSafeZoneSet(set);
  const imported = page.library.importSafeZoneSet();
  const restart = page.app.restart();
  picked.resolve(output);
  await expect(exported).rejects.toThrow(/restarting/);
  await expect(imported).rejects.toThrow(/restarting/);
  await expect(page.library.saveSafeZoneSet(set, null)).rejects.toThrow(/restarting/);
  await expect(page.library.openSafeZoneSet("a.json")).rejects.toThrow(/restarting/);
  await expect(page.library.exportSafeZoneSet(set)).rejects.toThrow(/restarting/);
  await expect(page.library.importSafeZoneSet()).rejects.toThrow(/restarting/);
  expect(chooseExport).toHaveBeenCalledTimes(1);
  expect(chooseImport).toHaveBeenCalledTimes(1);
  expect(existsSync(output)).toBe(false);
  end.resolve(undefined);
  await restart;
  expect(await page.library.exportSafeZoneSet(set)).toEqual({ ok: true });
});

it("bounds shared references before a save or picker", async () => {
  await start();
  let shared: unknown = {};
  for (let i = 0; i < 25; i++) shared = [shared, shared];
  const save = vi.spyOn(files, "saveSafeZoneSet");
  const draft = { ...set, summary: shared } as ZoneSet;
  await expect(page.library.saveSafeZoneSet(draft, null)).rejects.toThrow(/over/);
  await expect(page.library.exportSafeZoneSet(draft)).rejects.toThrow(/over/);
  expect(save).not.toHaveBeenCalled();
  expect(chooseExport).not.toHaveBeenCalled();
});

it("refuses malformed drafts and missing save sources without creating files", async () => {
  await start();
  const malformed = { ...set, screens: [] };
  expect(await page.library.saveSafeZoneSet(malformed, null)).toMatchObject({ ok: false });
  expect(await page.library.exportSafeZoneSet(malformed)).toMatchObject({ ok: false });
  expect(await invoke("library:saveSafeZoneSet", set)).toMatchObject({ ok: false });
  expect(chooseExport).not.toHaveBeenCalled();
  expect(existsSync(safeZonesDir(home))).toBe(false);
});

it("uses the ending's bounded wait for writes and returns publication details to the editor", async () => {
  const ending = vi.fn();
  await start({
    restart: async ({ writesDone }) => {
      await writesDone("prepare");
      ending();
      await bridge.finishSnapshots();
      await writesDone("settle");
      return undefined;
    },
  });
  const delayed = Promise.withResolvers<Awaited<ReturnType<typeof files.saveSafeZoneSet>>>();
  vi.spyOn(files, "saveSafeZoneSet").mockReturnValue(delayed.promise);
  const save = page.library.saveSafeZoneSet(set, null);
  const done = vi.fn();
  const flush = page.app.restart().then(done);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(ending).toHaveBeenCalledOnce();
  expect(done).not.toHaveBeenCalled();
  const problem = {
    ok: false,
    reason: "Check the file.",
    publication: { file: "set.json", state: "saved" },
  } as const;
  delayed.resolve(problem);
  expect(await save).toEqual(problem);
  await flush;
  const uncertain = {
    ...problem,
    publication: { ...problem.publication, state: "unverified" },
  } as const;
  vi.spyOn(files, "exportSafeZoneSet").mockResolvedValue(uncertain);
  expect(await page.library.exportSafeZoneSet(set)).toEqual(uncertain);
});
