/**
 * Contract: the extension API as a boundary (Task 14 security review). A throwing callback never
 * breaks Kinetic; an extension can't take a core namespace, a core shortcut or the Edit menu; a
 * failed start never stops the window; text, reads and sizes are checked at run time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listChecks, registerCheckSource, subscribeChecks } from "../../src/ui/checks/registry.js";
import {
  availableCommands,
  getCommands,
  isAvailable,
  matchShortcut,
  menuCommands,
  registerCommand,
  runCommand,
} from "../../src/ui/commands/registry.js";
import {
  activateExtensions,
  createKineticApi,
  EXTENSION_LIMITS,
  extensionText,
  reservedOwners,
  settingHasText,
} from "../../src/ui/extension-api/host.js";
import type {
  ApiSetting,
  ApiText,
  ExtensionModule,
  KineticApi,
} from "../../src/ui/extension-api/index.js";
import { BUILT_IN_EXTENSIONS } from "../../src/ui/extensions/index.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { getPanel } from "../../src/ui/panels/registry.js";
import {
  getValue,
  listSettings,
  setValue,
  subscribeSettings,
} from "../../src/ui/settings/registry.js";
import { useStore } from "../../src/ui/store.js";

type FileScope = "user" | "machine";
const deps = { copyText: async () => {} };
const initial = useStore.getState();

function fakeBridge() {
  const files: Record<FileScope, Record<string, unknown>> = { user: {}, machine: {} };
  return {
    files,
    settings: {
      all: vi.fn(async () => structuredClone(files)),
      set: vi.fn(async (scope: FileScope, id: string, value: unknown) => {
        files[scope][id] = structuredClone(value);
      }),
      reset: vi.fn(async (scope: FileScope, id: string) => {
        delete files[scope][id];
      }),
      onChanged: vi.fn(() => () => {}),
    },
  };
}

let bridge: ReturnType<typeof fakeBridge>;
beforeEach(() => {
  bridge = fakeBridge();
  vi.stubGlobal("window", { kinetic: { settings: bridge.settings } });
  useStore.setState(initial, true);
  clearOutput();
});
afterEach(async () => {
  await setValue("kinetic.appearance.uiScale", 1).catch(() => {});
  vi.unstubAllGlobals();
});

/** Registers `words` as one of the owner's own strings and returns its text from `api.t`. */
let n = 0;
function say(api: KineticApi, words: string, slot = "console"): ApiText {
  const key = `${api.owner}.words.w${n++}`;
  api.registerStrings("en", {
    [key]: { text: words, slot: slot as "console", note: "Test words." },
  });
  return api.t(key);
}

const boom = () => {
  throw new Error("listener boom");
};

describe("a throwing callback never breaks Kinetic (C1)", () => {
  it("settings.subscribe: core writes still reach main, later listeners still run", async () => {
    const api = createKineticApi("ext", deps);
    const stop = api.settings.subscribe("kinetic.appearance.uiScale", boom);
    const stopRaw = subscribeSettings(boom);
    const later = vi.fn();
    const stopLater = subscribeSettings(later);
    await setValue("kinetic.appearance.uiScale", 1.5);
    expect(bridge.settings.set).toHaveBeenCalledWith("user", "kinetic.appearance.uiScale", 1.5);
    expect(later).toHaveBeenCalled();
    await setValue("kinetic.appearance.uiScale", 1.25);
    expect(getValue("kinetic.appearance.uiScale")).toBe(1.25);
    expect(bridge.files.user["kinetic.appearance.uiScale"]).toBe(1.25);
    stop();
    stopRaw();
    stopLater();
  });

  it("project.subscribe: the store's update still lands and later listeners run", () => {
    const api = createKineticApi("ext", deps);
    const stop = api.project.subscribe(boom);
    const later = vi.fn();
    const stopLater = useStore.subscribe(later);
    const project = {
      name: "Intro",
      fps: 24,
      durationFrames: 48,
      load: { project: {} },
    } as unknown as NonNullable<ReturnType<typeof useStore.getState>["project"]>;
    expect(() => useStore.setState({ project })).not.toThrow();
    expect(later).toHaveBeenCalled();
    expect(api.project.get()?.name).toBe("Intro");
    stop();
    stopLater();
  });

  it("checks.subscribe: a source's change still reaches later listeners", () => {
    const api = createKineticApi("ext", deps);
    const stop = api.checks.subscribe(boom);
    const later = vi.fn();
    const stopLater = subscribeChecks(later);
    let fire = () => {};
    const off = registerCheckSource({
      id: "test.src",
      get: () => [],
      subscribe: (f) => {
        fire = f;
        return () => {};
      },
    });
    expect(() => fire()).not.toThrow();
    expect(later).toHaveBeenCalled();
    off();
    stop();
    stopLater();
  });
});

