/**
 * The UI settings runtime (`ui/settings/registry.ts`): the registry the dialog, the extension
 * door and every reader use. The bridge is faked; each test gets a fresh module.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_SECTIONS, CORE_SETTINGS, coreSetting } from "../../src/shared/settings/core.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import { acrossIpc } from "../helpers/across-ipc.js";

type Scope = "user" | "machine";
type Runtime = typeof import("../../src/ui/settings/registry.js");

/** A fake `window.kinetic.settings` that keeps values like main does (stored as given). */
function fakeBridge(initial: Partial<Record<Scope, Record<string, unknown>>> = {}) {
  const files: Record<Scope, Record<string, unknown>> = {
    user: { ...initial.user },
    machine: { ...initial.machine },
  };
  const listeners = new Set<(scope: Scope, id: string) => void>();
  const emit = (scope: Scope, id: string) => {
    for (const l of listeners) l(scope, id);
  };
  const settings = {
    all: vi.fn(async () => structuredClone(files)),
    atStart: vi.fn(async () => structuredClone(files)),
    set: vi.fn(async (scope: Scope, id: string, value: unknown) => {
      files[scope][id] = structuredClone(value);
      emit(scope, id);
    }),
    reset: vi.fn(async (scope: Scope, id: string) => {
      delete files[scope][id];
      emit(scope, id);
    }),
    onChanged: vi.fn((cb: (scope: Scope, id: string) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    }),
  };
  return { files, settings, emit };
}

let bridge: ReturnType<typeof fakeBridge>;
let rt: Runtime;

async function start(initial?: Partial<Record<Scope, Record<string, unknown>>>) {
  bridge = fakeBridge(initial);
  vi.stubGlobal("window", { kinetic: { settings: bridge.settings } });
  vi.resetModules();
  rt = await import("../../src/ui/settings/registry.js");
  await rt.loadSettings();
}

/** Waits for promise callbacks queued by the runtime (a re-read after a change). */
const flush = () => new Promise((r) => setTimeout(r, 0));

const ACME = defineSetting({
  id: "acme.a.b",
  section: "acme",
  scope: "user",
  kind: { type: "number", min: 0, max: 10, step: 1 },
  default: 2,
  title: "acme.a.b.title",
  since: "1.0.0",
});

beforeEach(() => start());
afterEach(() => vi.unstubAllGlobals());

