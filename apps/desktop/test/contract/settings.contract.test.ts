/**
 * Contract: settings through the extension API (kineticApi 0.4.0). An extension declares its own
 * sections and settings, reads its own and Kinetic's values, and writes only its own. The bridge
 * is faked like main: values stored as given; a project write answers with its inverse.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { getCommands, runCommand } from "../../src/ui/commands/registry.js";
import {
  activateExtensions,
  createKineticApi,
  setSaveFailedReporter,
} from "../../src/ui/extension-api/host.js";
import type { ApiSetting, ExtensionModule } from "../../src/ui/extension-api/index.js";
import { clearHistory, undoAuthors } from "../../src/ui/history.js";
import { reportSaveFailed } from "../../src/ui/settings/feedback.js";
import {
  clearProjectValues,
  getValue,
  listSections,
  listSettings,
  setProjectValues,
} from "../../src/ui/settings/registry.js";
import { statusItems } from "../../src/ui/shell/status-items.js";
import { useStore } from "../../src/ui/store.js";

type FileScope = "user" | "machine";
const fakeDeps = { copyText: async () => {} };

/** A fake `window.kinetic` whose settings keep values as main does, and whose project answers. */
function fakeBridge() {
  const files: Record<FileScope, Record<string, unknown>> = { user: {}, machine: {} };
  let writes = 0;
  const settings = {
    all: vi.fn(async () => structuredClone(files)),
    set: vi.fn(async (scope: FileScope, id: string, value: unknown) => {
      files[scope][id] = structuredClone(value);
    }),
    reset: vi.fn(async (scope: FileScope, id: string) => {
      delete files[scope][id];
    }),
    onChanged: vi.fn(() => () => {}),
  };
  const prefs: Record<string, unknown> = {};
  const project = {
    applyBatch: vi.fn(
      async (calls: { type: string; payload: { id: string; value?: unknown } }[]) => {
        const call = calls[0] as (typeof calls)[0];
        const { id } = call.payload;
        const had = Object.hasOwn(prefs, id);
        const before = prefs[id];
        if (Object.hasOwn(call.payload, "value")) prefs[id] = call.payload.value;
        else delete prefs[id];
        writes += 1;
        return {
          inverse: [{ type: "setProjectPref", payload: had ? { id, value: before } : { id } }],
          touched: [{ path: ["prefs"] }],
          write: writes,
        };
      },
    ),
    setLocalPref: vi.fn(async () => ({})),
  };
  return { files, prefs, settings, project };
}

let bridge: ReturnType<typeof fakeBridge>;
beforeEach(() => {
  bridge = fakeBridge();
  vi.stubGlobal("window", {
    kinetic: {
      settings: bridge.settings,
      project: bridge.project,
      output: { append: async () => {} },
    },
  });
});
afterEach(() => {
  useStore.setState({ project: null });
  clearProjectValues();
  clearHistory();
  vi.unstubAllGlobals();
});

/** A user setting owned by `ext`, with a title key the core strings file has under no owner. */
function size(over: Partial<ApiSetting> = {}): ApiSetting {
  return {
    id: "ext.look.size",
    section: "appearance",
    scope: "user",
    kind: { type: "number", min: 0, max: 10, step: 1 },
    default: 2,
    title: "ext.look.size.title",
    ...over,
  };
}

/** An `ext` API whose strings hold the title keys these tests use. */
function extApi(owner = "ext") {
  const api = createKineticApi(owner, fakeDeps);
  const off = api.registerStrings("en", {
    [`${owner}.look.size.title`]: { text: "Size", slot: "label", note: "Test setting label." },
    [`${owner}.look.title`]: { text: "Look", slot: "title", note: "Test section title." },
    [`${owner}.look.size.description`]: {
      text: "How big the test thing is.",
      slot: "description",
      note: "Test setting description.",
    },
  });
  return { api, off };
}

const ids = () => listSettings().map((d) => d.id);

