/**
 * The Settings dialog's model (plan Task 16): which settings and sections have a row, which
 * control each gets, the words it shows for a value, its badges, where it opens, and what a
 * failed save says. The real window is `test/integration/app-settings.test.ts`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_ACCESS_CATEGORIES, AGENT_ACCESS_SETTINGS } from "../../src/shared/agent-access.js";
import { CORE_SECTIONS, CORE_SETTINGS, coreSetting } from "../../src/shared/settings/core.js";
import { defineSetting, hasRowReset } from "../../src/shared/settings/define.js";
import type { AnySettingDef } from "../../src/shared/settings/types.js";
import { setLocale } from "../../src/shared/strings/index.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { textError } from "../../src/ui/settings/controls.js";
import {
  type Feedback,
  reportSaveFailed,
  resetWithUndo,
  routeFeedback,
  saveFailedText,
  saveSetting,
} from "../../src/ui/settings/feedback.js";
import {
  getValue,
  listSections,
  listSettings,
  loadSettings,
  registerSetting,
} from "../../src/ui/settings/registry.js";
import { rowBadges, SettingRow } from "../../src/ui/settings/SettingRow.js";
import { nextSaid, openView, SettingsView, tabView } from "../../src/ui/settings/SettingsView.js";
import { controlKind, valueText, visibleSections } from "../../src/ui/settings/text.js";
import { inSettings } from "../../src/ui/settings/window-key.js";
import { useStore } from "../../src/ui/store.js";
import { MAIN_WINDOW, runInWindow } from "../../src/ui/window-scope.js";
import { tokenPx, UI_DIR } from "./look-scan.js";

const UI_SCALE = coreSetting("kinetic.appearance.uiScale", "number");
const EDITOR = coreSetting("kinetic.editing.editorCommand", "string");
const LANGUAGE = coreSetting("kinetic.appearance.language", "enum");
const RUN_SIZE = coreSetting("kinetic.output.runSizeMb", "number");
const INCLUDE = coreSetting("kinetic.output.reportIncludeOutput", "boolean");

const files: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
const settings = {
  all: vi.fn(async () => structuredClone(files)),
  set: vi.fn(async (scope: "user" | "machine", id: string, value: unknown) => {
    files[scope][id] = structuredClone(value);
  }),
  reset: vi.fn(async (scope: "user" | "machine", id: string) => {
    delete files[scope][id];
  }),
  onChanged: vi.fn(() => () => {}),
};

beforeEach(async () => {
  files.user = {};
  files.machine = {};
  vi.stubGlobal("window", { kinetic: { settings, window: { setZoom: async () => {} } } });
  await loadSettings();
  useStore.setState({ toasts: [] });
});
afterEach(() => {
  setLocale("en", null);
  vi.unstubAllGlobals();
});

const enumOf = (n: number): AnySettingDef =>
  defineSetting({
    id: `kinetic.test.e${n}`,
    section: "appearance",
    scope: "user",
    kind: {
      type: "enum",
      options: Array.from({ length: n }, (_, i) => ({ value: `v${i}`, name: `V${i}` })),
    },
    default: "v0",
    title: "settings.appearance.language.title",
    since: "0.7.0",
  });

it.each(AGENT_ACCESS_CATEGORIES)(
  "%s access that can't be used shows no choice; a stored or absent one shows its own",
  async (category) => {
    const def = AGENT_ACCESS_SETTINGS[category];
    /** How many of the row's choices are shown as chosen. */
    const chosen = async (stored: Record<string, unknown>) => {
      files.user = stored;
      await loadSettings();
      const html = renderToStaticMarkup(createElement(SettingRow, { def }));
      expect(html.match(/role="radio"/g)).toHaveLength(3);
      return html.match(/aria-checked="true"/g)?.length ?? 0;
    };
    expect(await chosen({ [def.id]: "choose again" })).toBe(0);
    expect(await chosen({ [def.id]: "ask" })).toBe(1);
    expect(await chosen({})).toBe(1);
  },
);