describe("owner ids can't take a core namespace (I1)", () => {
  const mod = (id: string): ExtensionModule => ({ id, title: "Ext", activate() {} });

  it("refuses every core prefix, derived from core and the fixed list", () => {
    const reserved = reservedOwners();
    for (const id of [
      "kinetic",
      "app",
      "file",
      "edit",
      "view",
      "window",
      "layout",
      "help",
      "playback",
      "output",
      "checks",
      "settings",
      "test",
      "appearance",
      "video",
      "command",
      "project",
      "preview",
    ])
      expect(reserved.has(id), id).toBe(true);
    for (const ext of BUILT_IN_EXTENSIONS) expect(reserved.has(ext.id), ext.id).toBe(false);
    const r = activateExtensions(["checks", "settings", "window", "video"].map(mod), deps);
    expect(r.active).toEqual([]);
    expect(r.failed.map((f) => f.id)).toEqual(["checks", "settings", "window", "video"]);
  });

  it("refuses a module id twice, in one list or while it is already active", () => {
    const first = activateExtensions([mod("acme"), mod("acme")], deps);
    expect(first.active).toEqual(["acme"]);
    expect(first.failed.map((f) => f.id)).toEqual(["acme"]);
    const again = activateExtensions([mod("acme")], deps);
    expect(again.active).toEqual([]);
    first.deactivate();
    const later = activateExtensions([mod("acme")], deps);
    expect(later.active).toEqual(["acme"]);
    later.deactivate();
  });
});

describe("commands from an extension (I2)", () => {
  it("copies only the fields the API names", () => {
    const api = createKineticApi("ext", deps);
    const off = api.registerCommand({
      id: "ext.go",
      title: say(api, "Go"),
      category: "View",
      run: () => {},
      // not in the API: an extension can't add hidden keys or leave the menus
      altShortcuts: ["Ctrl+Alt+Q"],
      menu: false,
    } as Parameters<KineticApi["registerCommand"]>[0]);
    const c = getCommands().find((x) => x.id === "ext.go");
    expect(c && "altShortcuts" in c).toBe(false);
    expect(c && "menu" in c).toBe(false);
    off();
  });

  it("refuses the Edit category (Undo and Redo of the user's work) and unknown ones", () => {
    const api = createKineticApi("ext", deps);
    const go = (category: string) => () =>
      api.registerCommand({
        id: "ext.go",
        title: say(api, "Go"),
        category: category as "View",
        run: () => {},
      });
    expect(go("Edit")).toThrow("Edit");
    expect(go("Bogus")).toThrow();
    expect(getCommands().map((c) => c.id)).not.toContain("ext.go");
  });

  it("a key Kinetic holds fails for the extension; a key Kinetic binds later is Kinetic's", () => {
    const offCore = registerCommand({
      id: "file.open-test",
      title: "Open",
      category: "File",
      shortcut: "Ctrl+Alt+O",
      run: () => {},
    });
    const r = activateExtensions(
      [
        {
          id: "acme",
          title: "Acme",
          activate(api) {
            api.registerCommand({
              id: "acme.open",
              title: say(api, "Open"),
              category: "View",
              shortcut: "Ctrl+Alt+O",
              run: () => {},
            });
          },
        },
      ],
      deps,
    );
    expect(r.failed.map((f) => f.id)).toEqual(["acme"]);
    const api = createKineticApi("ext", deps);
    const offExt = api.registerCommand({
      id: "ext.dock",
      title: say(api, "Dock"),
      category: "View",
      shortcut: "Ctrl+Alt+B",
      run: () => {},
    });
    // the Dock registers its commands when it mounts, after every extension started
    const offLate = registerCommand({
      id: "layout.dock-test",
      title: "Dock",
      category: "Layout",
      shortcut: "Ctrl+Alt+B",
      run: () => {},
    });
    const ev = { key: "b", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };
    expect(matchShortcut(ev as KeyboardEvent)?.id).toBe("layout.dock-test");
    expect(getCommands().find((c) => c.id === "ext.dock")?.shortcut).toBeUndefined();
    offLate();
    offExt();
    expect(getCommands().map((c) => c.id)).not.toContain("ext.dock");
    offCore();
  });
});

