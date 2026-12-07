/**
 * Settings' undo names who changed a user setting since its change (review I3): this page's own
 * last write to it (the main window, an extension), else, when the app can't tell (main changed
 * it: an import), "changed since this window's change". Never a guess between sources.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { undoSettings } from "../../src/ui/settings/feedback.js";
import { loadSettings, registerSetting, setValue } from "../../src/ui/settings/registry.js";
import { clearSettingsUndo, recorded } from "../../src/ui/settings/undo.js";
import { inSettings } from "../../src/ui/settings/window-key.js";
import { useStore } from "../../src/ui/store.js";

const ID = "kinetic.editing.testNamed";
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
  useStore.setState({ toasts: [] });
  vi.stubGlobal("window", { kinetic: { settings: bridge, window: { setZoom: async () => {} } } });
  await loadSettings();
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
    expect(said()).toEqual(["Language not undone: the extension “grid” changed it"]);
  });

  it("main changed it (an import): the app can't tell who, and says so plainly", async () => {
    await changeInSettings();
    files.user[ID] = false;
    announce();
    await vi.waitFor(() => expect(useStore.getState().toasts).toEqual([]));
    await new Promise((r) => setTimeout(r, 0));
    await undoSettings();
    expect(said()).toEqual(["Language not undone: changed since this window's change"]);
  });
});
