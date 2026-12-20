import { BUILTIN_SETS, type ZoneSet } from "@kinetic/project";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getOverlay, setOverlay } from "../../src/ui/commands/overlays.js";
import { getCommands, isAvailable, runCommand } from "../../src/ui/commands/registry.js";
import { registerSafeZoneCommands } from "../../src/ui/panels/preview/safe-zones.js";
import { openDraft } from "../../src/ui/safe-zones/editor/draft.js";
import {
  editorChoices,
  editorFiles,
  editorHold,
  openChoice,
} from "../../src/ui/safe-zones/editor/files.js";
import { session } from "../../src/ui/safe-zones/editor/session.js";
import { registerZoneEditorOverlay } from "../../src/ui/safe-zones/editor/ZoneEditorOverlay.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { registerUnsavedSource, unsavedTotal } from "../../src/ui/shell/unsaved-ending.js";
import { useStore } from "../../src/ui/store.js";
import { MAIN_WINDOW, runInWindow, setWindowScope } from "../../src/ui/window-scope.js";

const files = () => {
  const library = {
    safeZones: vi.fn(async () => []),
    openSafeZoneSet: vi.fn(),
    importSafeZoneSet: vi.fn(),
    saveSafeZoneSet: vi.fn(),
    exportSafeZoneSet: vi.fn(),
  };
  vi.stubGlobal("window", { kinetic: { library } });
  return library;
};

const set = { ...BUILTIN_SETS[0], id: "draft", name: "Weekend" } as ZoneSet;
const source = { file: "brand-b.json", revision: "opened" };
const offs: Array<() => void> = [];
afterEach(() => {
  setOverlay(null);
  for (const off of offs.splice(0).reverse()) off();
  useStore.setState({ project: null });
  resetZoneLibrary();
  vi.unstubAllGlobals();
});

describe("the Safe Zones editor command", () => {
  it("opens in main for a project, even from another window, without changing the preview", async () => {
    const focus = vi.fn();
    offs.push(
      setWindowScope({
        current: () => MAIN_WINDOW,
        kindOf: (key) => key.split(":")[0],
        documentOf: () => undefined,
        drawsUi: () => true,
        focus,
      }),
    );
    offs.push(registerZoneEditorOverlay(), registerSafeZoneCommands());
    const cmd = getCommands().find((c) => c.id === "view.safeZones.edit");
    if (!cmd) throw Error("Missing editor command");
    expect(isAvailable(cmd)).toBe(false);
    useStore.setState({
      project: { load: { project: { settings: { width: 1920, height: 1080 } } } } as never,
    });
    expect(isAvailable(cmd)).toBe(true);
    const before = useStore.getState().view.safeZones;
    await runInWindow("panel:1", () => runCommand(cmd.id));
    expect(getOverlay(MAIN_WINDOW)).toBe("zoneEditor");
    expect(focus).toHaveBeenCalledWith(MAIN_WINDOW);
    expect(getOverlay("panel:1")).toBeNull();
    expect(useStore.getState().view.safeZones).toEqual(before);
    const preview = getCommands().find((c) => c.id === "view.safeZones.set.tiktok");
    expect(preview && isAvailable(preview)).toBe(false);
  });

  it("offers every built-in viewer as a copy, and opens each user viewer by its own file", async () => {
    const lib = files();
    const { id: _id, ...data } = set;
    await loadZoneLibrary(async () =>
      ["Main", "Stories"].map((viewer, i) => ({
        file: i ? source.file : "brand-a.json",
        json: { kineticSafeZones: 1, ...data, app: "brand", viewer },
      })),
    );
    const choices = editorChoices();
    expect(choices).toHaveLength(1 + BUILTIN_SETS.length + 2);
    expect(choices.map((c) => c.label)).toEqual(
      expect.arrayContaining([
        "New Set",
        "Copy of TikTok (iPhone)",
        "Copy of Reels (From a message)",
      ]),
    );
    const choice = (value: string) => {
      const selected = choices.find((c) => c.value === value);
      if (!selected) throw new Error(value);
      return selected;
    };
    expect(await openChoice(choice("new"))).toEqual({ ok: true, initial: null, source: null });
    expect(await openChoice(choice("tiktok-ios"))).toMatchObject({
      initial: { viewer: "iPhone" },
      source: null,
    });
    expect(lib.openSafeZoneSet).not.toHaveBeenCalled();
    const stories = choice("user.brand-b");
    expect(stories.label).toContain("Stories");
    expect(stories.label).toContain("brand-b.json");
    // The registry can reload before the user activates a row. Its file remains pinned.
    await loadZoneLibrary(async () => []);
    lib.openSafeZoneSet.mockResolvedValue({ ok: true, set, source });
    expect(await openChoice(stories)).toEqual({ ok: true, initial: set, source });
    expect(lib.openSafeZoneSet).toHaveBeenCalledWith("brand-b.json");
    lib.openSafeZoneSet.mockResolvedValue({ ok: false, reason: "File removed." });
    expect(await openChoice(stories)).toEqual({ ok: false, reason: "File removed." });
  });

  it("imports only as a new draft, preserving picker cancellation and refusal", async () => {
    const lib = files();
    lib.importSafeZoneSet
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: false, reason: "Bad file." })
      .mockResolvedValueOnce({ ok: true, set });
    expect(await openChoice("import")).toBeNull();
    expect(await openChoice("import")).toEqual({ ok: false, reason: "Bad file." });
    expect(await openChoice("import")).toEqual({ ok: true, initial: set, source: null });
    expect(lib.saveSafeZoneSet).not.toHaveBeenCalled();
  });
});