describe("a failed start never breaks the window (I3)", () => {
  it("survives a hostile error and title; the toast is fixed words, the reason goes to Output", () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error("no");
        },
        getPrototypeOf() {
          throw new Error("no");
        },
      },
    );
    const mods: ExtensionModule[] = [
      {
        id: "acme",
        get title(): string {
          throw new Error("no title");
        },
        activate() {
          throw hostile;
        },
      },
      {
        id: "beta",
        title: "Beta",
        activate() {
          throw new Error("secret detail {x} <b>");
        },
      },
    ];
    let r: ReturnType<typeof activateExtensions> | undefined;
    expect(() => {
      r = activateExtensions(mods, deps);
    }).not.toThrow();
    expect(r?.failed.map((f) => f.id)).toEqual(["acme", "beta"]);
    const toasts = useStore.getState().toasts.map((t) => t.text);
    expect(toasts).toHaveLength(2);
    for (const t of toasts) expect(t).not.toContain("secret detail");
    expect(listOutput().some((e) => e.text.includes("secret detail"))).toBe(true);
  });
});

describe("read once (minor 1)", () => {
  /** An object whose `field` reads `first` once and `then` after that. */
  function shifting<T extends object>(base: T, field: string, first: unknown, then: unknown): T {
    let reads = 0;
    return Object.defineProperty({ ...base }, field, {
      enumerable: true,
      get: () => (reads++ === 0 ? first : then),
    });
  }

  it("registerPanel and registerCheckSource keep the id they checked", () => {
    const api = createKineticApi("ext", deps);
    const offPanel = api.registerPanel(
      shifting(
        {
          id: "",
          title: say(api, "Ext"),
          component: () => null,
          defaultPlacement: "left" as const,
        },
        "id",
        "ext.panel",
        "other.panel",
      ),
    );
    expect(getPanel("ext.panel")).toBeDefined();
    expect(getPanel("other.panel")).toBeUndefined();
    const offSource = api.registerCheckSource(
      shifting(
        {
          id: "",
          get: () => [{ severity: "error" as const, message: "x" }],
          subscribe: () => () => {},
        },
        "id",
        "ext.src",
        "other.src",
      ),
    );
    expect(listChecks().map((c) => c.sourceId)).toContain("ext.src");
    expect(listChecks().map((c) => c.sourceId)).not.toContain("other.src");
    offSource();
    offPanel();
  });

  it("registerStrings keeps the text it linted", () => {
    const api = createKineticApi("ext", deps);
    const entry = shifting({ text: "", slot: "toast" as const, note: "x" }, "text", "Hi", "Hi!");
    const off = api.registerStrings("en", { "ext.hi": entry });
    expect(api.t("ext.hi")).toBe("Hi");
    off();
  });

  it("a setting keeps the title and option title it checked", () => {
    const api = createKineticApi("ext", deps);
    const offS = api.registerStrings("en", {
      "ext.a.title": { text: "Mode", slot: "label", note: "Test label." },
      "ext.a.one": { text: "One", slot: "label", note: "Test option." },
    });
    const option = shifting({ value: "one", title: "" }, "title", "ext.a.one", "other.a.one");
    const setting = shifting(
      {
        id: "ext.a.mode",
        section: "appearance",
        scope: "user" as const,
        kind: { type: "enum" as const, options: [option] },
        default: "one",
        title: "",
      },
      "title",
      "ext.a.title",
      "other.a.title",
    );
    const off = api.registerSetting(setting as ApiSetting);
    const def = listSettings().find((d) => d.id === "ext.a.mode");
    expect(def?.title).toBe("ext.a.title");
    expect(def?.kind).toEqual({ type: "enum", options: [{ value: "one", title: "ext.a.one" }] });
    off();
    offS();
  });
});