describe("api.registerSetting", () => {
  it("throws on an id that doesn't start with the owner, or isn't <owner>.<section>.<name>", () => {
    const { api, off } = extApi();
    expect(() => api.registerSetting(size({ id: "other.look.size" }))).toThrow('"ext."');
    expect(() => api.registerSetting(size({ id: "kinetic.look.size" }))).toThrow('"ext."');
    expect(() => api.registerSetting(size({ id: "ext.size" }))).toThrow();
    expect(ids()).not.toContain("other.look.size");
    off();
  });

  it("appears in listSettings once registered, with the fields the API names only", () => {
    const { api, off } = extApi();
    const un = api.registerSetting({
      ...size(),
      description: "ext.look.size.description",
      // a script can pass anything: a check the API doesn't offer is not taken
      check: () => "nope",
    } as ApiSetting);
    const def = listSettings().find((d) => d.id === "ext.look.size");
    expect(def).toMatchObject({ id: "ext.look.size", scope: "user", default: 2 });
    expect(def && "check" in def).toBe(false);
    expect(createKineticApi("ext", fakeDeps).settings.get("ext.look.size")).toBe(2);
    un();
    off();
  });

  it("throws on a kind the API doesn't offer (json), and on a default its kind refuses", () => {
    const { api, off } = extApi();
    expect(() =>
      api.registerSetting(size({ kind: { type: "json" } as unknown as ApiSetting["kind"] })),
    ).toThrow();
    expect(() => api.registerSetting(size({ default: 11 }))).toThrow();
    expect(() => api.registerSetting(size({ scope: "everywhere" as "user" }))).toThrow();
    expect(ids()).not.toContain("ext.look.size");
    off();
  });

  it("throws when its title or description is not one of its own strings keys", () => {
    const { api, off } = extApi();
    expect(() => api.registerSetting(size({ title: "settings.appearance.uiScale.title" }))).toThrow(
      '"ext."',
    );
    expect(() => api.registerSetting(size({ title: "ext.look.missing" }))).toThrow();
    expect(() =>
      api.registerSetting(size({ description: "settings.editing.editorCommand.description" })),
    ).toThrow('"ext."');
    off();
  });

  it("throws for the Agents section: its rows are what Kinetic checks, and nothing else", () => {
    const { api, off } = extApi();
    expect(() => api.registerSetting(size({ section: "agents" }))).toThrow(/section/);
    off();
  });

  it("throws when its section is neither its own nor one of Kinetic's", () => {
    const { api, off } = extApi();
    expect(() => api.registerSetting(size({ section: "other.look" }))).toThrow();
    off();
  });

  it("refuses an enum option without a title key of its own", () => {
    const { api, off } = extApi();
    const kind = { type: "enum", options: [{ value: "a", name: "Anything I like" }] };
    expect(() =>
      api.registerSetting(
        size({ kind: kind as unknown as ApiSetting["kind"], default: "a" as unknown as number }),
      ),
    ).toThrow();
    off();
  });

  it("unregistering hides it and keeps its stored value; registering again restores it", async () => {
    const { api, off } = extApi();
    const un = api.registerSetting(size());
    await api.settings.set("ext.look.size", 5);
    expect(bridge.settings.set).toHaveBeenCalledWith("user", "ext.look.size", 5);
    un();
    expect(ids()).not.toContain("ext.look.size");
    expect(api.settings.get("ext.look.size")).toBeUndefined();
    expect(bridge.settings.reset).not.toHaveBeenCalled();
    const again = api.registerSetting(size());
    expect(api.settings.get("ext.look.size")).toBe(5);
    again();
    off();
  });

  it("an extension turned off keeps its stored values; turned on again, they are back", async () => {
    const mod: ExtensionModule = {
      id: "ext",
      title: "Ext",
      activate(api) {
        api.registerStrings("en", {
          "ext.look.size.title": { text: "Size", slot: "label", note: "Test setting label." },
        });
        api.registerSetting(size());
      },
    };
    const first = activateExtensions([mod], fakeDeps);
    expect(first.failed).toEqual([]);
    await createKineticApi("ext", fakeDeps).settings.set("ext.look.size", 7);
    first.deactivate();
    expect(ids()).not.toContain("ext.look.size");
    const second = activateExtensions([mod], fakeDeps);
    expect(getValue("ext.look.size")).toBe(7);
    second.deactivate();
  });
});

describe("api.registerSettingsSection", () => {
  it("an order before Kinetic's own sections is moved after them", () => {
    const { api, off } = extApi();
    const un = api.registerSettingsSection({
      id: "ext.look",
      title: "ext.look.title",
      tab: "app",
      order: -5,
    });
    const ids = listSections("app").map((s) => s.id);
    expect(ids.indexOf("ext.look")).toBeGreaterThan(ids.indexOf("output"));
    expect(ids.at(-1)).toBe("ext.look");
    un();
    off();
  });

  it("adds a section of its own to a tab; unregistering removes it", () => {
    const { api, off } = extApi();
    const un = api.registerSettingsSection({ id: "ext.look", title: "ext.look.title", tab: "app" });
    expect(listSections("app").map((s) => s.id)).toContain("ext.look");
    const unSetting = api.registerSetting(size({ section: "ext.look" }));
    expect(ids()).toContain("ext.look.size");
    unSetting();
    un();
    expect(listSections().map((s) => s.id)).not.toContain("ext.look");
    off();
  });

  it("throws on an id not starting with the owner, a title not its own, or a bad tab", () => {
    const { api, off } = extApi();
    expect(() =>
      api.registerSettingsSection({ id: "look", title: "ext.look.title", tab: "app" }),
    ).toThrow('"ext."');
    expect(() =>
      api.registerSettingsSection({ id: "ext.look", title: "settings.section.video", tab: "app" }),
    ).toThrow('"ext."');
    expect(() =>
      api.registerSettingsSection({
        id: "ext.look",
        title: "ext.look.title",
        tab: "elsewhere" as "app",
      }),
    ).toThrow();
    expect(listSections().map((s) => s.id)).not.toContain("ext.look");
    off();
  });
});