describe("the control of each kind", () => {
  it("boolean is a toggle, number a slider and field, string a text field, json nothing", () => {
    expect(controlKind(INCLUDE)).toBe("toggle");
    expect(controlKind(UI_SCALE)).toBe("number");
    expect(controlKind(EDITOR)).toBe("text");
    expect(controlKind(coreSetting("kinetic.layout.presets", "json"))).toBe("none");
  });
  it("an enum of 2 to 4 options is a segmented control; 1, or 5 or more, a select", () => {
    expect(controlKind(enumOf(1))).toBe("select");
    expect(controlKind(enumOf(2))).toBe("segmented");
    expect(controlKind(enumOf(4))).toBe("segmented");
    expect(controlKind(enumOf(5))).toBe("select");
  });
  it("Language is always a select, however many languages the build has", () => {
    const two = {
      ...LANGUAGE,
      kind: {
        type: "enum" as const,
        options: [
          { value: "en", name: "English" },
          { value: "de", name: "Deutsch" },
        ],
      },
    };
    expect(controlKind(two)).toBe("select");
  });
});

describe("sections and rows", () => {
  it("hides a section with no row: Layout holds only the presets (json), managed in the Dock", () => {
    const app = visibleSections(
      CORE_SECTIONS.filter((s) => s.tab === "app"),
      CORE_SETTINGS,
    ).map((s) => s.id);
    expect(app).toEqual([
      "appearance",
      "startup",
      "editing",
      "codeEditor",
      "preview",
      "agents",
      "output",
      "updates",
    ]);
    expect(app).not.toContain("layout");
  });
  it("only Agents offers actions: copy the AI app setup, review agents' drafts", () => {
    expect(CORE_SECTIONS.filter((s) => s.actions).map((s) => [s.id, s.actions])).toEqual([
      ["agents", ["app.copyAiSetup", "edit.reviewDrafts"]],
    ]);
  });
  it("the Project tab always shows Video (read-only facts), then sections with rows", () => {
    expect(
      tabView("project", listSections("project"), listSettings()).map((v) => v.section.id),
    ).toEqual(["video", "snapshots"]);
    const app = tabView("app", listSections("app"), listSettings());
    expect(app.find((v) => v.section.id === "appearance")?.rows.map((d) => d.id)).toEqual([
      UI_SCALE.id,
      "kinetic.appearance.paletteRows",
      LANGUAGE.id,
    ]);
    // the remembered safe-zone set is json (no row): Preview shows its three switches
    expect(app.find((v) => v.section.id === "preview")?.rows.map((d) => d.id)).toEqual([
      "kinetic.preview.safeZones.showOptional",
      "kinetic.preview.muted",
      "kinetic.preview.scrubBar.show",
    ]);
  });
  it("an extension's setting shows only while its words exist; its section with it", () => {
    const api = createKineticApi("acme", { copyText: async () => {} });
    const offStrings = api.registerStrings("en", {
      "acme.grid.title": { text: "Grid", slot: "title", note: "A settings section." },
      "acme.grid.size.title": { text: "Grid Size", slot: "label", note: "A settings row." },
    });
    const offSection = api.registerSettingsSection({
      id: "acme.grid",
      title: "acme.grid.title",
      tab: "app",
    });
    const offSetting = api.registerSetting({
      id: "acme.grid.size",
      section: "acme.grid",
      scope: "user",
      kind: { type: "number", min: 1, max: 8, step: 1 },
      default: 4,
      title: "acme.grid.size.title",
    });
    try {
      const ids = () =>
        tabView("app", listSections("app"), listSettings()).map((v) => v.section.id);
      expect(ids()).toContain("acme.grid");
      offStrings();
      expect(ids()).not.toContain("acme.grid");
    } finally {
      offSetting();
      offSection();
    }
  });
});

describe("a value in words", () => {
  it("percent, MB, on and off, a language's own name, empty text", () => {
    expect(valueText(UI_SCALE, 1)).toBe("100%");
    expect(valueText(UI_SCALE, 1.25)).toBe("125%");
    expect(valueText(RUN_SIZE, 2)).toBe("2 MB");
    expect(valueText(INCLUDE, true)).toBe("On");
    expect(valueText(INCLUDE, false)).toBe("Off");
    expect(valueText(LANGUAGE, "en")).toBe("English (US)");
    expect(valueText(EDITOR, "")).toBe("Empty");
  });
});

describe("the editor command's error line", () => {
  it("asks for {file} when a command has none; an empty one and one with {file} are fine", () => {
    expect(textError(EDITOR, "kate")).toBe("settings.editing.editorCommand.fileMissing");
    expect(textError(EDITOR, "")).toBeUndefined();
    expect(textError(EDITOR, "kate --line {line} {file}")).toBeUndefined();
  });
});