describe("values handed out are frozen all the way down (minor 2)", () => {
  it("a nested object can't be changed", async () => {
    await setValue("kinetic.layout.presets", [{ name: "A", layout: { deep: { x: 1 } } }]);
    const got = createKineticApi("ext", deps).settings.get("kinetic.layout.presets") as {
      layout: { deep: { x: number } };
    }[];
    expect(Object.isFrozen(got[0]?.layout.deep)).toBe(true);
    expect(() => {
      (got[0] as { layout: { deep: { x: number } } }).layout.deep.x = 2;
    }).toThrow();
    expect(getValue("kinetic.layout.presets")).toEqual([{ name: "A", layout: { deep: { x: 1 } } }]);
    await setValue("kinetic.layout.presets", []);
  });
});

describe("text is checked at run time (minor 3)", () => {
  it("toast, panel and command titles take only text the owner's api.t returned", () => {
    const api = createKineticApi("ext", deps);
    const other = createKineticApi("other", deps);
    const mine = say(api, "Saved the thing", "toast");
    expect(() => api.toast("Plain words" as ApiText)).toThrow();
    expect(() => api.toast(say(other, "Theirs", "toast"))).toThrow();
    api.toast(mine);
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual(["Saved the thing"]);
    expect(() =>
      api.registerPanel({
        id: "ext.p",
        title: "Raw" as ApiText,
        component: () => null,
        defaultPlacement: "left",
      }),
    ).toThrow();
    expect(() =>
      api.registerCommand({
        id: "ext.c",
        title: "Raw" as ApiText,
        category: "View",
        run: () => {},
      }),
    ).toThrow();
  });
});

describe("Kinetic's blocked settings are not readable (minor 4)", () => {
  it("the editor command (agent blocked) can't be read or followed", () => {
    const api = createKineticApi("ext", deps);
    expect(() => api.settings.get("kinetic.editing.editorCommand")).toThrow();
    expect(() => api.settings.subscribe("kinetic.editing.editorCommand", () => {})).toThrow();
    expect(api.settings.get("kinetic.appearance.uiScale")).toBe(1);
  });
});

describe("per-owner limits (minor 5)", () => {
  it("refuses too much text before linting it, and too long an enum value", () => {
    const api = createKineticApi("ext", deps);
    const long = "a".repeat(EXTENSION_LIMITS.textLength + 1);
    expect(() =>
      api.registerStrings("en", { "ext.long": { text: long, slot: "console", note: "x" } }),
    ).toThrow("long");
    const many = Object.fromEntries(
      Array.from({ length: EXTENSION_LIMITS.strings + 1 }, (_, i) => [
        `ext.many.k${i}`,
        { text: "Word", slot: "console" as const, note: "x" },
      ]),
    );
    expect(() => api.registerStrings("en", many)).toThrow("strings");
    const offS = api.registerStrings("en", {
      "ext.e.title": { text: "Mode", slot: "label", note: "Test label." },
    });
    const value = "v".repeat(EXTENSION_LIMITS.enumValueLength + 1);
    expect(() =>
      api.registerSetting({
        id: "ext.e.mode",
        section: "appearance",
        scope: "user",
        kind: { type: "enum", options: [{ value, title: "ext.e.title" }] },
        default: value,
        title: "ext.e.title",
      }),
    ).toThrow();
    offS();
  });

  it("refuses more settings than an owner may have", () => {
    const api = createKineticApi("ext", deps);
    const offS = api.registerStrings("en", {
      "ext.n.title": { text: "Count", slot: "label", note: "Test label." },
    });
    const offs: (() => void)[] = [];
    const add = (i: number) =>
      api.registerSetting({
        id: `ext.n.s${i}`,
        section: "appearance",
        scope: "user",
        kind: { type: "boolean" },
        default: false,
        title: "ext.n.title",
      });
    for (let i = 0; i < EXTENSION_LIMITS.settings; i++) offs.push(add(i));
    expect(() => add(EXTENSION_LIMITS.settings)).toThrow("settings");
    for (const o of offs) o();
    offS();
  });
});