describe("api.settings.get", () => {
  it("reads Kinetic's own settings", () => {
    expect(createKineticApi("ext", fakeDeps).settings.get("kinetic.appearance.uiScale")).toBe(1);
  });

  it("throws for another extension's setting", () => {
    const { api: other, off } = extApi("other");
    const un = other.registerSetting(
      size({ id: "other.look.size", title: "other.look.size.title" }),
    );
    expect(other.settings.get("other.look.size")).toBe(2);
    expect(() => createKineticApi("ext", fakeDeps).settings.get("other.look.size")).toThrow(
      '"ext."',
    );
    un();
    off();
  });

  it("gives a value it cannot change: an object setting comes back frozen", () => {
    const api = createKineticApi("ext", fakeDeps);
    const presets = api.settings.get("kinetic.layout.presets");
    expect(Object.isFrozen(presets)).toBe(true);
    expect(api.settings.get("kinetic.layout.presets")).toBe(presets);
    expect(getValue("kinetic.layout.presets")).toEqual([]);
  });
});

describe("api.settings.subscribe", () => {
  it("calls back when that setting's value changes, and not for others", async () => {
    const { api, off } = extApi();
    const un = api.registerSetting(size());
    const seen = vi.fn();
    const stop = api.settings.subscribe("ext.look.size", seen);
    await api.settings.set("ext.look.size", 3);
    expect(seen).toHaveBeenCalledTimes(1);
    const other = api.registerSetting(size({ id: "ext.look.other" }));
    await api.settings.set("ext.look.other", 6);
    expect(seen).toHaveBeenCalledTimes(1);
    other();
    stop();
    await api.settings.set("ext.look.size", 4);
    expect(seen).toHaveBeenCalledTimes(1);
    un();
    off();
  });

  it("calls back in a microtask, never inside the change: a callback that sets again doesn't recurse", async () => {
    const { api, off } = extApi();
    const un = api.registerSetting(size());
    let depth = 0;
    let deepest = 0;
    let calls = 0;
    const stop = api.settings.subscribe("ext.look.size", () => {
      depth++;
      deepest = Math.max(deepest, depth);
      calls++;
      if (calls < 3) void api.settings.set("ext.look.size", 3 + calls);
      depth--;
    });
    const p = api.settings.set("ext.look.size", 3);
    expect(calls).toBe(0);
    await p;
    await vi.waitFor(() => expect(calls).toBe(3));
    expect(deepest).toBe(1);
    stop();
    un();
    off();
  });

  it("throws for another extension's setting", () => {
    expect(() =>
      createKineticApi("ext", fakeDeps).settings.subscribe("other.a.b", () => {}),
    ).toThrow('"ext."');
  });
});