describe("badges", () => {
  it("restart for Language, this computer for the editor command, none for Interface Size", () => {
    expect(rowBadges(LANGUAGE)).toEqual({
      restart: "Applies after a restart",
      place: null,
      extension: null,
    });
    expect(rowBadges(EDITOR).place).toEqual({
      kind: "machine",
      words: "Saved on this computer only, not in exported settings",
    });
    expect(rowBadges(UI_SCALE)).toEqual({ restart: null, place: null, extension: null });
  });
  it("history on every project setting, whatever its value; an extension's names its owner", () => {
    const flag = defineSetting({
      id: "acme.prefs.flag",
      section: "video",
      scope: "project",
      kind: { type: "boolean" },
      default: false,
      title: "settings.section.video",
      since: "0.7.0",
    });
    // what the setting is, never whether its value differs from the default
    expect(rowBadges(flag).place).toEqual({
      kind: "history",
      words: "Saved in this project; Ctrl+Z undoes changes to it",
    });
    expect(rowBadges(flag).extension).toBe("Added by the extension “acme”");
  });
});

describe("a row never marks a value as changed from its default", () => {
  const html = () => renderToStaticMarkup(createElement(SettingRow, { def: INCLUDE }));
  it("a changed setting has no dot, no changed attribute and no changed words", async () => {
    files.user[INCLUDE.id] = false;
    await loadSettings();
    const out = html();
    expect(out).not.toMatch(/k-settings-dot|data-changed|Changed; the default/);
    // the control is described by its description only
    expect(out).not.toMatch(/-state"/);
    // reset stays reachable (shown on hover or focus by settings.css)
    expect(out).toMatch(/data-reset/);
    expect(out).toMatch(/aria-label="Reset to Default \(On\)"/);
  });
  it("a setting at its default has no reset button, its slot kept", () => {
    const out = html();
    expect(out).not.toMatch(/data-reset/);
    expect(out).toMatch(/<span class="k-settings-reset"( data-used="true")?><\/span>/);
  });
  it("the reset button shows only on hover or with the focus in the row, its slot kept", () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../src/ui/settings/settings.css"),
      "utf8",
    );
    // the declarations of the rule whose selector is exactly `sel`
    const rule = (sel: string) => {
      const at = css.indexOf(`${sel} {`);
      return at < 0 ? undefined : css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
    };
    // hidden at rest by visibility (never display: the slot keeps its width)
    expect(rule(".k-settings-row:not(:hover, :focus-within) .k-settings-reset")).toMatch(
      /visibility:\s*hidden/,
    );
    expect(css).not.toMatch(/k-settings-reset[^{]*\{[^}]*display:\s*none/);
  });
});

describe("a section's actions are set apart from its settings", () => {
  const css = readFileSync(join(UI_DIR, "settings", "settings.css"), "utf8");
  // the spacing token of `prop` in the rule whose selector is exactly `sel`, in px
  const px = (sel: string, prop: string) => {
    const at = css.indexOf(`\n${sel} {`);
    expect(at, `settings.css has no rule ${sel}`).toBeGreaterThan(-1);
    const rule = css.slice(at, css.indexOf("}", at));
    return tokenPx(new RegExp(`\\s${prop}: var\\((--k-space-\\d)\\)`).exec(rule)?.[1] ?? prop);
  };
  it("the space above the first action is at least twice the space between two settings", () => {
    const between = 2 * px(".k-settings-row", "padding");
    const above =
      between + px(".k-settings-row:not(.k-settings-action) + .k-settings-action", "margin-top");
    expect(above).toBeGreaterThanOrEqual(2 * between);
  });
});

describe("where it opens", () => {
  it("on the editor command's tab and section; the Project tab only with a project open", () => {
    expect(openView({ settingId: EDITOR.id }, false, listSettings())).toEqual({
      tab: "app",
      section: "editing",
    });
    expect(openView({ tab: "project" }, false, listSettings()).tab).toBe("app");
    expect(openView({ tab: "project" }, true, listSettings()).tab).toBe("project");
    expect(openView({}, true, listSettings())).toEqual({ tab: "app", section: undefined });
  });
});

