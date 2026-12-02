/**
 * The Export Settings… and Import Settings… commands, page side (`ui/settings/transfer.ts`, plan
 * Task 11): the toasts, the Undo action (its own `restore`, not Ctrl+Z) and the Output lines.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportResult } from "../../src/shared/settings-transfer.js";

type Transfer = typeof import("../../src/ui/settings/transfer.js");
type Store = typeof import("../../src/ui/store.js");
type Log = typeof import("../../src/ui/output/log.js");

let transfer: Transfer;
let store: Store;
let log: Log;
const bridge = {
  exportTo: vi.fn(),
  importFrom: vi.fn(),
  restore: vi.fn(),
};

beforeEach(async () => {
  for (const f of Object.values(bridge)) f.mockReset();
  vi.stubGlobal("window", {
    kinetic: { settings: bridge, output: { append: vi.fn(async () => {}) } },
  });
  vi.resetModules();
  transfer = await import("../../src/ui/settings/transfer.js");
  store = await import("../../src/ui/store.js");
  log = await import("../../src/ui/output/log.js");
});
afterEach(() => vi.unstubAllGlobals());

const toasts = () => store.useStore.getState().toasts;
const lines = () => log.listOutput().map((e) => `${e.level} ${e.source}: ${e.text}`);
const result = (r: Partial<ImportResult>): ImportResult => ({
  applied: [],
  kept: [],
  skipped: [],
  previous: [],
  ...r,
});

describe("Export Settings…", () => {
  it("written: an ok toast", async () => {
    bridge.exportTo.mockResolvedValue({ path: "/x/kinetic-settings.json" });
    await transfer.exportSettingsToFile();
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([["Settings exported", "ok"]]);
  });

  it("cancelled: nothing at all", async () => {
    bridge.exportTo.mockResolvedValue({ cancelled: true });
    await transfer.exportSettingsToFile();
    expect(toasts()).toEqual([]);
  });

  it("refused: one error toast, what then fix", async () => {
    bridge.exportTo.mockResolvedValue({ problem: { key: "settings.export.failed" } });
    await transfer.exportSettingsToFile();
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([
      ["Couldn't export settings. Choose a folder you can write to, then try again.", "bad"],
    ]);
  });
});

describe("Import Settings…", () => {
  const previous = [{ id: "kinetic.appearance.uiScale", had: false }];

  it("all applied: 'Settings imported' (no period) with Undo, which restores", async () => {
    bridge.importFrom.mockResolvedValue(
      result({ applied: ["kinetic.appearance.uiScale"], previous }),
    );
    bridge.restore.mockResolvedValue(undefined);
    await transfer.importSettingsFromFile();
    const [toast] = toasts();
    expect(toast?.text).toBe("Settings imported");
    expect(toast?.tone).toBe("ok");
    expect(toast?.actions?.map((a) => a.label)).toEqual(["Undo"]);
    toast?.actions?.[0]?.run();
    await vi.waitFor(() => expect(bridge.restore).toHaveBeenCalledWith(previous));
    await vi.waitFor(() => expect(toasts().map((t) => t.text)).toContain("Import undone"));
    expect(lines()).toEqual([]);
  });

  it("some skipped and kept: each on its own Output line; the toast says where", async () => {
    bridge.importFrom.mockResolvedValue(
      result({
        applied: ["kinetic.appearance.uiScale"],
        kept: ["acme.a.b"],
        skipped: [{ id: "kinetic.editing.editorCommand", reason: "set on each computer" }],
        previous,
      }),
    );
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => t.text)).toEqual([
      "Settings imported; the skipped ones are listed in Output",
    ]);
    expect(lines()).toEqual([
      "info Settings: Settings import kept acme.a.b for an extension that isn't installed",
      "warn Settings: Settings import skipped kinetic.editing.editorCommand: set on each computer",
    ]);
  });

  it("nothing usable: a warning without Undo, reasons in Output", async () => {
    bridge.importFrom.mockResolvedValue(
      result({ skipped: [{ id: "kinetic.x.y", reason: "not a setting in this version" }] }),
    );
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => [t.text, t.tone, t.actions])).toEqual([
      ["No settings imported; the reasons are in Output", "warn", undefined],
    ]);
    expect(lines()).toHaveLength(1);
  });

  it("an empty file: the same warning, and Output says the file held none", async () => {
    bridge.importFrom.mockResolvedValue(result({}));
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => t.text)).toEqual([
      "No settings imported; the reasons are in Output",
    ]);
    expect(lines()).toEqual(["warn Settings: Settings import: the file holds no settings"]);
  });

  it("a refused file: one error toast", async () => {
    bridge.importFrom.mockResolvedValue({ problem: { key: "settings.import.notSettings" } });
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([
      [
        "That file isn't a Kinetic settings file. Choose a file made by exporting settings from Kinetic.",
        "bad",
      ],
    ]);
  });

  it("cancelled: nothing", async () => {
    bridge.importFrom.mockResolvedValue({ cancelled: true });
    await transfer.importSettingsFromFile();
    expect(toasts()).toEqual([]);
  });

  it("Undo that fails: an error toast; the imported values stay", async () => {
    bridge.importFrom.mockResolvedValue(result({ applied: ["a.b.c"], previous }));
    bridge.restore.mockRejectedValue(new Error("disk full"));
    await transfer.importSettingsFromFile();
    toasts()[0]?.actions?.[0]?.run();
    await vi.waitFor(() =>
      expect(toasts().map((t) => t.text)).toContain(
        "Couldn't undo the import. Check that the disk has space and isn't read-only.",
      ),
    );
  });
});

describe("the commands", () => {
  it("File › Export Settings… and Import Settings… run the two calls", async () => {
    const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
    const registry = await import("../../src/ui/commands/registry.js");
    bridge.exportTo.mockResolvedValue({ cancelled: true });
    bridge.importFrom.mockResolvedValue({ cancelled: true });
    const off = registerDefaultCommands();
    try {
      const mine = registry
        .availableCommands()
        .filter((c) => c.id.startsWith("app.settings."))
        .map((c) => [c.id, c.title, c.category, c.shortcut]);
      expect(mine).toEqual([
        ["app.settings.export", "Export Settings…", "File", undefined],
        ["app.settings.import", "Import Settings…", "File", undefined],
      ]);
      await registry.runCommand("app.settings.export");
      await registry.runCommand("app.settings.import");
      expect(bridge.exportTo).toHaveBeenCalledTimes(1);
      expect(bridge.importFrom).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });
});