describe("extension titles for the Settings dialog (minor 6)", () => {
  it("resolves an extension's key, and says when a setting's strings are gone", () => {
    const api = createKineticApi("ext", deps);
    const offS = api.registerStrings("en", {
      "ext.r.title": { text: "Ruler", slot: "label", note: "Test label." },
    });
    const off = api.registerSetting({
      id: "ext.r.on",
      section: "appearance",
      scope: "user",
      kind: { type: "boolean" },
      default: false,
      title: "ext.r.title",
    });
    const def = listSettings().find((d) => d.id === "ext.r.on");
    if (!def) throw new Error("not registered");
    expect(extensionText("ext.r.title")).toBe("Ruler");
    expect(extensionText("settings.section.video")).toBe("Video");
    expect(settingHasText(def)).toBe(true);
    offS();
    expect(extensionText("ext.r.title")).toBeUndefined();
    expect(settingHasText(def)).toBe(false);
    off();
  });
});

describe("a command's when that throws (N1)", () => {
  const ev = { key: "F7", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };

  it("counts as unavailable: the menus, the palette, the keys and runCommand keep working", async () => {
    const ran = vi.fn();
    const offs = [
      registerCommand({
        id: "zz.bad",
        title: "Bad",
        category: "View",
        shortcut: "Ctrl+Alt+F7",
        when: () => {
          throw new Error("when boom");
        },
        run: ran,
      }),
      registerCommand({
        id: "zz.odd",
        title: "Odd",
        category: "View",
        when: (() => "yes") as unknown as () => boolean,
        run: ran,
      }),
      registerCommand({ id: "zz.ok", title: "Ok", category: "View", run: ran }),
    ];
    expect(() => availableCommands()).not.toThrow();
    const available = availableCommands().map((c) => c.id);
    expect(available).toContain("zz.ok");
    expect(available).not.toContain("zz.bad");
    expect(available).not.toContain("zz.odd");
    expect(menuCommands("View").map((c) => c.id)).toEqual(
      expect.arrayContaining(["zz.bad", "zz.ok"]),
    );
    const bad = getCommands().find((c) => c.id === "zz.bad");
    if (!bad) throw new Error("not registered");
    expect(isAvailable(bad)).toBe(false);
    expect(() => matchShortcut(ev as KeyboardEvent)).not.toThrow();
    expect(matchShortcut(ev as KeyboardEvent)).toBeUndefined();
    await expect(runCommand("zz.bad")).resolves.toBeUndefined();
    expect(ran).not.toHaveBeenCalled();
    await runCommand("zz.ok");
    expect(ran).toHaveBeenCalledOnce();
    for (const off of offs) off();
  });

  it("an extension's when is wrapped by the host: it gives false, never a throw", () => {
    const api = createKineticApi("ext", deps);
    const off = api.registerCommand({
      id: "ext.w",
      title: say(api, "Wobbly"),
      category: "View",
      when: () => {
        throw new Error("when boom");
      },
      run: () => {},
    });
    const c = getCommands().find((x) => x.id === "ext.w");
    expect(c?.when?.()).toBe(false);
    off();
  });
});

