/**
 * Every built-in command decides when it can run (#174), in one explicit table: whether it needs
 * an open project (`needsProject`: greyed in menus, left out of the palette until a project opens, its key does nothing), which machine facts it requires (`requires`: hidden everywhere
 * where they don't hold, ADR 0012) and which panel it needs on screen (`needsPanel`). A new
 * command fails here until it has a row: it has to decide.
 *
 * Owner (#174): "on open project screen, a lot of options under layout and window can probably
 * be disabled. i can click save layout currently for example without a project open";
 * "sandbox guide can probably be hidden on windows too".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FACT_PROFILES,
  type FactName,
  type FactProfile,
  meets,
} from "../../src/shared/machine-facts.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import {
  type Command,
  getCommands,
  installKeyHandler,
  isAvailable,
  isShown,
  matchShortcut,
  menuCommands,
  registerCommand,
  registerExtensionCommand,
  runCommand,
  shortcutIn,
  unavailableReason,
} from "../../src/ui/commands/registry.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import { refreshRecent } from "../../src/ui/project.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { COMMAND_AREAS } from "../../src/ui/shell/command-areas.js";
import { useStore } from "../../src/ui/store.js";
import { currentWindowKey, MAIN_WINDOW, setWindowScope } from "../../src/ui/window-scope.js";

interface Row {
  /** "needs": `needsProject` (can't run with no project open); "free": runs without one. */
  project: "needs" | "free";
  /** The machine facts it requires, if any. */
  requires?: readonly FactName[];
  /** The panel it needs on screen, if any. */
  panel?: string;
  /** The windows it runs in (`Command.windows`): "main" for the dock's own, a list of window kinds
      (Settings' own undo), else every window. */
  windows?: "main" | readonly string[] | { except: readonly string[] };
}

const needs: Row = { project: "needs" };
/** A dock command: it needs a project and acts on the main window's dock only (plan Task 5). */
const dock: Row = { project: "needs", windows: "main" };
const free: Row = { project: "free" };

/**
 * Every built-in command. A key ending in ".*" is a family (one command per panel, preset,
 * setting, recent project, safe-zone set or viewer); every member follows its row.
 */