describe("the settings runtime", () => {
  it("lists the core settings and sections at start", () => {
    expect(rt.listSettings().map((d) => d.id)).toEqual(CORE_SETTINGS.map((d) => d.id));
    expect(rt.listSections("app").map((s) => s.id)).toEqual(
      CORE_SECTIONS.filter((s) => s.tab === "app").map((s) => s.id),
    );
    expect(rt.listSections("project").map((s) => s.id)).toEqual(["video", "snapshots"]);
    expect(rt.listSections()).toHaveLength(CORE_SECTIONS.length);
  });

  it("gives the default when nothing is stored", () => {
    expect(rt.getValue("kinetic.appearance.uiScale")).toBe(1);
    expect(rt.isChanged("kinetic.appearance.uiScale")).toBe(false);
    expect(rt.isBad("kinetic.appearance.uiScale")).toBe(false);
  });

  it("rejects an invalid value without calling the bridge", async () => {
    await expect(rt.setValue("kinetic.appearance.uiScale", 3)).rejects.toThrow();
    expect(bridge.settings.set).not.toHaveBeenCalled();
    expect(rt.getValue("kinetic.appearance.uiScale")).toBe(1);
  });

  it("rejects a check failure with the check's strings key", async () => {
    await expect(rt.setValue("kinetic.editing.editorCommand", "code")).rejects.toThrow(
      "settings.editing.editorCommand.fileMissing",
    );
    expect(bridge.settings.set).not.toHaveBeenCalled();
  });

  it("rejects a value that isn't plain JSON without calling the bridge", async () => {
    await expect(
      rt.setValue("kinetic.layout.presets", [{ name: "a", layout: { x: undefined } }]),
    ).rejects.toThrow();
    await expect(
      rt.setValue("kinetic.layout.presets", [{ name: "a", layout: Number.NaN }]),
    ).rejects.toThrow();
    expect(bridge.settings.set).not.toHaveBeenCalled();
  });

  it("rejects an id it doesn't know", async () => {
    await expect(rt.setValue("acme.nope.x", 1)).rejects.toThrow();
    await expect(rt.resetValue("acme.nope.x")).rejects.toThrow();
    expect(rt.getValue("acme.nope.x")).toBeUndefined();
  });

  it("routes a user setting to settings.set('user', …) and isChanged flips", async () => {
    await rt.setValue("kinetic.appearance.uiScale", 1.5);
    expect(bridge.settings.set).toHaveBeenCalledWith("user", "kinetic.appearance.uiScale", 1.5);
    expect(rt.getValue("kinetic.appearance.uiScale")).toBe(1.5);
    expect(rt.isChanged("kinetic.appearance.uiScale")).toBe(true);
  });

  it("routes a machine setting to settings.set('machine', …)", async () => {
    await rt.setValue("kinetic.editing.editorCommand", "kate {file}");
    expect(bridge.settings.set).toHaveBeenCalledWith(
      "machine",
      "kinetic.editing.editorCommand",
      "kate {file}",
    );
  });

  it("shows a new value at once, and the old one again when the write is refused", async () => {
    bridge.settings.set.mockImplementationOnce(async () => {
      throw new Error("disk full");
    });
    const write = rt.setValue("kinetic.output.reportIncludeSystem", false);
    expect(rt.getValue("kinetic.output.reportIncludeSystem")).toBe(false);
    await expect(write).rejects.toThrow("disk full");
    expect(rt.getValue("kinetic.output.reportIncludeSystem")).toBe(true);
  });

  it("resetValue calls settings.reset and the default applies", async () => {
    await start({ user: { "kinetic.output.runsKept": 5 } });
    expect(rt.getValue("kinetic.output.runsKept")).toBe(5);
    expect(rt.isChanged("kinetic.output.runsKept")).toBe(true);
    await rt.resetValue("kinetic.output.runsKept");
    expect(bridge.settings.reset).toHaveBeenCalledWith("user", "kinetic.output.runsKept");
    expect(rt.getValue("kinetic.output.runsKept")).toBe(10);
    expect(rt.isChanged("kinetic.output.runsKept")).toBe(false);
  });

  it("Code Editor tabs start on top, reject other edges and reset from left to top", async () => {
    const id = "kinetic.codeEditor.tabPosition";
    expect(rt.getValue(id)).toBe("top");
    await expect(rt.setValue(id, "bottom")).rejects.toThrow();
    expect(bridge.settings.set).not.toHaveBeenCalled();
    await rt.setValue(id, "left");
    expect(rt.getValue(id)).toBe("left");
    await rt.resetValue(id);
    expect(bridge.settings.reset).toHaveBeenCalledWith("user", id);
    expect(rt.getValue(id)).toBe("top");
  });

  it("the time format: a stored choice is used, and reset gives seconds back", async () => {
    await start({ user: { "kinetic.editing.timeFormat": "frames" } });
    expect(rt.getValue("kinetic.editing.timeFormat")).toBe("frames");
    await rt.resetValue("kinetic.editing.timeFormat");
    expect(bridge.settings.reset).toHaveBeenCalledWith("user", "kinetic.editing.timeFormat");
    expect(rt.getValue("kinetic.editing.timeFormat")).toBe("seconds");
  });

  it("Palette Rows: a stored count is used, and reset gives 8 back", async () => {
    await start({ user: { "kinetic.appearance.paletteRows": 12 } });
    expect(rt.getValue("kinetic.appearance.paletteRows")).toBe(12);
    await rt.resetValue("kinetic.appearance.paletteRows");
    expect(bridge.settings.reset).toHaveBeenCalledWith("user", "kinetic.appearance.paletteRows");
    expect(rt.getValue("kinetic.appearance.paletteRows")).toBe(8);
  });

  it("a stored bad value gives the default and isBad", async () => {
    await start({ user: { "kinetic.appearance.uiScale": "big" } });
    expect(rt.getValue("kinetic.appearance.uiScale")).toBe(1);
    expect(rt.isBad("kinetic.appearance.uiScale")).toBe(true);
    expect(rt.isChanged("kinetic.appearance.uiScale")).toBe(false);
    // not a change, but there is something to reset
    expect(rt.canReset("kinetic.appearance.uiScale")).toBe(true);
    await rt.resetValue("kinetic.appearance.uiScale");
    expect(rt.isBad("kinetic.appearance.uiScale")).toBe(false);
    expect(rt.canReset("kinetic.appearance.uiScale")).toBe(false);
  });

  it("an extension setting keeps its stored value across unregister and register", async () => {
    const off = rt.registerSetting(ACME);
    expect(rt.getValue("acme.a.b")).toBe(2);
    await rt.setValue("acme.a.b", 7);
    expect(bridge.settings.set).toHaveBeenCalledWith("user", "acme.a.b", 7);
    off();
    expect(rt.listSettings().some((d) => d.id === "acme.a.b")).toBe(false);
    expect(rt.getValue("acme.a.b")).toBeUndefined();
    expect(bridge.settings.reset).not.toHaveBeenCalled();
    expect(bridge.files.user["acme.a.b"]).toBe(7);
    rt.registerSetting(ACME);
    expect(rt.getValue("acme.a.b")).toBe(7);
  });

  it("a value stored before its extension registers is used once it does", async () => {
    await start({ user: { "acme.a.b": 4 } });
    rt.registerSetting(ACME);
    expect(rt.getValue("acme.a.b")).toBe(4);
  });

  it("registering a duplicate id or a bad declaration throws", () => {
    expect(() => rt.registerSetting(CORE_SETTINGS[0] as (typeof CORE_SETTINGS)[number])).toThrow();
    rt.registerSetting(ACME);
    expect(() => rt.registerSetting(ACME)).toThrow();
    expect(() => rt.registerSetting({ ...ACME, id: "nope" })).toThrow();
    expect(() => rt.registerSetting({ ...ACME, id: "acme.a.c", default: 99 })).toThrow();
  });

  it("an unregister function removes only its own registration", () => {
    const off = rt.registerSetting(ACME);
    off();
    rt.registerSetting(ACME);
    off();
    expect(rt.listSettings().some((d) => d.id === "acme.a.b")).toBe(true);
  });

  it("sections register, sort by order within a tab, and unregister", () => {
    const off = rt.registerSettingsSection({
      id: "acme",
      title: "acme.section",
      tab: "app",
      order: 15,
    });
    expect(rt.listSections("app").map((s) => s.id)).toEqual([
      "appearance",
      "startup",
      "acme",
      "editing",
      "codeEditor",
      "layout",
      "preview",
      "agents",
      "output",
      "updates",
    ]);
    expect(() =>
      rt.registerSettingsSection({ id: "acme", title: "acme.section", tab: "app", order: 1 }),
    ).toThrow();
    off();
    expect(rt.listSections("app").some((s) => s.id === "acme")).toBe(false);
  });

  it("a project setting rejects until a project is open, and reads its default", async () => {
    rt.registerSetting({ ...ACME, id: "acme.p.q", scope: "project" });
    expect(rt.getValue("acme.p.q")).toBe(2);
    await expect(rt.setValue("acme.p.q", 3)).rejects.toThrow("no project open");
    await expect(rt.resetValue("acme.p.q")).rejects.toThrow("no project open");
    expect(bridge.settings.set).not.toHaveBeenCalled();
  });

  it("a change made elsewhere (main, another caller) is read again and announced", async () => {
    const heard = vi.fn();
    const off = rt.subscribeSettings(heard);
    bridge.files.user["kinetic.output.runSizeMb"] = 5;
    bridge.emit("user", "kinetic.output.runSizeMb");
    await flush();
    expect(rt.getValue("kinetic.output.runSizeMb")).toBe(5);
    expect(heard).toHaveBeenCalled();
    off();
    heard.mockClear();
    await rt.setValue("kinetic.output.runSizeMb", 6);
    expect(heard).not.toHaveBeenCalled();
  });

  it("getValue gives the same object while nothing changed (useSyncExternalStore)", async () => {
    await start({ user: { "kinetic.layout.presets": [{ name: "a", layout: {} }] } });
    const a = rt.getValue("kinetic.layout.presets");
    expect(rt.getValue("kinetic.layout.presets")).toBe(a);
    await rt.setValue("kinetic.output.runsKept", 4);
    // main announces the change and the runtime reads every value again: an equal value keeps
    // its object (review M2)
    await flush();
    expect(bridge.settings.all).toHaveBeenCalledTimes(2);
    expect(rt.getValue("kinetic.layout.presets")).toBe(a);
    // a real change gives a new one
    await rt.setValue("kinetic.layout.presets", [{ name: "b", layout: {} }]);
    await flush();
    expect(rt.getValue("kinetic.layout.presets")).not.toBe(a);
  });

  it("refuses -0, as main does (JSON turns it into 0)", async () => {
    await expect(rt.setValue("kinetic.output.runsKept", -0)).rejects.toThrow("plain JSON");
    expect(bridge.settings.set).not.toHaveBeenCalled();
  });

  it("reads before loadSettings give defaults; a failed load leaves the defaults", async () => {
    bridge = fakeBridge({ user: { "kinetic.output.runsKept": 3 } });
    bridge.settings.all.mockRejectedValueOnce(new Error("no bridge"));
    vi.stubGlobal("window", { kinetic: { settings: bridge.settings } });
    vi.resetModules();
    rt = await import("../../src/ui/settings/registry.js");
    expect(rt.getValue("kinetic.output.runsKept")).toBe(10);
    await rt.loadSettings();
    expect(rt.getValue("kinetic.output.runsKept")).toBe(10);
  });

  describe("loadSettings never rejects, so the window always renders (review M4)", () => {
    /** A fresh runtime on `settings`, with diagnostics captured. */
    async function fresh(settings: Record<string, unknown>) {
      const send = vi.fn();
      vi.stubGlobal("window", { kinetic: { settings, diagnostics: { send } } });
      vi.resetModules();
      rt = await import("../../src/ui/settings/registry.js");
      const logged = () =>
        send.mock.calls.map(
          (c) => (c[0] as { type: string; payload: { msg: string } }).payload.msg,
        );
      return { send, logged };
    }

    it("a bridge whose onChanged throws: resolves with the stored values, and logs it", async () => {
      const b = fakeBridge({ user: { "kinetic.output.runsKept": 3 } });
      const { logged } = await fresh({
        ...b.settings,
        onChanged: () => {
          throw new Error("no preload");
        },
      });
      await expect(rt.loadSettings()).resolves.toBeUndefined();
      expect(rt.getValue("kinetic.output.runsKept")).toBe(3);
      expect(logged()).toHaveLength(1);
    });

    it("no bridge at all: resolves with the defaults, and logs each failure", async () => {
      const { logged } = await fresh(undefined as unknown as Record<string, unknown>);
      await expect(rt.loadSettings()).resolves.toBeUndefined();
      expect(rt.getValue("kinetic.output.runsKept")).toBe(10);
      // following changes, reading the values, reading the start values
      expect(logged()).toHaveLength(3);
    });

    it("all() that doesn't answer in time: resolves with the defaults, applies the answer later", async () => {
      const b = fakeBridge({ user: { "kinetic.output.runsKept": 3 } });
      let answer: (v: unknown) => void = () => {};
      const { logged } = await fresh({
        ...b.settings,
        all: () => new Promise((r) => (answer = r)),
      });
      await expect(rt.loadSettings(5)).resolves.toBeUndefined();
      expect(rt.getValue("kinetic.output.runsKept")).toBe(10);
      expect(logged()).toHaveLength(1);
      const heard = vi.fn();
      rt.subscribeSettings(heard);
      answer({ user: { "kinetic.output.runsKept": 3 }, machine: {} });
      await flush();
      expect(rt.getValue("kinetic.output.runsKept")).toBe(3);
      expect(heard).toHaveBeenCalled();
    });
  });
});

