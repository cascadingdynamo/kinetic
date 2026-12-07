/**
 * The palette's entries (ui/palette/entries.ts): providers registered like the other registries,
 * the commands provider (ui/palette/commands-provider.ts), and the search the palette draws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES } from "../../src/shared/machine-facts.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { registerOverlay } from "../../src/ui/commands/overlay-registry.js";
import {
  getOverlay,
  getSettingsTarget,
  setOverlay,
  setSettingsOpener,
} from "../../src/ui/commands/overlays.js";
import { registerProjectCommands } from "../../src/ui/commands/project.js";
import {
  type Command,
  registerCommand,
  registerExtensionCommand,
  runCommand,
} from "../../src/ui/commands/registry.js";
import { layout } from "../../src/ui/layout/api.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import {
  paletteProjectRows,
  registerCommandEntries,
  registerCommandFamily,
} from "../../src/ui/palette/commands-provider.js";
import {
  getEntriesVersion,
  type ListedEntry,
  listEntries,
  type PaletteEntry,
  type PaletteProvider,
  registerPaletteProvider,
  searchEntries,
} from "../../src/ui/palette/entries.js";
import { subscribeLiveEntries } from "../../src/ui/palette/live.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerSafeZoneCommands } from "../../src/ui/panels/preview/safe-zones.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import { refreshRecent } from "../../src/ui/project.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { loadSettings, setValue } from "../../src/ui/settings/registry.js";
import { useStore } from "../../src/ui/store.js";

const undo: (() => void)[] = [];
const keep = (off: () => void) => {
  undo.push(off);
  return off;
};
let offCommandEntries: () => void = () => {};
beforeEach(() => {
  offCommandEntries = keep(registerCommandEntries());
});
afterEach(() => {
  for (const off of undo.splice(0).reverse()) off();
});

const cmd = (id: string, title: string, extra: Partial<Command> = {}): Command => ({
  id,
  title,
  category: "Playback",
  run: () => {},
  ...extra,
});

const ids = (list: readonly PaletteEntry[]) => list.map((e) => e.commandId ?? e.id);

function provider(id: string, entries: PaletteEntry[], claims?: (c: string) => boolean) {
  const listeners = new Set<() => void>();
  const p: PaletteProvider = {
    id,
    entries: () => entries,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    ...(claims ? { claims } : {}),
  };
  return {
    p,
    notify: () => {
      for (const l of listeners) l();
    },
  };
}

const entry = (id: string, title: string): PaletteEntry => ({
  id,
  kind: "panel",
  title: title as PaletteEntry["title"],
  section: "Window" as PaletteEntry["section"],
  sectionOrder: 5,
  gutter: { icon: "panel" },
  opens: true,
  asks: false,
  does: () => "Shows it" as ReturnType<PaletteEntry["does"]>,
  run: () => {},
});

/** The diagnostics the code under test sends, through a stand-in bridge. */
function diags() {
  const sent: { payload: { msg: string; data?: unknown } }[] = [];
  (globalThis as { window?: unknown }).window = {
    kinetic: { diagnostics: { send: (m: (typeof sent)[number]) => sent.push(m) } },
  };
  undo.push(() => {
    delete (globalThis as { window?: unknown }).window;
  });
  return sent;
}