describe("a failed save says it once, in the caller's words", () => {
  it("a user or machine setting: Couldn't save {setting}, then what to do", () => {
    expect(saveFailedText(UI_SCALE, new Error("disk full"))).toBe(
      "Couldn't save Interface Size. Check that the disk has space and isn't read-only.",
    );
  });
  it("a project setting: nothing here (the history's toast already said why)", () => {
    const flag = defineSetting({
      id: "acme.prefs.flag",
      section: "video",
      scope: "project",
      kind: { type: "boolean" },
      default: false,
      title: "settings.section.video",
      since: "0.7.0",
    });
    expect(saveFailedText(flag, new Error("x"))).toBeUndefined();
  });
  it("a project-local one: main's reason, from its key", () => {
    const local = defineSetting({
      id: "acme.view.flag",
      section: "video",
      scope: "project-local",
      kind: { type: "boolean" },
      default: false,
      title: "settings.section.video",
      since: "0.7.0",
    });
    expect(saveFailedText(local, new Error("project.local.failed"))).toContain(
      "Couldn't save Video to .kinetic/prefs.json.",
    );
  });
});

describe("reset with Undo", () => {
  it("resets at once, says so once with Undo, and Undo puts the value back", async () => {
    files.user[UI_SCALE.id] = 1.5;
    await loadSettings();
    expect(getValue(UI_SCALE.id)).toBe(1.5);
    const got: Feedback[] = [];
    const off = routeFeedback((f) => got.push(f), "settings");
    try {
      expect(await inSettings(() => resetWithUndo([UI_SCALE], "Interface Size"))).toBe(1);
    } finally {
      off();
    }
    expect(getValue(UI_SCALE.id)).toBe(1);
    expect(got.map((f) => f.kind === "reset" && f.text)).toEqual(["Interface Size reset"]);
    const reset = got[0];
    if (reset?.kind === "reset") await reset.undo();
    expect(getValue(UI_SCALE.id)).toBe(1.5);
    expect(files.user[UI_SCALE.id]).toBe(1.5);
  });
  it("Undo puts back only what is still at its reset value", async () => {
    const RUNS = coreSetting("kinetic.output.runsKept", "number");
    files.user[UI_SCALE.id] = 1.5;
    files.user[RUNS.id] = 20;
    await loadSettings();
    const got: Feedback[] = [];
    const off = routeFeedback((f) => got.push(f), "settings");
    try {
      expect(await inSettings(() => resetWithUndo([UI_SCALE, RUNS]))).toBe(2);
      // the user changed Runs Kept again after the reset: Undo leaves it alone
      await import("../../src/ui/settings/registry.js").then((r) => r.setValue(RUNS.id, 30));
      const reset = got[0];
      expect(reset?.kind).toBe("reset");
      if (reset?.kind === "reset") await inSettings(reset.undo);
      expect(getValue(UI_SCALE.id)).toBe(1.5);
      expect(getValue(RUNS.id)).toBe(30);
    } finally {
      off();
    }
  });
  it("while the dialog listens, a reset and a failed save go to it, never to a toast", async () => {
    files.user[UI_SCALE.id] = 1.5;
    await loadSettings();
    const got: Feedback[] = [];
    const off = routeFeedback((f) => got.push(f), "settings");
    try {
      await inSettings(() => resetWithUndo([UI_SCALE], "Interface Size"));
      inSettings(() => reportSaveFailed(UI_SCALE, new Error("disk full")));
    } finally {
      off();
    }
    expect(useStore.getState().toasts).toEqual([]);
    expect(got.map((f) => (f.kind === "failed" ? [f.error.what, f.error.fix] : f.text))).toEqual([
      "Interface Size reset",
      ["Couldn't save Interface Size.", "Check that the disk has space and isn't read-only."],
    ]);
  });
  it("with Settings open, a failure from an action run elsewhere toasts there, not in Settings' footer (review I1)", async () => {
    files.user[UI_SCALE.id] = 1.5;
    await loadSettings();
    const got: Feedback[] = [];
    const off = routeFeedback((f) => got.push(f), "settings");
    useStore.setState({ toasts: [] });
    settings.set.mockRejectedValueOnce(new Error("disk full"));
    try {
      // a save run from main's keys (the Preview's safe-zones toggle, say), failing after its await
      await runInWindow(MAIN_WINDOW, () => saveSetting(UI_SCALE, 2));
      // background work (no window): main too
      reportSaveFailed(UI_SCALE, new Error("disk full"));
    } finally {
      off();
    }
    expect(got).toEqual([]);
    expect(useStore.getState().toasts.map((t) => t.in)).toEqual([MAIN_WINDOW]);
    useStore.setState({ toasts: [] });
  });
  it("a failed reset shows one error toast and no reset toast", async () => {
    files.user[UI_SCALE.id] = 1.5;
    await loadSettings();
    settings.reset.mockRejectedValueOnce(new Error("disk full"));
    expect(await resetWithUndo([UI_SCALE], "Interface Size")).toBe(0);
    expect(useStore.getState().toasts.map((x) => [x.text, x.tone])).toEqual([
      ["Couldn't save Interface Size. Check that the disk has space and isn't read-only.", "bad"],
    ]);
    expect(getValue(UI_SCALE.id)).toBe(1.5);
  });
});