describe("the project scopes (plan Task 10)", () => {
  /** Adds a fake `window.kinetic.project` that answers like main: a refusal, or the inverse. */
  function stubProject(answer: (call: { type: string; payload: unknown }) => unknown) {
    const project = {
      // main's batch answer: the one call's undo, and the pref it touched
      applyBatch: vi.fn(async (calls: { type: string; payload: unknown }[]) => {
        const r = (await answer(calls[0] as { type: string; payload: unknown })) as {
          inverse?: unknown;
        } | null;
        return r && "inverse" in r
          ? { ...r, inverse: [r.inverse], touched: [{ path: ["prefs"] }] }
          : r;
      }),
      setLocalPref: vi.fn(async () => {}),
    };
    vi.stubGlobal("window", {
      kinetic: { settings: bridge.settings, project, output: { append: async () => {} } },
    });
    return project;
  }
  const FLAG = { ...ACME, id: "test.prefs.flag", scope: "project" as const };
  const LOCAL = { ...ACME, id: "test.view.zoom", scope: "project-local" as const };
  const word = defineSetting({
    id: "test.editing.word",
    section: "editing",
    scope: "user",
    kind: { type: "string", maxLength: 40 },
    default: "",
    title: "test.editing.word.title",
    since: "1.0.0",
  });

  function watchDrafts() {
    const retired: string[] = [];
    for (const scope of ["project", "project-local", "machine", "user"] as const) {
      const id = `test.draft.${scope}`;
      rt.registerSetting({ ...word, id, scope });
      rt.onSettingReplacement(id, () => (saved) => {
        if (saved) retired.push(id);
      });
    }
    return retired;
  }

  it("only a changed value from outside replaces a draft, in every scope", async () => {
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    const retired = watchDrafts();
    const id = "test.draft.machine";
    bridge.settings.set.mockRejectedValueOnce(new Error("disk"));
    await expect(inSettings(() => rt.setValue(id, "mine"))).rejects.toThrow("disk");
    await inSettings(() => rt.setValue(id, "mine"));
    await rt.settleSettings();
    rt.setLocalValues({ "test.draft.project-local": "" });
    rt.setProjectValues({ "test.draft.project": "" });
    expect(retired).toEqual([]);
    await bridge.settings.set("machine", id, "outside");
    await rt.settleSettings();
    expect(retired).toEqual([id]);
    await rt.setValue("test.draft.user", "other window");
    rt.setLocalValues({ "test.draft.project-local": "new" });
    rt.setProjectValues({ "test.draft.project": "new" });
    rt.setProjectValues({ "test.draft.project": "new" });
    expect(retired).toEqual([
      id,
      "test.draft.user",
      "test.draft.project-local",
      "test.draft.project",
    ]);
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])("overlapping writes preserve a newer draft (saved: %s, %s)", async (one, two) => {
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    const id = "test.draft.machine";
    const retired = watchDrafts();
    await inSettings(() => rt.setValue(id, "original"));
    await rt.settleSettings();
    const save = bridge.settings.set.getMockImplementation();
    bridge.settings.set.mockImplementation(async (scope, key, value) => {
      if (value === "one" ? !one : !two) throw new Error("disk");
      await save?.(scope, key, value);
    });
    const submit = (value: string) => inSettings(() => rt.setValue(id, value));
    const writes = [submit("one"), submit("two")];
    expect(rt.getValue(id)).toBe("two");
    const results = await Promise.allSettled(writes);
    expect(results.map((r) => r.status === "fulfilled")).toEqual([one, two]);
    await rt.settleSettings();
    expect(rt.getValue(id)).toBe(two ? "two" : one ? "one" : "original");
    expect(retired).toEqual([]);
    await save?.("machine", id, "outside");
    await rt.settleSettings();
    expect(retired).toEqual([id]);
  });

  it("a reset that fails before its predecessor restores the pending value until that fails", async () => {
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    const id = "test.draft.machine";
    const retired = watchDrafts();
    const earlier = Promise.withResolvers<void>();
    bridge.settings.set.mockReturnValueOnce(earlier.promise);
    bridge.settings.reset.mockRejectedValueOnce(new Error("reset"));
    const first = inSettings(() => rt.setValue(id, "first"));
    await expect(inSettings(() => rt.resetValue(id))).rejects.toThrow("reset");
    await rt.settleSettings();
    expect(rt.getValue(id)).toBe("first");
    earlier.reject(new Error("write"));
    await expect(first).rejects.toThrow("write");
    expect(rt.storedValue(id)).toBeUndefined();
    expect(retired).toEqual([]);
  });

  it.each(["project", "project-local"])(
    "two rejected %s writes restore the last saved value",
    async (scope) => {
      const { inSettings } = await import("../../src/ui/settings/window-key.js");
      const id = `test.draft.${scope}`;
      const project = stubProject(() => ({ problem: { key: "project.write.hasErrors" } }));
      project.setLocalPref.mockRejectedValue(new Error("disk"));
      rt.setLocalValues({ [id]: "original" });
      rt.setProjectValues({ [id]: "original" });
      const retired = watchDrafts();
      const edits = ["one", "two"].map((text) => inSettings(() => rt.setValue(id, text)));
      expect((await Promise.allSettled(edits)).map((r) => r.status)).toEqual([
        "rejected",
        "rejected",
      ]);
      expect(rt.getValue(id)).toBe("original");
      expect(retired).toEqual([]);
    },
  );

  it("project history replaces text unless it is acknowledging our own queued writes", async () => {
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    const { applyOp } = await import("../../src/ui/history.js");
    const retired = watchDrafts();
    const id = "test.draft.project";
    rt.setProjectValues({});
    let write = 0;
    stubProject(() => ({ inverse: { type: "setProjectPref", payload: { id } }, write: ++write }));
    const first = inSettings(() => rt.setValue(id, "first"));
    const second = inSettings(() => rt.setValue(id, "second"));
    await Promise.all([first, second]);
    expect(rt.getValue(id)).toBe("second");
    expect(retired).toEqual([]);
    await applyOp({ type: "setProjectPref", payload: { id, value: "main" } }, "you");
    expect(retired).toEqual([id]);
  });

  it("a project switch retires only the departing project's text drafts", () => {
    const retired = watchDrafts();
    rt.markProjectOpen();
    rt.setLocalValues({ "test.draft.project-local": "" });
    rt.setProjectValues({ "test.draft.project": "first" });
    expect(retired.splice(0)).toEqual(["test.draft.project"]);
    rt.clearProjectValues();
    rt.markProjectOpen();
    expect(retired.sort()).toEqual(["test.draft.project", "test.draft.project-local"]);
  });

  it("Reset Section leaves a more recent write out of both the reset and its Undo", async () => {
    const { resetSayLater } = await import("../../src/ui/settings/feedback.js");
    const { recorded, undoSetting, newestSettingEntry } = await import(
      "../../src/ui/settings/undo.js"
    );
    const editor = coreSetting("kinetic.editing.editorCommand", "string");
    rt.registerSetting(word);
    await rt.setValue(editor.id, "code {file}");
    await rt.setValue(word.id, "first");
    const { promise, resolve } = Promise.withResolvers<void>();
    const reset = bridge.settings.reset.getMockImplementation();
    bridge.settings.reset.mockImplementationOnce(async (scope, id) => {
      await promise;
      await reset?.(scope, id);
    });
    const action = resetSayLater([editor, word]);
    await recorded(word.id, () => rt.setValue(word.id, "second").then(() => true));
    resolve();
    expect((await action).count).toBe(1);
    expect(rt.getValue(word.id)).toBe("second");
    await undoSetting();
    expect(rt.getValue(word.id)).toBe("first");
    expect(newestSettingEntry()?.changes.map((c) => c.id)).toEqual([editor.id]);
    await undoSetting();
    expect(rt.getValue(editor.id)).toBe("code {file}");
  });

  it("reads project values from the payload's prefs, and defaults again once closed", () => {
    rt.registerSetting(FLAG);
    rt.setProjectValues({ "test.prefs.flag": 7 });
    expect(rt.getValue("test.prefs.flag")).toBe(7);
    expect(rt.storedValue("test.prefs.flag")).toBe(7);
    rt.setProjectValues({ "test.prefs.flag": "bad" });
    expect(rt.getValue("test.prefs.flag")).toBe(2);
    expect(rt.isBad("test.prefs.flag")).toBe(true);
    rt.clearProjectValues();
    expect(rt.getValue("test.prefs.flag")).toBe(2);
    expect(rt.isBad("test.prefs.flag")).toBe(false);
  });

  it("a project write is a setProjectPref operation, in use at once", async () => {
    rt.registerSetting(FLAG);
    rt.setProjectValues({});
    const project = stubProject(() => ({
      inverse: { type: "setProjectPref", payload: { id: "test.prefs.flag" } },
    }));
    const p = rt.setValue("test.prefs.flag", 5);
    expect(rt.getValue("test.prefs.flag")).toBe(5);
    await p;
    expect(project.applyBatch).toHaveBeenCalledWith(
      [
        {
          type: "setProjectPref",
          payload: { id: "test.prefs.flag", value: 5 },
        },
      ],
      expect.anything(),
    );
    await rt.resetValue("test.prefs.flag");
    expect(project.applyBatch).toHaveBeenLastCalledWith(
      [
        {
          type: "setProjectPref",
          payload: { id: "test.prefs.flag" },
        },
      ],
      expect.anything(),
    );
    expect(rt.getValue("test.prefs.flag")).toBe(2);
    expect(bridge.settings.set).not.toHaveBeenCalled();
  });

  it("a refused project write puts the old value back and rejects", async () => {
    rt.registerSetting(FLAG);
    rt.setProjectValues({ "test.prefs.flag": 3 });
    stubProject(() => ({ problem: { key: "project.write.hasErrors" } }));
    await expect(rt.setValue("test.prefs.flag", 5)).rejects.toThrow();
    expect(rt.getValue("test.prefs.flag")).toBe(3);
  });

  it("a reload that lands while a project write is in flight keeps the new value", async () => {
    rt.registerSetting(FLAG);
    rt.setProjectValues({ "test.prefs.flag": 3 });
    let answer: (v: unknown) => void = () => {};
    stubProject(() => new Promise((r) => (answer = r)));
    const p = rt.setValue("test.prefs.flag", 5);
    await flush();
    rt.setProjectValues({ "test.prefs.flag": 3 });
    expect(rt.getValue("test.prefs.flag")).toBe(5);
    answer({ inverse: { type: "setProjectPref", payload: { id: "test.prefs.flag", value: 3 } } });
    await p;
  });

  it("project-local values come from setLocalValues and write through setLocalPref", async () => {
    rt.registerSetting(LOCAL);
    const project = stubProject(() => null);
    await expect(rt.setValue("test.view.zoom", 4)).rejects.toThrow("no project open");
    rt.setProjectValues({});
    rt.setLocalValues({ "test.view.zoom": 3 });
    expect(rt.getValue("test.view.zoom")).toBe(3);
    await rt.setValue("test.view.zoom", 4);
    expect(project.setLocalPref).toHaveBeenCalledWith("test.view.zoom", 4);
    expect(rt.getValue("test.view.zoom")).toBe(4);
    await rt.resetValue("test.view.zoom");
    expect(project.setLocalPref).toHaveBeenLastCalledWith("test.view.zoom", undefined);
    expect(project.applyBatch).not.toHaveBeenCalled();
  });

  it("an open project without prefs in its payload is still open: writes reach main", async () => {
    rt.registerSetting(FLAG);
    rt.registerSetting(LOCAL);
    const project = stubProject(() => ({ problem: { key: "project.write.hasErrors" } }));
    rt.markProjectOpen();
    await rt.setValue("test.view.zoom", 4);
    expect(project.setLocalPref).toHaveBeenCalledWith("test.view.zoom", 4);
    // main's own refusal (has errors), not "no project open"
    await expect(rt.setValue("test.prefs.flag", 5)).rejects.toThrow("wasn't saved");
    expect(project.applyBatch).toHaveBeenCalled();
  });

  it("a project-local write main refuses rejects with the bare strings key", async () => {
    rt.registerSetting(LOCAL);
    const project = stubProject(() => null);
    project.setLocalPref.mockRejectedValueOnce(
      acrossIpc(new Error("project.local.failed"), "project:setLocalPref"),
    );
    rt.markProjectOpen();
    await expect(rt.setValue("test.view.zoom", 4)).rejects.toThrow(/^project\.local\.failed$/);
    expect(rt.getValue("test.view.zoom")).toBe(2);
  });

  it("a project-local write takes the values main saved (a fixed file read again)", async () => {
    rt.registerSetting(LOCAL);
    rt.registerSetting({ ...LOCAL, id: "test.view.other" });
    const project = stubProject(() => null);
    project.setLocalPref.mockResolvedValueOnce({
      "test.view.zoom": 4,
      "test.view.other": 7,
    } as never);
    rt.markProjectOpen();
    await rt.setValue("test.view.zoom", 4);
    expect(rt.getValue("test.view.other")).toBe(7);
  });

  it("a project-local write still in flight when project B opens never shows A's values in B", async () => {
    rt.registerSetting(LOCAL);
    rt.registerSetting({ ...LOCAL, id: "test.view.secret" });
    const project = stubProject(() => null);
    let answer: (v: unknown) => void = () => {};
    project.setLocalPref.mockImplementationOnce(() => new Promise((r) => (answer = r)) as never);
    rt.markProjectOpen(); // project A
    const p = rt.setValue("test.view.zoom", 5);
    await flush();
    // project B opens with its own (empty) local prefs
    rt.clearProjectValues();
    rt.markProjectOpen();
    rt.setLocalValues({});
    answer({ "test.view.zoom": 5, "test.view.secret": 9 });
    await p;
    expect(rt.getValue("test.view.zoom")).toBe(2);
    expect(rt.getValue("test.view.secret")).toBe(2);
  });
});