describe("palette providers", () => {
  it("each listed entry carries its provider's id", () => {
    keep(registerPaletteProvider(provider("test.stamp", [entry("panel:test.s", "Show S")]).p));
    keep(registerCommand(cmd("test.stamped", "Stamped")));
    const by = (id: string) => listEntries().find((e) => (e.commandId ?? e.id) === id);
    expect(by("panel:test.s")?.provider).toBe("test.stamp");
    expect(by("test.stamped")?.provider).toBe("commands");
    expect(searchEntries("stamped")[0]?.provider).toBe("commands");
  });

  it("a provider whose subscribe throws is not registered", () => {
    const bad: PaletteProvider = {
      id: "test.badsub",
      entries: () => [entry("panel:test.bad", "Show Bad")],
      subscribe: () => {
        throw new Error("no");
      },
    };
    expect(() => registerPaletteProvider(bad)).toThrow("no");
    expect(ids(listEntries())).not.toContain("panel:test.bad");
    // the id is free again
    keep(registerPaletteProvider(provider("test.badsub", []).p));
  });

  it("a throwing provider lists nothing, the others still list", () => {
    const sent = diags();
    keep(
      registerPaletteProvider({
        id: "test.throws",
        entries: () => {
          throw new Error("boom");
        },
        subscribe: () => () => {},
      }),
    );
    keep(registerPaletteProvider(provider("test.fine", [entry("panel:test.f", "Show F")]).p));
    expect(ids(listEntries())).toContain("panel:test.f");
    searchEntries("show");
    // once per change, not once per read (the palette reads on every keystroke)
    expect(sent.filter((m) => JSON.stringify(m.payload.data).includes("test.throws"))).toHaveLength(
      1,
    );
  });

  it("a throwing claims counts as no claim, and is reported", () => {
    const sent = diags();
    keep(registerCommand(cmd("test.claimed", "Claimed Maybe")));
    keep(
      registerPaletteProvider(
        provider("test.badclaims", [], () => {
          throw new Error("boom");
        }).p,
      ),
    );
    expect(ids(listEntries())).toContain("test.claimed");
    expect(sent.some((m) => JSON.stringify(m.payload.data).includes("test.badclaims"))).toBe(true);
  });

  it("a duplicate entry id: the first provider's stays, the second is reported", () => {
    const sent = diags();
    keep(registerPaletteProvider(provider("test.first", [entry("panel:test.dup", "First")]).p));
    keep(registerPaletteProvider(provider("test.second", [entry("panel:test.dup", "Second")]).p));
    const dups = listEntries().filter((e) => e.id === "panel:test.dup");
    expect(dups.map((e) => e.title)).toEqual(["First"]);
    expect(sent.some((m) => JSON.stringify(m.payload.data).includes("test.second"))).toBe(true);
  });

  it("unregister calls the provider's unsubscribe; its later callbacks change nothing", () => {
    const stop = vi.fn();
    let cb: (() => void) | undefined;
    const off = registerPaletteProvider({
      id: "test.unsub",
      entries: () => [],
      subscribe: (c) => {
        cb = c;
        return stop;
      },
    });
    off();
    expect(stop).toHaveBeenCalledTimes(1);
    const before = getEntriesVersion();
    cb?.();
    expect(getEntriesVersion()).toBe(before);
  });

  it("a stale unregister is a no-op", () => {
    const off = registerPaletteProvider(provider("test.stale", [entry("panel:test.o", "Old")]).p);
    off();
    keep(registerPaletteProvider(provider("test.stale", [entry("panel:test.n", "New")]).p));
    const before = getEntriesVersion();
    off();
    expect(getEntriesVersion()).toBe(before);
    expect(ids(listEntries())).toContain("panel:test.n");
  });

  it("a provider's entries are listed, and leave on unregister", () => {
    const { p } = provider("test.panels", [entry("panel:test.a", "Show Alpha")]);
    const before = getEntriesVersion();
    const off = registerPaletteProvider(p);
    expect(getEntriesVersion()).toBeGreaterThan(before);
    expect(ids(listEntries())).toContain("panel:test.a");
    off();
    expect(ids(listEntries())).not.toContain("panel:test.a");
  });

  it("a duplicate provider id throws", () => {
    keep(registerPaletteProvider(provider("test.twice", []).p));
    expect(() => registerPaletteProvider(provider("test.twice", []).p)).toThrow(/test\.twice/);
  });

  it("a provider's change is an entries change", () => {
    const { p, notify } = provider("test.notify", []);
    keep(registerPaletteProvider(p));
    const before = getEntriesVersion();
    notify();
    expect(getEntriesVersion()).toBeGreaterThan(before);
  });
});

