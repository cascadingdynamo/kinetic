/**
 * Settings' undo names who changed a user setting since its change (review I3): this page's own
 * last write to it (the main window, an extension), else, when the app can't tell (main changed
 * it: an import), "changed since this window's change". Never a guess between sources.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { undoSettings } from "../../src/ui/settings/feedback.js";
import {
  askMainToWrite,
  lastWriterOf,
  loadSettings,
  registerSetting,
  settleSettings,
  setValue,
} from "../../src/ui/settings/registry.js";
import { clearSettingsUndo, recorded } from "../../src/ui/settings/undo.js";
import { inSettings } from "../../src/ui/settings/window-key.js";
import { useStore } from "../../src/ui/store.js";

const ID = "kinetic.editing.testNamed";
const OTHER = "kinetic.editing.testNamedOther";
const files: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
let announce: () => void = () => {};
const bridge = {
  all: vi.fn(async () => structuredClone(files)),
  set: vi.fn(async (scope: "user" | "machine", id: string, value: unknown) => {
    files[scope][id] = structuredClone(value);
  }),
  reset: vi.fn(async (scope: "user" | "machine", id: string) => {
    delete files[scope][id];
  }),
  onChanged: vi.fn((cb: () => void) => {
    announce = cb;
    return () => {};
  }),
};

beforeEach(async () => {
  files.user = {};
  files.machine = {};
  useStore.setState({ toasts: [] });
  vi.stubGlobal("window", { kinetic: { settings: bridge, window: { setZoom: async () => {} } } });
  await loadSettings();
  try {
    registerSetting({
      id: OTHER,
      section: "editing",
      scope: "user",
      kind: { type: "boolean" },
      default: false,
      title: "settings.appearance.uiScale.title",
      since: "0.7.0",
    });
  } catch {
    // registered by an earlier test of this file
  }
  try {
    registerSetting({
      id: ID,
      section: "editing",
      scope: "user",
      kind: { type: "boolean" },
      default: false,
      title: "settings.appearance.language.title",
      since: "0.7.0",
    });
  } catch {
    // registered by an earlier test of this file
  }
});
afterEach(() => {
  clearSettingsUndo();
  vi.unstubAllGlobals();
});

/** Settings' own change of the setting, recorded in its undo. */
const changeInSettings = () =>
  inSettings(() => recorded(ID, () => setValue(ID, true).then(() => true)));
const said = () => useStore.getState().toasts.map((t) => t.text);

describe("who changed a user setting since Settings' change (review I3)", () => {
  it("the main window: you changed it there", async () => {
    await changeInSettings();
    await setValue(ID, false);
    await undoSettings();
    expect(said()).toEqual(["Language not undone: you changed it in the main window"]);
  });

  it("an extension: named by its id", async () => {
    await changeInSettings();
    await setValue(ID, false, "extension:grid");
    await undoSettings();
    expect(said()).toEqual(["Language not undone: extension “grid” changed it after"]);
  });

  it("another program changed settings.json: named so (the owner's wording)", async () => {
    await changeInSettings();
    files.user[ID] = false;
    announce();
    await settleSettings();
    await undoSettings();
    expect(said()).toEqual(["Language not undone: another program changed settings.json"]);
  });

  it("an import run from the main window, and its undo there, are named", async () => {
    await changeInSettings();
    await askMainToWrite([ID], "import", async () => {
      files.user[ID] = false;
      announce();
    });
    await undoSettings();
    expect(said()).toEqual(["Language not undone: an import in the main window changed it"]);
    useStore.setState({ toasts: [] });
    await changeInSettings();
    await askMainToWrite([ID], "importUndo", async () => {
      files.user[ID] = false;
      announce();
    });
    await undoSettings();
    expect(said()).toEqual(["Language not undone: you undid an import in the main window"]);
  });

  it("settings left by different actors: each named, one sentence each", async () => {
    await changeInSettings();
    await inSettings(() => recorded(OTHER, () => setValue(OTHER, true).then(() => true)));
    await setValue(ID, false);
    await setValue(OTHER, false, "agent:Claude");
    await undoSettings();
    expect(said()).toEqual([
      "Interface Size not undone: Claude changed it after; Language not undone: you changed it in the main window",
    ]);
  });

  it("Settings' own undo is written as Settings' (re-review minor 4)", async () => {
    await changeInSettings();
    await inSettings(() => undoSettings());
    expect(lastWriterOf(ID)).toEqual({ by: "you", window: "settings" });
  });
});