describe("the footer's two voices", () => {
  it("a failure counts only in the urgent region, the rest only in the polite one", () => {
    const done = { kind: "done", tone: "info", text: "Settings exported" } as never;
    const failed = { kind: "failed", error: { what: "a", fix: "b" } } as never;
    const a = nextSaid(null, done);
    expect([a?.polite, a?.urgent]).toEqual([1, 0]);
    const b = nextSaid(a, failed);
    expect([b?.polite, b?.urgent]).toEqual([1, 1]);
    const c = nextSaid(b, done);
    expect([c?.polite, c?.urgent]).toEqual([2, 1]);
  });
});

describe("a setting with no row reset (the language)", () => {
  const NO_RESET = defineSetting({
    id: "kinetic.appearance.noResetDemo",
    section: "appearance",
    scope: "user",
    kind: { type: "boolean" },
    default: true,
    title: "settings.appearance.uiScale.title",
    rowReset: false,
    since: "0.0.0",
  });
  it("only the language declares it", () => {
    expect(hasRowReset(LANGUAGE)).toBe(false);
    expect(CORE_SETTINGS.filter((d) => !hasRowReset(d)).map((d) => d.id)).toEqual([LANGUAGE.id]);
  });
  it("its changed row has no reset button, the slot kept; another changed row still has one", async () => {
    const off = registerSetting(NO_RESET);
    try {
      files.user[NO_RESET.id] = false;
      files.user[INCLUDE.id] = false;
      await loadSettings();
      const out = renderToStaticMarkup(createElement(SettingRow, { def: NO_RESET }));
      expect(out).not.toMatch(/data-reset/);
      expect(out).toMatch(/<span class="k-settings-reset"( data-used="true")?><\/span>/);
      expect(renderToStaticMarkup(createElement(SettingRow, { def: INCLUDE }))).toMatch(
        /data-reset/,
      );
    } finally {
      off();
    }
  });
  it("Reset All still resets it", async () => {
    const off = registerSetting(NO_RESET);
    try {
      files.user[NO_RESET.id] = false;
      await loadSettings();
      expect(await resetWithUndo([NO_RESET])).toBe(1);
      expect(getValue(NO_RESET.id)).toBe(true);
    } finally {
      off();
    }
  });
  it("the generated doc marks it", () => {
    // docs:check fails when this file is not what the generator makes from the registry
    const md = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/generated/settings.md"),
      "utf8",
    );
    expect(md).toContain("| Row reset |");
    const row = md.split("\n").find((l) => l.includes(`\`${LANGUAGE.id}\``));
    expect(row).toContain("| none |");
    expect(md.split("\n").find((l) => l.includes("`kinetic.appearance.uiScale`"))).not.toContain(
      "| none |",
    );
  });
});

describe("the window's layout comes from the kit (shared with New Project)", () => {
  const html = () => renderToStaticMarkup(createElement(SettingsView, { windowKey: "settings" }));

  it("the footer is the kit's DialogFoot: the feedback slot only, no Done (owner's pick P1 B)", () => {
    const out = html();
    expect(out).toMatch(
      /<div class="k-settings-foot"><div class="k-dialogfoot"><div class="k-dialogfoot-said k-settings-said">.*<\/div><\/div><\/div>/,
    );
    expect(out).not.toContain("data-settings-done");
    expect(out).not.toContain("k-dialogfoot-actions");
  });

  it("the header is one row, the kit's HeaderRow: App | Project, the search filling the rest, then ⋯", () => {
    const out = html();
    expect(out).not.toContain('class="k-settings-tabs"');
    expect(out).toMatch(
      /^<div class="k-settings-window [^"]*"><div class="k-settings"[^>]*><div class="k-headrow k-headrow--bar k-settings-bar"><div class="k-headrow-lead"><div role="radiogroup"[^>]*class="k-seg k-settings-tabs"/,
    );
    expect(out).toMatch(
      /<div class="k-headrow-search"><div class="k-searchfield k-settings-search" data-settings-search="true">/,
    );
    expect(out).toMatch(
      /<span class="k-headrow-more"><span class="k-tip-anchor"><button[^>]*data-settings-more/,
    );
  });
});