describe("api.settings.set", () => {
  it("rejects another owner's id, Kinetic's own included, writing nothing", async () => {
    const api = createKineticApi("ext", fakeDeps);
    await expect(api.settings.set("kinetic.appearance.uiScale", 1.5)).rejects.toThrow('"ext."');
    await expect(api.settings.set("other.look.size", 3)).rejects.toThrow('"ext."');
    expect(bridge.settings.set).not.toHaveBeenCalled();
    expect(getValue("kinetic.appearance.uiScale")).toBe(1);
  });

  it("rejects an own id that isn't registered, and a value its kind refuses", async () => {
    const { api, off } = extApi();
    await expect(api.settings.set("ext.look.size", 3)).rejects.toThrow();
    const un = api.registerSetting(size());
    await expect(api.settings.set("ext.look.size", 11)).rejects.toThrow();
    await expect(api.settings.set("ext.look.size", "3")).rejects.toThrow();
    expect(bridge.settings.set).not.toHaveBeenCalled();
    un();
    off();
  });

  it("a write main can't save says so once, as Kinetic's error toast; a refused value says nothing", async () => {
    // wired as the app wires it at start (main.tsx)
    setSaveFailedReporter(reportSaveFailed);
    const { api, off } = extApi();
    const un = api.registerSetting(size());
    useStore.setState({ toasts: [] });
    await expect(api.settings.set("ext.look.size", 11)).rejects.toThrow();
    expect(useStore.getState().toasts).toEqual([]);
    bridge.settings.set.mockRejectedValueOnce(new Error("disk full"));
    await expect(api.settings.set("ext.look.size", 3)).rejects.toThrow("disk full");
    expect(useStore.getState().toasts.map((x) => [x.text, x.tone])).toEqual([
      ["Couldn't save Size. Check that the disk has space and isn't read-only.", "bad"],
    ]);
    un();
    off();
  });

  it("a project setting is a setProjectPref operation that Ctrl+Z (app.undo) undoes", async () => {
    const offDefaults = registerDefaultCommands();
    const { api, off } = extApi();
    const un = api.registerSetting(
      size({
        id: "ext.look.flag",
        scope: "project",
        kind: { type: "boolean" },
        default: false as unknown as number,
      }),
    );
    setProjectValues({});
    // Undo needs an open project (needsProject, #174)
    useStore.setState({ project: { load: { project: {} } } as never });
    await api.settings.set("ext.look.flag", true);
    expect(bridge.project.applyBatch).toHaveBeenCalledWith(
      [
        {
          type: "setProjectPref",
          payload: { id: "ext.look.flag", value: true },
        },
      ],
      expect.anything(),
    );
    expect(api.settings.get("ext.look.flag")).toBe(true);
    expect(bridge.settings.set).not.toHaveBeenCalled();
    // the history says who made the change: this extension, not the user (I4)
    expect(undoAuthors()).toEqual(["extension:ext"]);
    await runCommand("app.undo");
    expect(bridge.project.applyBatch).toHaveBeenLastCalledWith(
      [
        {
          type: "setProjectPref",
          payload: { id: "ext.look.flag" },
        },
      ],
      expect.anything(),
    );
    expect(bridge.prefs).toEqual({});
    expect(api.settings.get("ext.look.flag")).toBe(false);
    un();
    off();
    offDefaults();
  });
});

describe("the owner", () => {
  /** An id that reads as the owner's the first time and as another owner's after that. */
  function shifty<T extends object>(base: T, mine: string, theirs: string): T {
    let reads = 0;
    return Object.defineProperty({ ...base }, "id", {
      enumerable: true,
      get: () => (reads++ === 0 ? mine : theirs),
    });
  }

  it("checks the id it registers: one read, so a getter can't swap it after the check", () => {
    const { api, off } = extApi();
    const offs = [
      api.registerSetting(shifty(size(), "ext.look.size", "other.look.size")),
      api.registerSettingsSection(
        shifty({ id: "", title: "ext.look.title", tab: "app" as const }, "ext.look", "other.look"),
      ),
      api.registerCommand(
        shifty(
          { id: "", title: api.t("ext.look.title"), category: "View" as const, run: () => {} },
          "ext.cmd",
          "other.cmd",
        ),
      ),
      api.registerStatusItem(
        shifty(
          { id: "", side: "left" as const, order: 0, component: () => null },
          "ext.item",
          "other.item",
        ),
      ),
      api.registerCheckSource(
        shifty({ id: "", get: () => [], subscribe: () => () => {} }, "ext.src", "other.src"),
      ),
    ];
    expect(ids()).toContain("ext.look.size");
    expect(ids()).not.toContain("other.look.size");
    expect(listSections().map((s) => s.id)).toContain("ext.look");
    expect(listSections().map((s) => s.id)).not.toContain("other.look");
    const commands = getCommands().map((c) => c.id);
    expect(commands).toContain("ext.cmd");
    expect(commands).not.toContain("other.cmd");
    expect(statusItems("left").map((i) => i.id)).toEqual(["ext.item"]);
    for (const o of offs.reverse()) o();
    off();
  });

  it("is a lower-case id, and never Kinetic's own", () => {
    expect(() => createKineticApi("kinetic", fakeDeps)).toThrow();
    expect(() => createKineticApi("checkCount", fakeDeps)).toThrow();
    expect(() => createKineticApi("a.b", fakeDeps)).toThrow();
    const r = activateExtensions([{ id: "kinetic", title: "Kinetic", activate() {} }], fakeDeps);
    expect(r.active).toEqual([]);
    expect(r.failed.map((f) => f.id)).toEqual(["kinetic"]);
  });
});