describe("the commands provider", () => {
  it("a provider claiming window.show.* hides those commands from it", () => {
    keep(registerCommand(cmd("window.show.test", "Show Test", { category: "Window" })));
    keep(registerCommand(cmd("window.other.test", "Other Test", { category: "Window" })));
    expect(ids(listEntries())).toContain("window.show.test");
    const { p } = provider("test.claims", [], (c) => c.startsWith("window.show."));
    keep(registerPaletteProvider(p));
    expect(ids(listEntries())).not.toContain("window.show.test");
    expect(ids(listEntries())).toContain("window.other.test");
  });

  it("palette: false hides a command; an unavailable one is not listed", () => {
    keep(registerCommand(cmd("test.menuOnly", "Menu Only", { palette: false })));
    keep(registerCommand(cmd("test.never", "Never", { when: () => false })));
    keep(registerCommand(cmd("test.shown", "Shown")));
    const listed = ids(listEntries());
    expect(listed).not.toContain("test.menuOnly");
    expect(listed).not.toContain("test.never");
    expect(listed).toContain("test.shown");
  });

  it("a panel-bound command whose panel is off screen is listed, unavailable with its reason; with its when false it is not listed", () => {
    keep(registerPanel({ id: "x", title: "X", component: () => null, defaultPlacement: "right" }));
    keep(registerCommand(cmd("test.bound", "Bound", { needsPanel: "x" })));
    keep(
      registerCommand(
        cmd("test.boundNever", "Bound Never", { needsPanel: "x", when: () => false }),
      ),
    );
    const bound = listEntries().find((e) => e.commandId === "test.bound");
    // "Unavailable rows are dimmed, with a reason."
    expect(bound?.unavailable).toBe("Needs the X panel on screen");
    expect(ids(listEntries())).not.toContain("test.boundNever");
    // a panel nobody registered (its extension stopped): hidden, never a raw id
    keep(registerCommand(cmd("test.boundGone", "Bound Gone", { needsPanel: "gone.panel" })));
    expect(ids(listEntries())).not.toContain("test.boundGone");
    const off = keep(setOnScreenQuery((id) => id === "x"));
    expect(listEntries().find((e) => e.commandId === "test.bound")?.unavailable).toBeUndefined();
    off();
  });

  for (const hide of [true, false]) {
    it(`a command that needs a project, with none open and hideWithoutProject ${hide}: ${hide ? "left out" : "listed dimmed with its reason"}, and listed live once one opens (#174)`, () => {
      // Owner (2026-12-05): leave such rows out until a project is open; may be reversed.
      const was = paletteProjectRows.hideWithoutProject;
      paletteProjectRows.hideWithoutProject = hide;
      keep(() => {
        paletteProjectRows.hideWithoutProject = was;
        useStore.setState({ project: null });
      });
      useStore.setState({ project: null });
      keep(registerCommand(cmd("test.needsProject", "Needs Project", { needsProject: true })));
      keep(
        registerCommand(
          cmd("test.needsProjectPanel", "Needs Both", { needsProject: true, needsPanel: "x" }),
        ),
      );
      keep(registerCommand(cmd("test.plainPanel", "Panel Only", { needsPanel: "x" })));
      keep(
        registerPanel({ id: "x", title: "X", component: () => null, defaultPlacement: "right" }),
      );
      const find = (id: string) => listEntries().find((e) => e.commandId === id);
      if (hide) {
        expect(find("test.needsProject")).toBeUndefined();
        expect(find("test.needsProjectPanel")).toBeUndefined();
      } else {
        expect(find("test.needsProject")?.unavailable).toBe("Open a project first");
      }
      // other reasons stay dimmed with their reason
      expect(find("test.plainPanel")?.unavailable).toBe("Needs the X panel on screen");
      let heard = 0;
      keep(subscribeLiveEntries(() => heard++));
      useStore.setState({ project: { load: { project: {} } } as never });
      expect(heard).toBeGreaterThan(0);
      expect(find("test.needsProject")).toBeDefined();
      expect(find("test.needsProject")?.unavailable).toBeUndefined();
      useStore.setState({ project: null });
      expect(find("test.needsProject") === undefined).toBe(hide);
    });
  }

  it("a command whose machine facts don't hold is not listed (#174)", () => {
    // Owner (#174): "sandbox guide can probably be hidden on windows too"
    vi.stubGlobal("window", { kinetic: { app: { facts: FACT_PROFILES.windows } } });
    keep(registerCommand(cmd("test.notHere", "Not Here", { requires: ["sandbox:off"] })));
    expect(ids(listEntries())).not.toContain("test.notHere");
    vi.unstubAllGlobals();
  });

  it("searchEntries('') orders by section, then title", () => {
    keep(registerCommand(cmd("test.b", "Bravo", { category: "Help" })));
    keep(registerCommand(cmd("test.a", "Alpha", { category: "Help" })));
    keep(registerCommand(cmd("test.f", "Foxtrot", { category: "File" })));
    const mine = ids(searchEntries("")).filter((id) => ["test.a", "test.b", "test.f"].includes(id));
    expect(mine).toEqual(["test.f", "test.a", "test.b"]);
    const orders = searchEntries("").map((e) => e.sectionOrder);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it("searchEntries('loop') puts Loop Playback first", () => {
    keep(registerCommand(cmd("test.close", "Close Loop Region Panel")));
    keep(registerCommand(cmd("test.loop", "Loop Playback")));
    keep(registerCommand(cmd("test.follow", "Follow Output")));
    expect(searchEntries("loop")[0]?.commandId).toBe("test.loop");
  });

  it("a checked command has a check in its gutter; one without has none", () => {
    keep(registerCommand(cmd("test.on", "On Thing", { checked: () => true })));
    keep(registerCommand(cmd("test.off", "Off Thing", { checked: () => false })));
    keep(
      registerCommand(
        cmd("test.broken", "Broken Thing", {
          checked: () => {
            throw new Error("no");
          },
        }),
      ),
    );
    keep(registerCommand(cmd("test.plain", "Plain Thing")));
    const by = (id: string) => listEntries().find((e) => e.commandId === id);
    expect(by("test.on")?.gutter).toEqual({ check: true });
    expect(by("test.off")?.gutter).toEqual({ check: false });
    expect(by("test.broken")?.gutter).toEqual({ check: false });
    expect(by("test.plain")?.gutter).toBeNull();
  });

  it("an entry's does() is the command's words, else 'Runs {command}'", () => {
    keep(registerCommand(cmd("test.silent", "Silent Thing")));
    keep(
      registerCommand(
        cmd("test.wordy", "Wordy Thing", {
          get does() {
            return "Does the wordy thing" as NonNullable<Command["does"]>;
          },
        }),
      ),
    );
    const by = (id: string) => listEntries().find((e) => e.commandId === id);
    expect(by("test.silent")?.does()).toBe("Runs Silent Thing");
    expect(by("test.wordy")?.does()).toBe("Does the wordy thing");
  });

  it("an extension's command carries its source; a built-in has none", () => {
    keep(registerExtensionCommand(cmd("check-count.test", "Count Now", { source: "Check Count" })));
    keep(registerCommand(cmd("test.builtin", "Built In")));
    const by = (id: string) => listEntries().find((e) => e.commandId === id);
    expect(by("check-count.test")?.source).toBe("Check Count");
    expect(by("test.builtin")?.source).toBeUndefined();
  });

  it("an entry carries the command's keys, section and what it is", () => {
    keep(
      registerCommand(
        cmd("test.keys", "Keyed Thing", {
          shortcut: "Ctrl+Alt+J",
          altShortcuts: ["Ctrl+Alt+H"],
          opens: true,
          asks: "playhead",
        }),
      ),
    );
    const e = listEntries().find((x) => x.commandId === "test.keys");
    expect(e).toMatchObject({
      kind: "command",
      title: "Keyed Thing",
      section: "Playback",
      shortcut: "Ctrl+Alt+J",
      altShortcuts: ["Ctrl+Alt+H"],
      opens: true,
      asks: true,
    });
  });

  it("an entry runs its command", async () => {
    let runs = 0;
    keep(registerCommand(cmd("test.run", "Run Me", { run: () => void runs++ })));
    listEntries()
      .find((e) => e.commandId === "test.run")
      ?.run("palette");
    await Promise.resolve();
    expect(runs).toBe(1);
  });

  it("a command's change is an entries change", () => {
    const before = getEntriesVersion();
    keep(registerCommand(cmd("test.late", "Late")));
    expect(getEntriesVersion()).toBeGreaterThan(before);
  });
});

/**
 * Today's sources as providers (Task 2): settings, panels, layout presets and recent projects
 * each list their own entries, claiming their commands so no row shows twice.
 */
describe("today's sources as providers", () => {
  const UI_SCALE = "kinetic.appearance.uiScale";
  const settings = {
    all: vi.fn(async () => ({ user: {}, machine: {} })),
    set: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    onChanged: vi.fn(() => () => {}),
  };
  beforeEach(async () => {
    vi.stubGlobal("window", {
      kinetic: {
        settings,
        window: { setZoom: async () => {}, isFullScreen: async () => false },
        state: { get: async () => ({ recent: ["/home/u/Videos/Launch Teaser"] }) },
      },
    });
    await loadSettings();
    // panels and layouts need a project; the palette leaves them out without one
    useStore.setState({ project: { load: { project: {} } } as never });
    // registerDefaultCommands registers the commands provider itself
    offCommandEntries();
    keep(registerDefaultCommands());
    keep(registerLayoutCommands({ savePreset() {}, notify() {} }));
    keep(registerProjectCommands());
    keep(registerSafeZoneCommands());
  });
  afterEach(() => {
    useStore.setState({ project: null });
    layout.setUserPresets([]);
    vi.unstubAllGlobals();
  });
  const byTitle = (title: string) => listEntries().filter((e) => e.title === title);
  const one = (title: string) => {
    const found = byTitle(title);
    expect(found, title).toHaveLength(1);
    return found[0] as ListedEntry;
  };

  it("no entry, Restart Kinetic included, says restart", () => {
    // "Nothing in the palette ever shows a restart badge or restart wording."
    // Restart Kinetic runs from the restart prompt and the status bar's badge only.
    const words = listEntries().map((e) => `${e.title} ${e.does()} ${e.tip ?? ""}`);
    expect(words.filter((w) => /restart/i.test(w))).toEqual([]);
  });

  it("Interface Size shows its value, 100%, and no restart words anywhere", () => {
    const e = one("Interface Size");
    expect(e).toMatchObject({
      id: `setting:${UI_SCALE}`,
      kind: "setting",
      provider: "settings",
      gutter: { icon: "setting" },
      opens: true,
      value: "100%",
    });
    // "Nothing in the palette ever shows a restart badge or restart wording."
    expect(JSON.stringify(e)).not.toMatch(/restart/i);
    expect(e.does()).not.toMatch(/restart/i);
  });

  it("Runs Kept (applies after a restart) says nothing of a restart either", () => {
    // "Nothing in the palette ever shows a restart badge or restart wording."
    const e = one("Runs Kept");
    expect(JSON.stringify(e)).not.toMatch(/restart/i);
    expect(e.does()).not.toMatch(/restart/i);
    expect(e.tip ?? "").not.toMatch(/restart/i);
  });

  it("Editor Command shows no value: long text values and paths are not shown", () => {
    const e = one("Editor Command");
    expect(e.kind).toBe("setting");
    expect(e.value).toBeUndefined();
  });

  it("Language shows its value, English (US)", () => {
    expect(one("Language").value).toBe("English (US)");
  });

  it("a setting says where it is in Settings: 'In Settings at Appearance'", () => {
    expect(one("Interface Size").where).toBe("In Settings at Appearance");
  });

  it("every row that opens something elsewhere says so in what Enter does", async () => {
    keep(
      registerPanel({
        id: "timeline",
        title: "Timeline",
        component: () => null,
        defaultPlacement: "bottom",
      }),
    );
    await refreshRecent();
    useStore.setState({ project: { load: { project: {} } } as never });
    const opening = listEntries().filter((e) => e.opens);
    expect(opening.map((e) => e.kind)).toEqual(
      expect.arrayContaining(["setting", "panel", "project"]),
    );
    // a setting, a panel and a project say where they open; a command says what it asks or shows
    for (const e of opening.filter((x) => x.kind !== "command"))
      expect(e.does(), e.id).toMatch(/^(Opens|Shows) /);
    for (const e of opening) expect(e.does(), e.id).not.toMatch(/^Runs /);
    expect(one("Show Timeline").does()).toBe("Shows the Timeline panel");
    // the arrow means it opens elsewhere: a dialog, a system picker, Settings
    for (const title of [
      "Open Project…",
      "Import Settings…",
      "Export Settings…",
      "Save Layout Preset…",
      "Settings",
      "Keyboard Shortcuts",
    ])
      expect(one(title).opens, title).toBe(true);
    // asking here (Go to Frame…) is not opening elsewhere; Move Panel… leaves for its list
    for (const [id, opens] of [
      ["playback.goTo", false],
      ["layout.movePanel", true],
    ] as const) {
      const e = listEntries().find((x) => x.commandId === id);
      if (e) expect(e.opens, id).toBe(opens);
    }
    expect(one("Open Recent: Launch Teaser").does()).toBe("Opens the project Launch Teaser");
  });

  it("changing Interface Size updates the listed value", async () => {
    const before = getEntriesVersion();
    await setValue(UI_SCALE, 1.1);
    expect(getEntriesVersion()).toBeGreaterThan(before);
    expect(one("Interface Size").value).toBe("110%");
  });

  it("picking a setting opens Settings at that setting", async () => {
    // the app opens Settings' window (settings/window.ts, main.tsx); here it is a stand-in
    const opened = vi.fn();
    keep(setSettingsOpener(opened));
    one("Interface Size").run("palette");
    await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce());
    expect(getSettingsTarget()).toEqual({ settingId: UI_SCALE });
  });

  it("Show Timeline is listed once, a panel entry that opens it", () => {
    keep(
      registerPanel({
        id: "timeline",
        title: "Timeline",
        component: () => null,
        defaultPlacement: "bottom",
      }),
    );
    expect(one("Show Timeline")).toMatchObject({
      id: "panel:timeline",
      kind: "panel",
      provider: "panels",
      gutter: { icon: "panel" },
      opens: true,
      commandId: "window.show.timeline",
    });
  });

  it("a saved layout preset is a layout entry, and so is a built-in one", () => {
    layout.setUserPresets([{ name: "Mine", layout: {} as never }]);
    expect(one("“Mine” Layout")).toMatchObject({
      id: "layout:Mine",
      kind: "layout",
      provider: "layouts",
      gutter: { icon: "layout" },
      commandId: "layout.preset.Mine",
    });
    expect(one("Edit Layout")).toMatchObject({ kind: "layout", id: "layout:Edit" });
  });

  it("a recent project is a project entry", async () => {
    await refreshRecent();
    expect(one("Open Recent: Launch Teaser")).toMatchObject({
      id: "project:/home/u/Videos/Launch Teaser",
      kind: "project",
      provider: "recent",
      gutter: { icon: "folder" },
      opens: true,
      commandId: "file.openRecent.1",
    });
  });

  it("Command Palette is not listed", () => {
    // "Command Palette is hidden from its own list."
    expect(listEntries().some((e) => e.commandId === "app.palette")).toBe(false);
  });

  const gutterOf = (commandId: string) =>
    listEntries().find((e) => e.commandId === commandId)?.gutter;

  it("a user entry's viewer: the first is checked while none is chosen, as the menu shows", async () => {
    const kit = (viewer: string) => ({
      kineticSafeZones: 1,
      name: "Agency Kit",
      app: "kit",
      viewer,
      fit: "height",
      basis: "estimate",
      summary: "A test set.",
      screens: ["iphone-17"],
      regions: [
        {
          id: "bar",
          label: "Bar",
          h: null,
          v: { edge: "bottom", near: 0, far: 80 },
          src: "estimate",
        },
      ],
    });
    await loadZoneLibrary(async () => [
      { file: "kit-a.json", json: kit("Stories") },
      { file: "kit-b.json", json: kit("Ads") },
    ]);
    try {
      useStore.setState({ project: { load: { project: {} } } as never });
      // choosing a set resets the viewer to none chosen: the first is the one drawn
      useStore.getState().setSafeZones({ set: "user.kit-a", viewer: null });
      expect(gutterOf("view.safeZones.viewer.user.kit-a")).toEqual({ check: true });
      expect(gutterOf("view.safeZones.viewer.user.kit-b")).toEqual({ check: false });
      useStore.getState().setSafeZones({ viewer: "user.kit-b" });
      expect(gutterOf("view.safeZones.viewer.user.kit-a")).toEqual({ check: false });
      expect(gutterOf("view.safeZones.viewer.user.kit-b")).toEqual({ check: true });
    } finally {
      resetZoneLibrary();
    }
  });

  it("a user entry's viewer rows hide with their set's row when the set doesn't fit the video", async () => {
    const kit = (viewer: string) => ({
      kineticSafeZones: 1,
      name: "Agency Kit",
      app: "kit",
      viewer,
      fit: "height",
      basis: "estimate",
      summary: "A test set.",
      screens: ["iphone-17"],
      regions: [
        {
          id: "bar",
          label: "Bar",
          h: null,
          v: { edge: "bottom", near: 0, far: 80 },
          src: "estimate",
        },
      ],
    });
    await loadZoneLibrary(async () => [
      { file: "kit-a.json", json: kit("Stories") },
      { file: "kit-b.json", json: kit("Ads") },
    ]);
    try {
      useStore.setState({ project: { load: { project: {} } } as never });
      useStore.getState().setSafeZones({ set: "user.kit-a", viewer: null });
      expect(gutterOf("view.safeZones.set.user.kit-a")).toEqual({ check: true });
      expect(gutterOf("view.safeZones.viewer.user.kit-a")).toEqual({ check: true });
      // a landscape video: the set doesn't fit, so its row and its viewers' rows go together
      useStore.setState({
        project: { load: { project: { settings: { width: 1920, height: 1080 } } } } as never,
      });
      useStore.getState().setSafeZones({ set: "user.kit-a", viewer: null });
      expect(gutterOf("view.safeZones.set.user.kit-a")).toBeUndefined();
      expect(gutterOf("view.safeZones.viewer.user.kit-a")).toBeUndefined();
      expect(gutterOf("view.safeZones.viewer.user.kit-b")).toBeUndefined();
    } finally {
      resetZoneLibrary();
    }
  });

  it("a chosen set that is gone, or doesn't fit the video, shows None checked, as the menu does", () => {
    // a landscape video: no built-in set fits
    useStore.setState({
      project: { load: { project: { settings: { width: 1920, height: 1080 } } } } as never,
    });
    useStore.getState().setSafeZones({ set: "reels", viewer: null });
    expect(gutterOf("view.safeZones.none")).toEqual({ check: true });
    useStore.getState().setSafeZones({ set: "user.gone", viewer: null });
    expect(gutterOf("view.safeZones.none")).toEqual({ check: true });
  });

  it("Crop Marks and Show Optional Areas carry their on/off state", async () => {
    useStore.setState({ project: { load: { project: {} } } as never });
    useStore.getState().setSafeZones({ set: "reels", viewer: null, crop: true });
    await setValue("kinetic.preview.safeZones.showOptional", false);
    expect(gutterOf("view.safeZones.crop")).toEqual({ check: true });
    expect(gutterOf("view.safeZones.showOptional")).toEqual({ check: false });
    useStore.getState().setSafeZones({ crop: false });
    await setValue("kinetic.preview.safeZones.showOptional", true);
    expect(gutterOf("view.safeZones.crop")).toEqual({ check: false });
    expect(gutterOf("view.safeZones.showOptional")).toEqual({ check: true });
  });

  it("a family command marked palette: false is not listed", () => {
    keep(registerCommand(cmd("fam.shown", "Fam Shown")));
    keep(registerCommand(cmd("fam.hidden", "Fam Hidden", { palette: false })));
    keep(
      registerCommandFamily({
        id: "fam",
        prefix: "fam.",
        entry: (_, rest) => ({ id: `fam:${rest}`, kind: "panel", gutter: { icon: "panel" } }),
      }),
    );
    const titles = listEntries().map((e) => e.title);
    expect(titles).toContain("Fam Shown");
    expect(titles).not.toContain("Fam Hidden");
  });

  it("the chosen safe-zone set is checked, the others are not", () => {
    useStore.setState({ project: { load: { project: {} } } as never });
    useStore.getState().setSafeZones({ set: "tiktok", viewer: null });
    const zones = listEntries().filter((e) => e.commandId?.startsWith("view.safeZones.set."));
    expect(zones.length).toBeGreaterThan(1);
    for (const z of zones)
      expect(z.gutter, z.commandId).toEqual({ check: z.commandId === "view.safeZones.set.tiktok" });
    expect(listEntries().find((e) => e.commandId === "view.safeZones.none")?.gutter).toEqual({
      check: false,
    });
  });
});

/**
 * Checks follow the app while the palette is open, by class: whatever a `checked` reads (the
 * store, a setting, the window's full screen), the live subscription hears of a change in any
 * entry's check or availability, and of nothing else.
 */
describe("checks update while the palette is open", () => {
  let full = false;
  beforeEach(async () => {
    full = false;
    vi.stubGlobal("window", {
      kinetic: {
        settings: {
          all: vi.fn(async () => ({ user: {}, machine: {} })),
          set: vi.fn(async () => {}),
          reset: vi.fn(async () => {}),
          onChanged: vi.fn(() => () => {}),
        },
        window: {
          setZoom: async () => {},
          isFullScreen: async () => full,
          setFullScreen: async (on: boolean) => {
            full = on;
          },
        },
        state: { get: async () => ({ recent: [] }) },
      },
    });
    await loadSettings();
    offCommandEntries();
    keep(registerDefaultCommands());
    keep(registerSafeZoneCommands());
    useStore.setState({ project: { load: { project: {} } } as never });
    useStore.getState().setSafeZones({ set: "reels", viewer: null, crop: false });
  });
  afterEach(() => {
    useStore.setState({ project: null });
    vi.unstubAllGlobals();
  });
  const checkOf = (commandId: string) =>
    listEntries().find((e) => e.commandId === commandId)?.gutter;

  it("a store change (Crop Marks), a setting (Show Optional Areas) and Full Screen each notify once the check flips", async () => {
    const heard = vi.fn();
    keep(subscribeLiveEntries(heard));
    useStore.getState().setSafeZones({ crop: true });
    expect(heard).toHaveBeenCalled();
    expect(checkOf("view.safeZones.crop")).toEqual({ check: true });
    heard.mockClear();
    await setValue("kinetic.preview.safeZones.showOptional", true);
    expect(heard).toHaveBeenCalled();
    heard.mockClear();
    await runCommand("app.fullscreen");
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    expect(checkOf("app.fullscreen")).toEqual({ check: true });
  });

  it("the safe-zone viewer's check follows the store", async () => {
    const heard = vi.fn();
    keep(subscribeLiveEntries(heard));
    useStore.getState().setSafeZones({ set: "tiktok", viewer: null });
    expect(heard).toHaveBeenCalled();
    expect(checkOf("view.safeZones.set.tiktok")).toEqual({ check: true });
  });

  it("a store change no check or row reads is not heard (playback moves the frame)", () => {
    const heard = vi.fn();
    keep(subscribeLiveEntries(heard));
    useStore.getState().setFrame(3);
    expect(heard).not.toHaveBeenCalled();
  });
});