const TABLE: Readonly<Record<string, Row>> = {
  // the app's own (commands/defaults.ts)
  "app.palette": free,
  "app.shortcuts": free,
  "app.fullscreen": free, // the window, start screen included
  "help.sandboxGuide": { project: "free", requires: ["sandbox:off"] },
  "app.settings": free,
  "app.restart": free,
  "app.settings.export": free,
  "app.settings.import": free,
  // the project's history, in every window but Settings, whose Ctrl+Z is its own (review I4)
  "app.undo": { project: "needs", windows: { except: ["settings"] } },
  "app.redo": { project: "needs", windows: { except: ["settings"] } },
  "history.undoOthers": needs, // the other track of the project's history
  "history.redoOthers": needs,
  "settings.undo": { project: "free", windows: ["settings"] }, // settings/undo.ts
  "settings.redo": { project: "free", windows: ["settings"] },
  "settings.open.*": free, // Project-tab settings are hidden by their when without a project
  // File (commands/project.ts)
  "file.new": free, // the start screen's main button
  "file.open": free,
  "file.close": needs,
  "file.revealFolder": needs,
  "file.openRecent.*": free,
  "project.retrySave": needs, // writes the open project's unsaved changes
  // Playback and the Preview's view (panels/preview/commands.ts): all act on the project's video
  "playback.toggle": needs,
  "playback.stepBack": needs,
  "playback.stepForward": needs,
  "playback.stepBackSecond": needs,
  "playback.stepForwardSecond": needs,
  "playback.start": needs,
  "playback.end": needs,
  "playback.shuttleBack": needs,
  "playback.shuttleStop": needs,
  "playback.shuttleForward": needs,
  "playback.goTo": needs,
  "playback.stopAndReturn": needs,
  "playback.loop": needs,
  "playback.setIn": needs,
  "playback.setOut": needs,
  "playback.clearRange": needs,
  // the focused value's keys (editing/commands.ts, #52), with or without the Inspector
  "keyframe.previous": needs,
  "keyframe.next": needs,
  "view.previewFullscreen": needs,
  "view.exitPreviewFullscreen": needs,
  "view.zoomFit": needs,
  "view.zoom100": needs,
  "clip.split": { project: "needs" },
  "clip.delete": { project: "needs" },
  "clip.nudgeLeft": { project: "needs" },
  "clip.nudgeRight": { project: "needs" },
  "clip.nudgeLeft10": { project: "needs" },
  "clip.nudgeRight10": { project: "needs" },
  "clip.trimStartToPlayhead": { project: "needs" },
  "clip.trimEndToPlayhead": { project: "needs" },
  "clip.toPreviousTrack": { project: "needs" },
  "clip.toNextTrack": { project: "needs" },
  "timeline.previousEditPoint": { project: "needs" },
  "timeline.nextEditPoint": { project: "needs" },
  "clip.rippleDelete": { project: "needs" },
  "clip.rippleTrimStart": { project: "needs" },
  "clip.rippleTrimEnd": { project: "needs" },
  "clip.toggleEnabled": { project: "needs" },
  "clip.group": { project: "needs" },
  "clip.ungroup": { project: "needs" },
  "clip.color.red": { project: "needs" },
  "clip.color.orange": { project: "needs" },
  "clip.color.yellow": { project: "needs" },
  "clip.color.green": { project: "needs" },
  "clip.color.teal": { project: "needs" },
  "clip.color.blue": { project: "needs" },
  "clip.color.purple": { project: "needs" },
  "clip.color.pink": { project: "needs" },
  "clip.color.gray": { project: "needs" },
  "clip.colorNone": { project: "needs" },
  "timeline.magnet": { project: "free" },
  "timeline.soloOff": needs, // the open project's solo (project-local), with or without the Timeline
  "timeline.keyMenu": { project: "needs", panel: "timeline" },
  "timeline.zoomIn": { project: "needs", panel: "timeline" },
  "timeline.zoomOut": { project: "needs", panel: "timeline" },
  "timeline.zoomFit": { project: "needs", panel: "timeline" },
  "timeline.panLeft": { project: "needs", panel: "timeline" },
  "timeline.panRight": { project: "needs", panel: "timeline" },
  "preview.nudgeLeft": { project: "needs", panel: "preview" },
  "preview.nudgeRight": { project: "needs", panel: "preview" },
  "preview.nudgeUp": { project: "needs", panel: "preview" },
  "preview.nudgeDown": { project: "needs", panel: "preview" },
  "view.zoomIn": { project: "needs", panel: "preview" },
  "view.zoomOut": { project: "needs", panel: "preview" },
  "view.panLeft": { project: "needs", panel: "preview" },
  "view.panRight": { project: "needs", panel: "preview" },
  "view.panUp": { project: "needs", panel: "preview" },
  "view.panDown": { project: "needs", panel: "preview" },
  "view.panLeftPage": { project: "needs", panel: "preview" },
  "view.panRightPage": { project: "needs", panel: "preview" },
  "view.panUpPage": { project: "needs", panel: "preview" },
  "view.panDownPage": { project: "needs", panel: "preview" },
  // safe zones (panels/preview/safe-zones.ts): the project's video; the library folder is not
  "view.safeZones.none": needs,
  "view.safeZones.set.*": needs,
  "view.safeZones.viewer.*": needs,
  "view.safeZones.crop": needs,
  "view.safeZones.showOptional": needs,
  "view.safeZones.showFolder": free,
  // Layout and Window (layout/commands.ts): the dock sits inert behind the start screen,
  // and it is the main window's
  "layout.preset.*": dock,
  "layout.toggleFocus": dock,
  "layout.savePreset": dock,
  "layout.movePanel": dock,
  "layout.moveTabLeft": dock,
  "layout.moveTabRight": dock,
  "layout.reset": dock,
  "window.show.*": dock,
};

function rowOf(id: string): Row | undefined {
  if (TABLE[id]) return TABLE[id];
  const family = Object.keys(TABLE)
    .filter((k) => k.endsWith(".*") && id.startsWith(k.slice(0, -1)))
    .sort((a, b) => b.length - a.length)[0];
  return family ? TABLE[family] : undefined;
}

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  useStore.setState({ project: null });
  vi.unstubAllGlobals();
});

