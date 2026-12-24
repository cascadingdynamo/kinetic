/**
 * Settings search (plan Task 17): `searchSettings` finds settings by their words (English and the
 * current language: titles, descriptions, option titles, keywords) and ids, case-insensitive,
 * with the filters @changed, @ext:<owner> and @restart; and the palette's entry per setting
 * (category Settings, palette only), which follows the registrations.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import type { AnySettingDef } from "../../src/shared/settings/types.js";
import { setLocale } from "../../src/shared/strings/index.js";
import {
  getOverlay,
  getSettingsTarget,
  setOverlay,
  setSettingsOpener,
} from "../../src/ui/commands/overlays.js";
import {
  getCommands,
  isAvailable,
  runCommand,
  searchCommands,
} from "../../src/ui/commands/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { listEntries } from "../../src/ui/palette/entries.js";
import {
  registerSettingCommands,
  registerSettingEntries,
  settingCommandId,
} from "../../src/ui/settings/palette.js";
import {
  listSections,
  listSettings,
  loadSettings,
  registerSetting,
} from "../../src/ui/settings/registry.js";
import { openView, tabView } from "../../src/ui/settings/SettingsView.js";
import { parseQuery, searchSettings } from "../../src/ui/settings/search.js";
import { standInOverlays } from "./overlay-stand-ins.js";

// the overlays opened here, without the shell's startup
standInOverlays();

const UI_SCALE = "kinetic.appearance.uiScale";
const PALETTE_ROWS = "kinetic.appearance.paletteRows";
const LANGUAGE = "kinetic.appearance.language";
const EDITOR = "kinetic.editing.editorCommand";
const TIME_FORMAT = "kinetic.editing.timeFormat";
const RUNS = "kinetic.output.runsKept";
const SNAPSHOTS_KEPT = "kinetic.project.snapshotsKept";
const RUN_SIZE = "kinetic.output.runSizeMb";
const INCLUDE = "kinetic.output.reportIncludeOutput";
const SYSTEM = "kinetic.output.reportIncludeSystem";
const SHOW_OPTIONAL = "kinetic.preview.safeZones.showOptional";
const SHOW_RULER = "kinetic.preview.scrubBar.show";

const nothingChanged = { isChanged: () => false };
const ids = (query: string, state: { isChanged(id: string): boolean } = nothingChanged) =>
  searchSettings(query, CORE_SETTINGS, state).ids;

const acme = (name: string, applies?: "restart"): AnySettingDef =>
  defineSetting({
    id: `acme.grid.${name}`,
    section: "acme.grid",
    scope: "user",
    kind: { type: "boolean" },
    default: false,
    title: "settings.output.reportIncludeOutput.title",
    ...(applies ? { applies } : {}),
    since: "0.7.0",
  });

afterEach(() => setLocale("en", null));

describe("searchSettings", () => {
  it('"size" finds Interface Size, case-insensitive, by title or keyword', () => {
    expect(ids("size")).toContain(UI_SCALE);
    expect(ids("SIZE")).toContain(UI_SCALE);
    expect(ids("  Interface  ")).toEqual([UI_SCALE]);
    // Run Size Limit by its title
    expect(ids("size")).toContain(RUN_SIZE);
  });

  it("finds by keyword, description and id", () => {
    expect(ids("zoom")).toEqual([UI_SCALE]);
    expect(ids("fills in")).toEqual([EDITOR]);
    expect(ids("reportincludesystem")).toEqual([SYSTEM]);
    // Show Optional Areas by its safe-zone words (the dialog shows only settings with a row)
    expect(ids("hatching")).toEqual([SHOW_OPTIONAL]);
    expect(ids("safe zones")).toContain(SHOW_OPTIONAL);
    expect(ids("optional areas")).toEqual([SHOW_OPTIONAL]);
  });

  it("every word must match, anywhere in the setting's words", () => {
    expect(ids("include system")).toEqual([SYSTEM]);
    expect(ids("include nothing-like-this")).toEqual([]);
  });

  it("finds by the current language's words and by English", () => {
    setLocale("xx", { "settings.appearance.uiScale.title": "Oberflächengröße" });
    expect(ids("oberfläche")).toEqual([UI_SCALE]);
    expect(ids("interface")).toEqual([UI_SCALE]);
  });

  it("finds an enum by an option's title", () => {
    const def = defineSetting({
      id: "kinetic.test.pick",
      section: "appearance",
      scope: "user",
      kind: {
        type: "enum",
        options: [
          { value: "a", title: "settings.editing.editorCommand.preset.kate" },
          { value: "b", title: "settings.editing.editorCommand.preset.vscode" },
        ],
      },
      default: "a",
      title: "settings.appearance.language.title",
      since: "0.7.0",
    });
    expect(searchSettings("vs code", [def], nothingChanged).ids).toEqual([def.id]);
  });

  it("@changed lists only changed settings, and combines with words", () => {
    const state = { isChanged: (id: string) => id === UI_SCALE || id === INCLUDE };
    expect(ids("@changed", state)).toEqual([UI_SCALE, INCLUDE]);
    expect(ids("@changed size", state)).toEqual([UI_SCALE]);
    expect(ids("@CHANGED", state)).toEqual([UI_SCALE, INCLUDE]);
  });

  it("@restart lists the settings that apply after a restart", () => {
    expect(ids("@restart")).toEqual([LANGUAGE, RUNS, RUN_SIZE]);
  });

  it("@ext:<owner> lists only that extension's settings; @ext any extension's", () => {
    const defs = [...CORE_SETTINGS, acme("snap"), acme("show", "restart")];
    const search = (q: string) => searchSettings(q, defs, nothingChanged).ids;
    expect(search("@ext:acme")).toEqual(["acme.grid.snap", "acme.grid.show"]);
    expect(search("@ext:ACME")).toEqual(["acme.grid.snap", "acme.grid.show"]);
    expect(search("@ext:other")).toEqual([]);
    expect(search("@ext")).toEqual(["acme.grid.snap", "acme.grid.show"]);
    expect(search("@ext:acme @restart")).toEqual(["acme.grid.show"]);
  });

  it("an unknown @word is a word like any other", () => {
    expect(parseQuery("@agent zoom").words).toEqual(["@agent", "zoom"]);
    expect(ids("@agent")).toEqual([]);
  });

  it("counts the matches of each section", () => {
    expect(searchSettings("size", CORE_SETTINGS, nothingChanged).perSection).toEqual({
      appearance: 1,
      output: 1,
    });
    expect(searchSettings("include", CORE_SETTINGS, nothingChanged).perSection).toEqual({
      output: 2,
    });
  });

  it("a word is plain text, never a pattern: '[' finds nothing and throws nothing; '1.5' is not '105'", () => {
    expect(() => ids("[")).not.toThrow();
    expect(ids("[")).toEqual([]);
    const def = CORE_SETTINGS[0] as AnySettingDef;
    const only105 = { isChanged: () => false, texts: () => ["105"] };
    expect(searchSettings("1.5", [{ ...def, keywords: [] }], only105).ids).toEqual([]);
    expect(searchSettings("105", [{ ...def, keywords: [] }], only105).ids).toEqual([def.id]);
  });

  it("an empty query matches everything", () => {
    expect(ids("   ")).toEqual(CORE_SETTINGS.map((d) => d.id));
  });
});

describe("a palette entry per setting", () => {
  const files: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
  const settings = {
    all: vi.fn(async () => structuredClone(files)),
    set: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    onChanged: vi.fn(() => () => {}),
  };
  let off: (() => void) | undefined;
  let offEntries: (() => void) | undefined;
  let projectOpen = false;
  // what opens Settings' window (settings/window.ts in the app)
  const opened = vi.fn();
  let offOpener: (() => void) | undefined;
  beforeEach(async () => {
    offOpener = setSettingsOpener(opened);
    vi.stubGlobal("window", { kinetic: { settings, window: { setZoom: async () => {} } } });
    await loadSettings();
    projectOpen = false;
    off = registerSettingCommands({ category: "Settings", projectOpen: () => projectOpen });
    offEntries = registerSettingEntries({ projectOpen: () => projectOpen });
  });
  afterEach(() => {
    offOpener?.();
    offEntries?.();
    off?.();
    setOverlay(null);
    vi.unstubAllGlobals();
  });
  const entries = () => getCommands().filter((c) => c.id.startsWith(settingCommandId("")));
  /** The words after a setting's title in the palette (its section, when it needs telling apart). */
  const sourceOf = (id: string) => listEntries().find((e) => e.id === `setting:${id}`)?.source;

  it("one per setting with a row, in the Settings group, palette only, named by its title", () => {
    const shown = entries();
    expect(shown.map((c) => c.id)).toEqual(
      [
        UI_SCALE,
        PALETTE_ROWS,
        LANGUAGE,
        "kinetic.startup.startWith",
        EDITOR,
        TIME_FORMAT,
        "kinetic.codeEditor.tabPosition",
        RUNS,
        RUN_SIZE,
        INCLUDE,
        SYSTEM,
        SHOW_OPTIONAL,
        "kinetic.preview.muted",
        SNAPSHOTS_KEPT,
        SHOW_RULER,
        "kinetic.agents.editing",
        "kinetic.agents.exporting",
        "kinetic.agents.outsideFiles",
        "kinetic.agents.workMode",
        "kinetic.updates.automatic",
      ].map(settingCommandId),
    );
    expect(shown.every((c) => c.category === "Settings" && c.menu === false)).toBe(true);
    expect(shown[0]?.title).toBe("Interface Size");
    // the layout presets and the remembered safe-zone set (json) have no row, so no entry
    expect(shown.some((c) => c.id === settingCommandId("kinetic.layout.presets"))).toBe(false);
    expect(shown.some((c) => c.id === settingCommandId("kinetic.preview.safeZones.lastSet"))).toBe(
      false,
    );
    expect(shown.find((c) => c.id === settingCommandId(SHOW_OPTIONAL))?.title).toBe(
      "Show Optional Areas",
    );
  });

  it("runs Settings on that setting", async () => {
    await runCommand(settingCommandId(UI_SCALE));
    expect(getSettingsTarget()).toEqual({ settingId: UI_SCALE });
  });

  it.each([false, true])(
    "every entry (project open: %s): its title finds it first, and it opens Settings on its section",
    async (open) => {
      projectOpen = open;
      const shown = entries().filter((c) => isAvailable(c));
      expect(shown.length).toBeGreaterThan(0);
      for (const c of shown) {
        const id = c.id.slice(settingCommandId("").length);
        // typed as shown, the title picks the entry: Enter runs it
        expect(searchCommands(c.title.toLowerCase())[0]?.id, c.title).toBe(c.id);
        await runCommand(c.id);
        expect(opened, id).toHaveBeenCalled();
        expect(getSettingsTarget()).toEqual({ settingId: id });
        const def = listSettings().find((d) => d.id === id);
        const view = openView(getSettingsTarget(), projectOpen, listSettings());
        expect(view.section, id).toBe(def?.section);
        // its section shows its row
        const section = tabView(view.tab, listSections(view.tab), listSettings()).find(
          (s) => s.section.id === view.section,
        );
        expect(
          section?.rows.some((d) => d.id === id),
          id,
        ).toBe(true);
        setOverlay(null);
      }
    },
  );

  it("follows the registrations: an extension's setting comes and goes", () => {
    const api = createKineticApi("acme", { copyText: async () => {} });
    const offStrings = api.registerStrings("en", {
      "acme.grid.title": { text: "Grid", slot: "title", note: "A settings section." },
      "acme.grid.snap.title": { text: "Snap to Grid", slot: "label", note: "A settings row." },
    });
    const offSection = api.registerSettingsSection({
      id: "acme.grid",
      title: "acme.grid.title",
      tab: "app",
    });
    const offSetting = api.registerSetting({
      id: "acme.grid.snap",
      section: "acme.grid",
      scope: "user",
      kind: { type: "boolean" },
      default: false,
      title: "acme.grid.snap.title",
    });
    const entry = () => getCommands().find((c) => c.id === settingCommandId("acme.grid.snap"));
    expect(entry()?.title).toBe("Snap to Grid");
    // an extension's setting says where it lives
    expect(sourceOf("acme.grid.snap")).toBe("Grid");
    // a Kinetic setting with a title of its own needs no section after it
    expect(listEntries().some((e) => e.id === `setting:${UI_SCALE}`)).toBe(true);
    expect(sourceOf(UI_SCALE)).toBeUndefined();
    const shownEntry = entry();
    expect(shownEntry && isAvailable(shownEntry)).toBe(true);
    // its words gone: no row, so not offered
    offStrings();
    const gone = entry();
    expect(gone === undefined || !isAvailable(gone)).toBe(true);
    offSetting();
    offSection();
    expect(entry()).toBeUndefined();
  });

  it("two settings with the same title: each entry names its section", () => {
    const off = registerSettingTwin();
    try {
      expect(sourceOf("kinetic.output.reportIncludeOutput")).toBe("Output");
      expect(sourceOf("kinetic.appearance.twin")).toBe("Appearance");
      // the row already shows the section: no tooltip saying it again (copy.md)
      const whereOf = (id: string) => listEntries().find((e) => e.id === `setting:${id}`)?.where;
      expect(whereOf("kinetic.appearance.twin")).toBeUndefined();
      expect(whereOf(UI_SCALE)).toBe("In Settings at Appearance");
    } finally {
      off();
    }
  });

  it("a Project tab setting is offered only while a project is open", () => {
    const api = createKineticApi("acme", { copyText: async () => {} });
    const offStrings = api.registerStrings("en", {
      "acme.proj.title": { text: "Grid", slot: "title", note: "A settings section." },
      "acme.proj.snap.title": { text: "Snap to Grid", slot: "label", note: "A settings row." },
    });
    const offSection = api.registerSettingsSection({
      id: "acme.proj",
      title: "acme.proj.title",
      tab: "project",
    });
    const offSetting = api.registerSetting({
      id: "acme.proj.snap",
      section: "acme.proj",
      scope: "project-local",
      kind: { type: "boolean" },
      default: false,
      title: "acme.proj.snap.title",
    });
    const entry = getCommands().find((c) => c.id === settingCommandId("acme.proj.snap"));
    if (!entry) throw new Error("no entry");
    expect(isAvailable(entry)).toBe(false);
    projectOpen = true;
    expect(isAvailable(entry)).toBe(true);
    offSetting();
    offSection();
    offStrings();
  });
});

/** A second setting titled "Include Output", in Appearance. */
function registerSettingTwin(): () => void {
  return registerSetting(
    defineSetting({
      id: "kinetic.appearance.twin",
      section: "appearance",
      scope: "user",
      kind: { type: "boolean" },
      default: false,
      title: "settings.output.reportIncludeOutput.title",
      since: "0.7.0",
    }),
  );
}