describe("a file belongs to a draft only after opening that file", () => {
  it("forwards the opening revision, never falls back to creating a new set on conflict", async () => {
    const lib = files();
    const say = vi.fn();
    const editor = editorFiles(source, say);
    lib.saveSafeZoneSet
      .mockResolvedValueOnce({ ok: false, reason: "Reopen or export." })
      .mockResolvedValueOnce({ ok: true, file: source.file });
    expect(await editor.onSave(set)).toBe(false);
    expect(say).toHaveBeenCalledWith(
      expect.objectContaining({ message: { tone: "bad", text: { what: "Reopen or export." } } }),
    );
    expect(lib.safeZones).not.toHaveBeenCalled();
    expect(await editor.onSave(set)).toBe(true);
    expect(lib.saveSafeZoneSet.mock.calls).toEqual([
      [set, source],
      [set, source],
    ]);
    expect(lib.safeZones).toHaveBeenCalledOnce();
  });
  it.each(["saved", "unverified"] as const)(
    "keeps a %s publication, refreshes and offers export without duplicating it",
    async (state) => {
      const lib = files();
      const say = vi.fn();
      const editor = editorFiles(null, say);
      const reason = state === "saved" ? "Saved. Check permissions." : "Check for duplicates.";
      lib.saveSafeZoneSet.mockResolvedValue({
        ok: false,
        reason,
        publication: { file: "copy.json", state },
      });
      expect(await editor.onSave(set)).toBe(false);
      expect(lib.saveSafeZoneSet).toHaveBeenCalledWith(set, null);
      expect(say.mock.lastCall?.[0]).toMatchObject({
        message: { tone: state === "saved" ? "warn" : "bad" },
        blocked: reason,
      });
      expect(lib.safeZones).toHaveBeenCalledOnce();
      expect(await editor.onSave(set)).toBe(false);
      expect(lib.saveSafeZoneSet).toHaveBeenCalledOnce();
      lib.exportSafeZoneSet
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ok: false, reason: "Use a new file." })
        .mockResolvedValueOnce({ ok: true });
      const before = say.mock.lastCall;
      await editor.onExport(set);
      expect(say.mock.lastCall).toEqual(before);
      await editor.onExport(set);
      expect(say.mock.lastCall?.[0]).toMatchObject({
        message: { text: { what: "Use a new file." } },
        blocked: reason,
      });
      await editor.onExport(set);
      expect(say.mock.lastCall?.[0]).toMatchObject({ message: { tone: "info" }, blocked: reason });
      expect(lib.safeZones).toHaveBeenCalledOnce();
    },
  );
  it("does not make an export warning block saving to the library", async () => {
    const lib = files();
    const say = vi.fn();
    const editor = editorFiles(null, say);
    lib.exportSafeZoneSet.mockResolvedValue({
      ok: false,
      reason: "Check the export.",
      publication: { file: "export.json", state: "unverified" },
    });
    await editor.onExport(set);
    expect(say.mock.lastCall?.[0].blocked).toBeUndefined();
    lib.saveSafeZoneSet.mockResolvedValue({ ok: true, file: "new.json" });
    expect(await editor.onSave(set)).toBe(true);
  });
});