/** Every built-in command set, as the shell registers them, on a machine of `profile`. */
async function registerAll(profile: FactProfile): Promise<Command[]> {
  vi.stubGlobal("window", {
    kinetic: {
      app: { facts: FACT_PROFILES[profile] },
      window: { isFullScreen: async () => false },
      state: { get: async () => ({ recent: ["/home/u/Videos/Launch Teaser"] }) },
    },
  });
  // the families that follow data: a recent project, and a user safe-zone set with two viewers
  await refreshRecent();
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
  offs.push(resetZoneLibrary);
  offs.push(registerDefaultCommands());
  for (const area of COMMAND_AREAS) offs.push(area());
  offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
  offs.push(
    registerPanel({ id: "t.p", title: "P", component: () => null, defaultPlacement: "right" }),
  );
  return getCommands();
}

describe("every built-in command says when it can run (#174)", () => {
  it("each has a row in the table, and the row says what the command declares", async () => {
    const all = await registerAll("arch-based");
    expect(all.length).toBeGreaterThan(40);
    const missing = all.filter((c) => !rowOf(c.id)).map((c) => c.id);
    expect(missing, "commands with no row: decide and add them to TABLE").toEqual([]);
    const declared = all.map((c) => ({
      id: c.id,
      project: c.needsProject === true ? "needs" : "free",
      requires: c.requires ?? [],
      panel: c.needsPanel,
      windows: c.windows ?? "any",
    }));
    const expected = all.map((c) => {
      const row = rowOf(c.id) as Row;
      return {
        id: c.id,
        project: row.project,
        requires: row.requires ?? [],
        panel: row.panel,
        windows: row.windows ?? "any",
      };
    });
    expect(declared).toEqual(expected);
  });

  it("every row names a command that exists (no stale rows)", async () => {
    const ids = (await registerAll("arch-based")).map((c) => c.id);
    // a family row (ending in ".*") needs at least one registered member
    const stale = Object.keys(TABLE).filter((k) =>
      k.endsWith(".*") ? !ids.some((id) => id.startsWith(k.slice(0, -1))) : !ids.includes(k),
    );
    expect(stale).toEqual([]);
  });

  for (const profile of Object.keys(FACT_PROFILES) as FactProfile[]) {
    it(`on ${profile}: with no project open, what needs one is greyed and says why; what doesn't apply is nowhere`, async () => {
      useStore.setState({ project: null });
      for (const c of await registerAll(profile)) {
        const row = rowOf(c.id) as Row;
        const here = meets(row.requires, FACT_PROFILES[profile]);
        if (!here) {
          expect(isAvailable(c), c.id).toBe(false);
          expect(unavailableReason(c), c.id).toBeUndefined();
          expect(menuCommands(c.category).includes(c), c.id).toBe(false);
          continue;
        }
        if (row.project === "needs") {
          expect(isAvailable(c), c.id).toBe(false);
          const why = unavailableReason(c);
          // dimmed with the reason, or hidden by a when that has no meaning now
          if (why !== undefined) expect(why, c.id).toBe("Open a project first");
        }
      }
    });
  }

  it("the Sandbox Guide shows only where the sandbox is off", async () => {
    const shown = (profile: FactProfile) => {
      const ids = menuCommands("Help").map((c) => c.id);
      for (const off of offs.splice(0).reverse()) off();
      vi.unstubAllGlobals();
      return [profile, ids.includes("help.sandboxGuide")];
    };
    const got = [];
    for (const p of Object.keys(FACT_PROFILES) as FactProfile[]) {
      await registerAll(p);
      got.push(shown(p));
    }
    expect(got).toEqual([
      ["windows", false],
      ["ubuntu-based", true],
      ["arch-based", false],
    ]);
  });

  it("Save Layout Preset… is greyed with no project open and runs with one", async () => {
    useStore.setState({ project: null });
    const save = (await registerAll("windows")).find(
      (c) => c.id === "layout.savePreset",
    ) as Command;
    expect(isAvailable(save)).toBe(false);
    expect(unavailableReason(save)).toBe("Open a project first");
    useStore.setState({ project: { load: { project: {} } } as never });
    expect(isAvailable(save)).toBe(true);
  });
});