describe("re-reads after main's changes (Task 11 review I1)", () => {
  it("a burst of change events gives at most one read in flight and one more after it", async () => {
    bridge.settings.all.mockClear();
    bridge.files.user["kinetic.output.runsKept"] = 20;
    for (let i = 0; i < 500; i++) bridge.emit("user", `acme.a.n${i}`);
    for (let i = 0; i < 5; i++) await flush();
    expect(bridge.settings.all.mock.calls.length).toBeLessThanOrEqual(2);
    expect(rt.getValue("kinetic.output.runsKept")).toBe(20);
  });

  it("a change that lands while a read is in flight is read once more", async () => {
    let release: (() => void) | undefined;
    const real = bridge.settings.all.getMockImplementation();
    bridge.settings.all.mockClear();
    bridge.settings.all.mockImplementationOnce(async () => {
      const snapshot = structuredClone(bridge.files);
      await new Promise<void>((r) => {
        release = r;
      });
      return snapshot;
    });
    bridge.emit("user", "x.y.z"); // first read starts, sees the old files
    await flush();
    bridge.files.user["kinetic.output.runsKept"] = 30;
    bridge.emit("user", "kinetic.output.runsKept");
    bridge.emit("user", "kinetic.output.runsKept");
    release?.();
    for (let i = 0; i < 5; i++) await flush();
    expect(bridge.settings.all.mock.calls.length).toBe(2);
    expect(rt.getValue("kinetic.output.runsKept")).toBe(30);
    if (real) bridge.settings.all.mockImplementation(real);
  });

  it("a change with no id (an import, its undo) reads everything once", async () => {
    bridge.settings.all.mockClear();
    bridge.files.user["kinetic.output.runsKept"] = 40;
    (bridge.emit as (scope: Scope, id?: string) => void)("user");
    for (let i = 0; i < 3; i++) await flush();
    expect(bridge.settings.all).toHaveBeenCalledTimes(1);
    expect(rt.getValue("kinetic.output.runsKept")).toBe(40);
  });
});

describe("a failed re-read (Task 11 re-review nit)", () => {
  it("doesn't drop the read a later change asked for", async () => {
    let fail: (() => void) | undefined;
    bridge.settings.all.mockClear();
    bridge.settings.all.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error("main busy"));
        }),
    );
    bridge.emit("user", "x.y.z"); // this read will fail
    await flush();
    bridge.files.user["kinetic.output.runsKept"] = 50;
    bridge.emit("user", "kinetic.output.runsKept"); // asks for one more read meanwhile
    fail?.();
    for (let i = 0; i < 5; i++) await flush();
    expect(bridge.settings.all).toHaveBeenCalledTimes(2);
    expect(rt.getValue("kinetic.output.runsKept")).toBe(50);
  });
});
