/**
 * Every built-in command decides when it can run (#174), in one explicit table: whether it needs
 * an open project (`needsProject`: greyed in menus, dimmed in the palette with "Open a project
 * first", its key does nothing), which machine facts it requires (`requires`: hidden everywhere
 * where they don't hold, ADR 0012) and which panel it needs on screen (`needsPanel`). A new
 * command fails here until it has a row: it has to decide.
 *
 * Owner (#174): "on open project screen, a lot of options under layout and window can probably
 * be disabled. i can click save layout currently for example without a project open";
 * "sandbox guide can probably be hidden on windows too".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES, type FactName, type FactProfile } from "../../src/shared/machine-facts.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import {
  type Command,
  getCommands,
  isAvailable,
  menuCommands,
  unavailableReason,
} from "../../src/ui/commands/registry.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import { COMMAND_AREAS } from "../../src/ui/shell/command-areas.js";
import { useStore } from "../../src/ui/store.js";

interface Row {
  /** "needs": `needsProject` (can't run with no project open); "free": runs without one. */
  project: "needs" | "free";
  /** The machine facts it requires, if any. */
  requires?: readonly FactName[];
  /** The panel it needs on screen, if any. */
  panel?: string;
}

const needs: Row = { project: "needs" };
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
  "app.undo": needs, // the project's history
  "app.redo": needs,
  "settings.open.*": free, // Project-tab settings are hidden by their when without a project
  // File (commands/project.ts)
  "file.open": free,
  "file.close": needs,
  "file.revealFolder": needs,
  "file.openRecent.*": free,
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
  "view.previewFullscreen": needs,
  "view.exitPreviewFullscreen": needs,
  "view.zoomFit": needs,
  "view.zoom100": needs,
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
  // Layout and Window (layout/commands.ts): the dock sits inert behind the start screen
  "layout.preset.*": needs,
  "layout.toggleFocus": needs,
  "layout.savePreset": needs,
  "layout.movePanel": needs,
  "layout.moveTabLeft": needs,
  "layout.moveTabRight": needs,
  "layout.reset": needs,
  "window.show.*": needs,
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
function registerAll(profile: FactProfile): Command[] {
  vi.stubGlobal("window", {
    kinetic: {
      app: { facts: FACT_PROFILES[profile] },
      window: { isFullScreen: async () => false },
    },
  });
  offs.push(registerDefaultCommands());
  for (const area of COMMAND_AREAS) offs.push(area());
  offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
  offs.push(
    registerPanel({ id: "t.p", title: "P", component: () => null, defaultPlacement: "right" }),
  );
  return getCommands();
}

describe("every built-in command says when it can run (#174)", () => {
  it("each has a row in the table, and the row says what the command declares", () => {
    const all = registerAll("arch-based");
    expect(all.length).toBeGreaterThan(40);
    const missing = all.filter((c) => !rowOf(c.id)).map((c) => c.id);
    expect(missing, "commands with no row: decide and add them to TABLE").toEqual([]);
    const declared = all.map((c) => ({
      id: c.id,
      project: c.needsProject === true ? "needs" : "free",
      requires: c.requires ?? [],
      panel: c.needsPanel,
    }));
    const expected = all.map((c) => {
      const row = rowOf(c.id) as Row;
      return { id: c.id, project: row.project, requires: row.requires ?? [], panel: row.panel };
    });
    expect(declared).toEqual(expected);
  });

  it("every row names a command that exists (no stale rows)", () => {
    const ids = registerAll("arch-based").map((c) => c.id);
    const stale = Object.keys(TABLE).filter((k) => (k.endsWith(".*") ? false : !ids.includes(k)));
    expect(stale).toEqual([]);
  });

  for (const profile of Object.keys(FACT_PROFILES) as FactProfile[]) {
    it(`on ${profile}: with no project open, what needs one is greyed and says why; what doesn't apply is nowhere`, () => {
      useStore.setState({ project: null });
      for (const c of registerAll(profile)) {
        const row = rowOf(c.id) as Row;
        const here =
          !row.requires ||
          row.requires.some((f) => {
            const [k, v] = f.split(":") as [keyof (typeof FACT_PROFILES)[FactProfile], string];
            return FACT_PROFILES[profile][k] === v;
          });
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

  it("the Sandbox Guide shows only where the sandbox is off", () => {
    const shown = (profile: FactProfile) => {
      const ids = menuCommands("Help").map((c) => c.id);
      for (const off of offs.splice(0).reverse()) off();
      vi.unstubAllGlobals();
      return [profile, ids.includes("help.sandboxGuide")];
    };
    const got = (Object.keys(FACT_PROFILES) as FactProfile[]).map((p) => {
      registerAll(p);
      return shown(p);
    });
    expect(got).toEqual([
      ["windows", false],
      ["ubuntu-based", true],
      ["arch-based", false],
    ]);
  });

  it("Save Layout Preset… is greyed with no project open and runs with one", () => {
    useStore.setState({ project: null });
    const save = registerAll("windows").find((c) => c.id === "layout.savePreset") as Command;
    expect(isAvailable(save)).toBe(false);
    expect(unavailableReason(save)).toBe("Open a project first");
    useStore.setState({ project: { load: { project: {} } } as never });
    expect(isAvailable(save)).toBe(true);
  });
});