describe("commands per window (plan Task 5)", () => {
  const SETTINGS = "settings";
  let current = MAIN_WINDOW;
  let offScope: () => void = () => {};
  const on = () => {
    offScope = setWindowScope({
      current: () => current,
      kindOf: (k) => (k === MAIN_WINDOW ? MAIN_WINDOW : k.split(":")[0]),
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
  };
  afterEach(() => {
    current = MAIN_WINDOW;
    offScope();
  });
  const cmd = (id: string, o: Partial<Command> = {}): Command => ({
    id,
    title: id,
    category: "View",
    run: vi.fn(),
    ...o,
  });

  it('a "main" command in another window is greyed with "Only in the main window"', () => {
    on();
    const c = cmd("t.main", { windows: "main" });
    offs.push(registerCommand(c));
    expect(isAvailable(c, MAIN_WINDOW)).toBe(true);
    expect(isAvailable(c, SETTINGS)).toBe(false);
    expect(unavailableReason(c, SETTINGS)).toBe("Only in the main window");
    current = SETTINGS;
    expect(isAvailable(c)).toBe(false);
    expect(isShown(c)).toBe(true);
  });

  it('an "any" command runs in every window; a list of kinds runs only in those', async () => {
    on();
    const any = cmd("t.any");
    const listed = cmd("t.listed", { windows: ["panel"] });
    offs.push(registerCommand(any), registerCommand(listed));
    for (const k of [MAIN_WINDOW, SETTINGS, "panel:1"]) expect(isAvailable(any, k), k).toBe(true);
    expect(isAvailable(listed, "panel:1")).toBe(true);
    expect(isAvailable(listed, MAIN_WINDOW)).toBe(false);
    expect(unavailableReason(listed, MAIN_WINDOW)).toBeUndefined();
    current = SETTINGS;
    await runCommand("t.any");
    expect(any.run).toHaveBeenCalledOnce();
  });

  it("every window but some ({ except }): runs everywhere else, and its key meets only a command of those kinds (review I4)", () => {
    on();
    const most = cmd("t.most", { windows: { except: ["settings"] }, shortcut: "Ctrl+Alt+K" });
    const inSettings = cmd("t.only.settings", { windows: ["settings"], shortcut: "Ctrl+Alt+K" });
    offs.push(registerCommand(most), registerCommand(inSettings));
    for (const k of [MAIN_WINDOW, "panel:1"]) expect(isAvailable(most, k), k).toBe(true);
    expect(isAvailable(most, SETTINGS)).toBe(false);
    expect(unavailableReason(most, SETTINGS)).toBeUndefined();
    const key = { key: "k", code: "KeyK", ctrlKey: true, altKey: true } as KeyboardEvent;
    expect(matchShortcut(key, MAIN_WINDOW)?.id).toBe("t.most");
    expect(matchShortcut(key, "panel:1")?.id).toBe("t.most");
    expect(matchShortcut(key, SETTINGS)?.id).toBe("t.only.settings");
    // anything else there would meet it
    expect(() =>
      registerCommand(cmd("t.k.panel2", { windows: ["panel"], shortcut: "Ctrl+Alt+K" })),
    ).toThrow(/already bound/);
    expect(() =>
      registerCommand(cmd("t.k.most2", { windows: { except: ["panel"] }, shortcut: "Ctrl+Alt+K" })),
    ).toThrow(/already bound/);
  });

  it("one shortcut in disjoint scopes binds both, each in its own window; overlapping throws", () => {
    on();
    const inMain = cmd("t.k.main", { windows: "main", shortcut: "Ctrl+Alt+J" });
    const inPanel = cmd("t.k.panel", { windows: ["panel"], shortcut: "Ctrl+Alt+J" });
    offs.push(registerCommand(inMain), registerCommand(inPanel));
    const key = { key: "j", code: "KeyJ", ctrlKey: true, altKey: true } as KeyboardEvent;
    expect(matchShortcut(key, MAIN_WINDOW)?.id).toBe("t.k.main");
    expect(matchShortcut(key, "panel:1")?.id).toBe("t.k.panel");
    expect(matchShortcut(key, SETTINGS)).toBeUndefined();
    expect(() => registerCommand(cmd("t.k.any", { shortcut: "Ctrl+Alt+J" }))).toThrow(
      /already bound/,
    );
    expect(() =>
      registerCommand(cmd("t.k.both", { windows: ["main", "panel"], shortcut: "Ctrl+Alt+J" })),
    ).toThrow(/already bound/);
  });

  // review F6: an extension's key gives way only where the built-in that takes it runs
  it("a built-in takes an extension's key only in its own scope; elsewhere the extension keeps it", () => {
    on();
    const ext = cmd("t.ext.k", { shortcut: "Ctrl+Alt+U" });
    offs.push(registerExtensionCommand(ext));
    const built = cmd("t.builtin.k", { windows: "main", shortcut: "Ctrl+Alt+U" });
    offs.push(registerCommand(built));
    const key = { key: "u", code: "KeyU", ctrlKey: true, altKey: true } as KeyboardEvent;
    expect(matchShortcut(key, MAIN_WINDOW)?.id).toBe("t.builtin.k");
    expect(matchShortcut(key, "panel:1")?.id).toBe("t.ext.k");
    // review M1: every keycap reads the key the window really has
    expect(shortcutIn(ext, MAIN_WINDOW)).toEqual({});
    expect(shortcutIn(ext, "panel:1")).toEqual({ shortcut: "Ctrl+Alt+U" });
    expect(shortcutIn(built, MAIN_WINDOW)).toEqual({ shortcut: "Ctrl+Alt+U" });
    // one that runs everywhere takes it everywhere
    const all = cmd("t.builtin.all", { shortcut: "Ctrl+Alt+U" });
    expect(() => registerCommand(all)).toThrow(/already bound to "t.builtin.k"/);
    const ext2 = cmd("t.ext.k2", { windows: ["panel"], shortcut: "Ctrl+Alt+I" });
    offs.push(registerExtensionCommand(ext2));
    offs.push(registerCommand(cmd("t.builtin.k2", { shortcut: "Ctrl+Alt+I" })));
    const key2 = { key: "i", code: "KeyI", ctrlKey: true, altKey: true } as KeyboardEvent;
    expect(matchShortcut(key2, "panel:1")?.id).toBe("t.builtin.k2");
    expect(getCommands().find((c) => c.id === "t.ext.k2")?.shortcut).toBeUndefined();
  });

  it("a shortcut runs in the window it was pressed in", async () => {
    on();
    let ranIn: string | undefined;
    const c = cmd("t.where", {
      shortcut: "Ctrl+Alt+H",
      run: () => {
        ranIn = currentWindowKey();
      },
    });
    offs.push(registerCommand(c));
    const win = new EventTarget();
    offs.push(installKeyHandler(win as unknown as Window, "panel:1"));
    const e = Object.assign(new Event("keydown", { cancelable: true }), {
      key: "h",
      code: "KeyH",
      ctrlKey: true,
      altKey: true,
      shiftKey: false,
      metaKey: false,
      repeat: false,
    });
    win.dispatchEvent(e);
    await Promise.resolve();
    expect(ranIn).toBe("panel:1");
  });

  // review F5: a key the app binds elsewhere never reaches the browser's own meaning here
  it("a key bound only in another window's scope does nothing here, and the browser's is held", () => {
    on();
    const inMain = cmd("t.k.elsewhere", { windows: "main", shortcut: "Ctrl+Alt+L" });
    offs.push(registerCommand(inMain));
    const win = new EventTarget();
    offs.push(installKeyHandler(win as unknown as Window, "panel:1"));
    const press = (key: string, code: string) => {
      const e = Object.assign(new Event("keydown", { cancelable: true }), {
        key,
        code,
        ctrlKey: true,
        altKey: true,
        shiftKey: false,
        metaKey: false,
        repeat: false,
      });
      win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(press("l", "KeyL")).toBe(true);
    expect(inMain.run).not.toHaveBeenCalled();
    // a key nothing binds stays the browser's
    expect(press("y", "KeyY")).toBe(false);
  });
});