it("protects a dirty draft or an in-flight write, and restores the exact hold if quit is cancelled", async () => {
  const gate = Promise.withResolvers<void>();
  const hold = editorHold("Safe Zones", () => gate.promise);
  offs.push(registerUnsavedSource(hold));
  const before = unsavedTotal();
  const changed = vi.fn();
  offs.push(hold.subscribe(changed));
  hold.update({ dirty: false, busy: true });
  expect(unsavedTotal()).toBe(before + 1);
  const flushed = vi.fn();
  const done = hold.flush().then(flushed);
  await Promise.resolve();
  expect(flushed).not.toHaveBeenCalled();
  hold.update({ dirty: true, busy: false });
  gate.resolve();
  await done;
  expect(flushed).toHaveBeenCalledOnce();
  expect(hold.files()).toEqual(["Safe Zones"]);
  const restore = hold.discard();
  expect(unsavedTotal()).toBe(before);
  restore();
  expect(unsavedTotal()).toBe(before + 1);
  hold.update({ dirty: false, busy: false });
  expect(unsavedTotal()).toBe(before);
  expect(changed).toHaveBeenCalled();
});

it("a discard only covers the edits already made, even when the draft stays dirty", () => {
  const editor = session(openDraft(set, { w: 1080, h: 1920 }));
  const hold = editorHold("Safe Zones", editor.flush);
  const report = vi.fn();
  offs.push(
    editor.subscribe(() => hold.update(editor.read())),
    hold.subscribe(report),
  );
  const rename = (name: string) => editor.change((d) => ({ ...d, set: { ...d.set, name } }));
  rename("First");
  const first = hold.discard();
  expect(hold.files()).toEqual([]);
  rename("Second");
  expect(hold.files()).toEqual(["Safe Zones"]);
  rename("Third");
  expect(report).toHaveBeenCalledTimes(3);
  const second = hold.discard();
  first();
  expect(hold.files()).toEqual([]);
  second();
  expect(hold.files()).toEqual(["Safe Zones"]);
  const third = hold.discard();
  expect(hold.files()).toEqual([]);
  third();
  expect(hold.files()).toEqual(["Safe Zones"]);
  expect(editor.draft().set.name).toBe("Third");
});

it("a save requested after discard holds the quit until it finishes and stays clean after cancellation", async () => {
  const editor = session(openDraft(set, { w: 1080, h: 1920 }));
  const hold = editorHold("Safe Zones", editor.flush);
  offs.push(editor.subscribe(() => hold.update(editor.read())));
  editor.change((d) => ({ ...d, set: { ...d.set, name: "Saved" } }));
  const restore = hold.discard();
  const gate = Promise.withResolvers<boolean>();
  const save = editor.run("save", {
    onSave: () => gate.promise,
    onExport: vi.fn(),
    onClose: vi.fn(),
    discard: vi.fn(),
  });
  expect(hold.files()).toEqual(["Safe Zones"]);
  gate.resolve(true);
  await hold.flush();
  expect(await save).toBe(true);
  expect(hold.files()).toEqual([]);
  restore();
  expect(hold.files()).toEqual([]);
});