describe("text that is only placeholders (M-a)", () => {
  it("is refused by the copy lint: an entry must hold words of its own", () => {
    const api = createKineticApi("ext", deps);
    for (const text of ["{msg}", "{a}: {b}", "  {msg} ", "{n, number}"])
      expect(() =>
        api.registerStrings("en", { "ext.msg": { text, slot: "toast", note: "x" } }),
      ).toThrow("no-words");
    const off = api.registerStrings("en", {
      "ext.msg": { text: "Saved {name}", slot: "toast", note: "{name} is a file name." },
    });
    // nor through a translation of an entry that has words
    expect(() =>
      api.registerStrings("de", {
        "ext.msg": { text: "{name}", slot: "toast", note: "x" },
      }),
    ).toThrow("no-words");
    expect(() =>
      api.registerStrings("de", {
        "ext.msg": { text: "{name} gespeichert", slot: "toast", note: "x" },
      }),
    ).not.toThrow();
    off();
  });
});

describe("the host's own guards (M-b, M-c)", () => {
  it("reports a throwing settings.subscribe callback under its owner", async () => {
    const send = vi.fn();
    vi.stubGlobal("window", { kinetic: { settings: bridge.settings, diagnostics: { send } } });
    const api = createKineticApi("ext", deps);
    // a fresh function: each listener is reported once
    const stop = api.settings.subscribe("kinetic.appearance.uiScale", () => {
      throw new Error("fresh boom");
    });
    await setValue("kinetic.appearance.uiScale", 1.5);
    const msgs = send.mock.calls.map((c) =>
      String((c[0] as { payload: { msg: string } }).payload.msg),
    );
    expect(msgs.some((m) => m.includes('settings.subscribe of "ext"'))).toBe(true);
    stop();
  });

  it("reserves a prefix Kinetic starts using, not only the fixed list", () => {
    expect(reservedOwners().has("zeta")).toBe(false);
    const off = registerCommand({
      id: "zeta.thing",
      title: "Zeta",
      category: "View",
      run: () => {},
    });
    expect(reservedOwners().has("zeta")).toBe(true);
    const r = activateExtensions([{ id: "zeta", title: "Zeta", activate() {} }], deps);
    expect(r.failed.map((f) => f.id)).toEqual(["zeta"]);
    off();
  });

  it("shows a failing extension's name without control or format characters", () => {
    const title = "Bad\u202Ename\u2066x\u200B\nend\u0007";
    activateExtensions(
      [
        {
          id: "acme",
          title,
          activate() {
            throw new Error("no");
          },
        },
      ],
      deps,
    );
    const [toast] = useStore.getState().toasts.map((t) => t.text);
    expect(toast).toBeDefined();
    expect(toast).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(toast).toContain("Bad");
    expect(toast).toContain("end");
  });
});

describe("a check source's checks are read once and typed (M-d)", () => {
  it("drops a list with a badly typed field, and keeps the values it checked", () => {
    const bad = registerCheckSource({
      id: "test.typed",
      get: () =>
        [{ severity: "error", message: "x", where: 5 }] as unknown as ReturnType<
          Parameters<typeof registerCheckSource>[0]["get"]
        >,
      subscribe: () => () => {},
    });
    expect(listChecks().filter((c) => c.sourceId === "test.typed")).toEqual([]);
    bad();
    let reads = 0;
    const check = Object.defineProperty({ severity: "error" }, "message", {
      enumerable: true,
      get: () => (reads++ === 0 ? "first" : 5),
    });
    const off = registerCheckSource({
      id: "test.once",
      get: () => [check] as unknown as ReturnType<Parameters<typeof registerCheckSource>[0]["get"]>,
      subscribe: () => () => {},
    });
    const [got] = listChecks().filter((c) => c.sourceId === "test.once");
    expect(got?.message).toBe("first");
    expect(got?.message).toBe("first");
    off();
  });
});
