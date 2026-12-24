import { readFileSync } from "node:fs";
import { isSettingId as isPrefId } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CORE_SECTIONS, CORE_SETTINGS } from "../../src/shared/settings/core.js";
import {
  agentAccessOf,
  defineSetting,
  isKind,
  isSettingId,
  MAX_STRING_VALUE_BYTES,
  ownerOf,
  resolveValue,
  schemaOf,
} from "../../src/shared/settings/define.js";
import type {
  AnySettingDef,
  NumberSetting,
  StringSetting,
} from "../../src/shared/settings/types.js";
import { en } from "../../src/shared/strings/index.js";

const byId = (id: string): AnySettingDef =>
  CORE_SETTINGS.find((s) => s.id === id) ?? expect.fail(`no core setting ${id}`);
const uiScale = byId("kinetic.appearance.uiScale") as NumberSetting;
const editor = byId("kinetic.editing.editorCommand") as StringSetting;

const base = {
  section: "appearance",
  scope: "user",
  title: "settings.appearance.uiScale.title",
  since: "0.7.0",
} as const;

describe("defineSetting", () => {
  it("refuses an id without an owner and a section", () => {
    expect(() =>
      defineSetting({ ...base, id: "uiScale", kind: { type: "boolean" }, default: true }),
    ).toThrow(/id/);
    expect(() =>
      defineSetting({ ...base, id: "kinetic.uiScale", kind: { type: "boolean" }, default: true }),
    ).toThrow(/id/);
  });

  it("refuses an owner that isn't lower case", () => {
    expect(() =>
      defineSetting({ ...base, id: "Kinetic.a.b", kind: { type: "boolean" }, default: true }),
    ).toThrow(/id/);
  });

  it("refuses a default its own kind rejects", () => {
    expect(() => defineSetting({ ...uiScale, default: 3 })).toThrow(/default/);
    expect(() =>
      defineSetting({
        ...base,
        id: "kinetic.a.b",
        kind: {
          type: "enum",
          options: [{ value: "en", title: "settings.appearance.language.title" }],
        },
        default: "de",
      }),
    ).toThrow(/default/);
  });

  it("refuses an enum option twice, or one with neither or both of a title and a name", () => {
    const withOptions = (options: unknown) => () =>
      defineSetting({
        ...base,
        id: "kinetic.a.b",
        kind: { type: "enum", options: options as { value: string; name: string }[] },
        default: "en",
      });
    expect(withOptions([{ value: "en", name: "English" }])).not.toThrow();
    expect(
      withOptions([
        { value: "en", name: "English" },
        { value: "en", name: "English" },
      ]),
    ).toThrow(/twice/);
    expect(withOptions([{ value: "en" }])).toThrow(/title key or a name/);
    expect(withOptions([{ value: "en", name: "English", title: "a.b" }])).toThrow(
      /title key or a name/,
    );
  });

  it("refuses a default its own check rejects", () => {
    expect(() => defineSetting({ ...editor, default: "code --goto" })).toThrow(/default/);
  });

  it("refuses a number kind that can't work", () => {
    const num = (kind: { min: number; max: number; step: number }) => () =>
      defineSetting({
        ...base,
        id: "kinetic.a.b",
        kind: { type: "number", ...kind },
        default: kind.min,
      });
    expect(num({ min: 0, max: 1, step: 0 })).toThrow(/step must be above 0/);
    expect(num({ min: 0, max: 1, step: -0.1 })).toThrow(/step must be above 0/);
    expect(num({ min: 0, max: 1, step: Number.NaN })).toThrow(/step must be above 0/);
    expect(num({ min: Number.NaN, max: 1, step: 0.1 })).toThrow(/min and max must be numbers/);
    expect(num({ min: 0, max: Number.POSITIVE_INFINITY, step: 1 })).toThrow(
      /min and max must be numbers/,
    );
    expect(num({ min: 2, max: 1, step: 0.1 })).toThrow(/min is above max/);
    expect(num({ min: 0, max: 1, step: 0.3 })).toThrow(/max 1 is not on a step/);
    expect(num({ min: 0.8, max: 2, step: 0.05 })).not.toThrow();
  });

  it("refuses a json kind without a schema", () => {
    expect(() =>
      // @ts-expect-error a json kind needs a schema; an extension in plain JS can still forget it
      defineSetting({ ...base, id: "kinetic.a.b", kind: { type: "json" }, default: [] }),
    ).toThrow(/schema/);
  });

  it("returns the declaration unchanged", () => {
    const def = { ...base, id: "kinetic.a.b", kind: { type: "boolean" }, default: true } as const;
    expect(defineSetting(def)).toBe(def);
  });
});

describe("resolveValue", () => {
  it("keeps a valid value", () => {
    expect(resolveValue(uiScale, 1.25, true)).toEqual({ value: 1.25, bad: false });
  });

  it("falls back to the default for a bad value, and says it was bad", () => {
    expect(resolveValue(uiScale, "big", true)).toEqual({ value: 1, bad: true });
    expect(resolveValue(uiScale, 2.5, true)).toEqual({ value: 1, bad: true });
    expect(resolveValue(uiScale, Number.NaN, true)).toEqual({ value: 1, bad: true });
    expect(resolveValue(uiScale, 0.5, true)).toEqual({ value: 1, bad: true });
  });

  it("keeps a number on its step, without float noise", () => {
    expect(resolveValue(uiScale, 1.035, true)).toEqual({ value: 1, bad: true });
    // any whole percent: v0.6's Percent field saved typed sizes such as 123%
    expect(resolveValue(uiScale, 1.23, true)).toEqual({ value: 1.23, bad: false });
    expect(resolveValue(uiScale, 1.37, true)).toEqual({ value: 1.37, bad: false });
    expect(resolveValue(uiScale, 1.15, true)).toEqual({ value: 1.15, bad: false });
    expect(resolveValue(uiScale, 0.8 + 0.05 * 7, true).bad).toBe(false);
    expect(resolveValue(uiScale, 2, true).bad).toBe(false);
    const runsKept = byId("kinetic.output.runsKept");
    expect(resolveValue(runsKept, 2.5, true)).toEqual({ value: 10, bad: true });
    expect(resolveValue(runsKept, 100, true)).toEqual({ value: 100, bad: false });
  });

  it("counts steps from min, with a tolerance relative to the step count (D19)", () => {
    const odd = defineSetting({
      ...base,
      id: "kinetic.a.odd",
      kind: { type: "number", min: 1, max: 9, step: 2 },
      default: 1,
    });
    expect(resolveValue(odd, 3, true)).toEqual({ value: 3, bad: false });
    expect(resolveValue(odd, 2, true)).toEqual({ value: 1, bad: true });
    const fine = defineSetting({
      ...base,
      id: "kinetic.a.fine",
      kind: { type: "number", min: 0, max: 1e7, step: 0.01 },
      default: 0,
    });
    const rejected = Array.from({ length: 2001 }, (_, i) => (9e8 + i) * 0.01).filter(
      (v) => resolveValue(fine, v, true).bad,
    );
    expect(rejected).toEqual([]);
    expect(resolveValue(fine, 12.345, true).bad).toBe(true);
  });

  it("rejects an off-step value in a huge range: the tolerance is float error only (M6)", () => {
    const huge = (max: number) =>
      defineSetting({
        ...base,
        id: "kinetic.a.huge",
        kind: { type: "number", min: 0, max, step: 1 },
        default: 0,
      });
    expect(resolveValue(huge(1e12), 5e11 + 0.4, true).bad).toBe(true);
    expect(resolveValue(huge(1e9), 500000000.0004, true).bad).toBe(true);
    expect(resolveValue(huge(1e12), 5e11 + 1, true).bad).toBe(false);
  });

  it("snaps a value within the tolerance onto its step", () => {
    expect(resolveValue(uiScale, 120 * 0.01, true)).toEqual({ value: 1.2, bad: false });
    expect(resolveValue(uiScale, 0.8 + 0.05 * 7, true)).toEqual({ value: 1.15, bad: false });
  });

  it("keeps unknown fields of a preset, so a newer build's data survives a write-back", () => {
    const presets = byId("kinetic.layout.presets");
    const stored = [{ name: "Review", layout: { dock: 1 }, color: "red" }];
    const { value, bad } = resolveValue(presets, stored, true);
    expect(bad).toBe(false);
    expect(JSON.parse(JSON.stringify(value))).toEqual(stored);
    expect(resolveValue(presets, [{ name: "", layout: {} }], true).bad).toBe(true);
  });

  it("uses the default for an absent value, which is not bad", () => {
    expect(resolveValue(uiScale, undefined, false)).toEqual({ value: 1, bad: false });
  });

  it("runs the check: an editor command needs {file}", () => {
    expect(resolveValue(editor, "code --goto", true)).toEqual({ value: "", bad: true });
    expect(editor.check?.("code --goto")).toBe("settings.editing.editorCommand.fileMissing");
    expect(resolveValue(editor, "", true)).toEqual({ value: "", bad: false });
    expect(resolveValue(editor, "kate --line {line} {file}", true)).toEqual({
      value: "kate --line {line} {file}",
      bad: false,
    });
  });

  it("caps a string at its maxLength", () => {
    expect(resolveValue(editor, `code {file} ${"x".repeat(400)}`, true).bad).toBe(true);
  });

  it("reads each kind", () => {
    const presets = byId("kinetic.layout.presets");
    expect(resolveValue(presets, [{ name: "Review", layout: {} }], true).bad).toBe(false);
    expect(resolveValue(presets, [{ layout: {} }], true)).toEqual({ value: [], bad: true });
    const tooMany = Array.from({ length: 51 }, (_, i) => ({ name: `P${i}`, layout: {} }));
    expect(resolveValue(presets, tooMany, true).bad).toBe(true);
    const include = byId("kinetic.output.reportIncludeOutput");
    expect(resolveValue(include, false, true)).toEqual({ value: false, bad: false });
    expect(resolveValue(include, "no", true)).toEqual({ value: true, bad: true });
    const language = byId("kinetic.appearance.language");
    expect(resolveValue(language, "en", true)).toEqual({ value: "en", bad: false });
    expect(resolveValue(language, "xx", true)).toEqual({ value: "en", bad: true });
  });
});

describe("schemaOf", () => {
  it("adds the check's key as the error message", () => {
    const r = schemaOf(editor).safeParse("code --goto");
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("settings.editing.editorCommand.fileMissing");
  });

  it("a string is measured as main stores it too: its JSON, escapes included, in UTF-8 bytes", () => {
    const def = defineSetting({
      ...base,
      id: "kinetic.a.b",
      kind: { type: "string", maxLength: 16 * 1024 },
      default: "",
    });
    expect(MAX_STRING_VALUE_BYTES).toBe(64 * 1024);
    // 16 Ki characters, each written \u0001 (6 bytes): over main's 64 KiB
    expect(schemaOf(def).safeParse("\u0001".repeat(16 * 1024)).success).toBe(false);
    // 16 Ki two-byte characters: 32 KiB, fine
    expect(schemaOf(def).safeParse("é".repeat(16 * 1024)).success).toBe(true);
  });

  it("uses the declared schema for json", () => {
    const def = defineSetting({
      ...base,
      id: "kinetic.a.b",
      kind: { type: "json" },
      default: [],
      schema: z.array(z.string()),
    });
    expect(schemaOf(def).safeParse(["a"]).success).toBe(true);
    expect(schemaOf(def).safeParse([1]).success).toBe(false);
  });
});

describe("agent access and owners", () => {
  it("is ask when omitted; the editor command is blocked", () => {
    const def = defineSetting({
      ...base,
      id: "kinetic.a.b",
      kind: { type: "boolean" },
      default: true,
    });
    expect(agentAccessOf(def)).toBe("ask");
    expect(agentAccessOf(editor)).toBe("blocked");
    expect(agentAccessOf(uiScale)).toBe("allowed");
  });

  it("reads the owner from the id", () => {
    expect(ownerOf("kinetic.appearance.uiScale")).toBe("kinetic");
    expect(ownerOf("acme-fx.particles.count")).toBe("acme-fx");
    expect(ownerOf("kinetic")).toBe("kinetic");
  });
});

describe("the core settings", () => {
  it("Automatic Update Checks is Notify or Off, and listed in the generated doc", () => {
    const def = byId("kinetic.updates.automatic");
    expect(resolveValue(def, undefined, false)).toEqual({ value: "notify", bad: false });
    expect(resolveValue(def, "off", true)).toEqual({ value: "off", bad: false });
    expect(resolveValue(def, "weekly", true)).toEqual({ value: "notify", bad: true });
    const doc = readFileSync(
      new URL("../../../../docs/generated/settings.md", import.meta.url),
      "utf8",
    );
    expect(doc).toContain("| Automatic Update Checks | `kinetic.updates.automatic` | machine |");
  });

  it("lists the Code Editor's file tab positions and default in the generated settings", () => {
    const doc = readFileSync(
      new URL("../../../../docs/generated/settings.md", import.meta.url),
      "utf8",
    );
    expect(doc).toContain("## Code Editor (App tab)");
    expect(doc).toContain(
      "| Tab Position | `kinetic.codeEditor.tabPosition` | user | one of: Top (`top`), Left (`left`) | Top (`top`) | live |",
    );
  });

  it("are the plan's table", () => {
    for (const s of CORE_SETTINGS)
      expect(s.since, s.id).toBe(
        {
          "kinetic.editing.timeFormat": "0.11.0",
          "kinetic.preview.muted": "0.74.0",
          "kinetic.appearance.paletteRows": "0.19.0",
          "kinetic.codeEditor.tabPosition": "0.29.0",
          "kinetic.preview.playRange": "0.27.0",
          "kinetic.agents.editing": "0.32.0",
          "kinetic.agents.exporting": "0.32.0",
          "kinetic.agents.outsideFiles": "0.35.0",
          "kinetic.updates.automatic": "0.55.0",
          "kinetic.startup.startWith": "0.55.0",
          "kinetic.agents.workMode": "0.55.0",
          "kinetic.assets.sort": "0.74.0",
          "kinetic.assets.unusedOnly": "0.74.0",
        }[s.id] ?? "0.7.0",
      );
    const rows = CORE_SETTINGS.map((s) => [
      s.id,
      s.scope,
      s.kind.type,
      s.default,
      s.applies,
      s.agent,
    ]);
    expect(rows).toEqual([
      ["kinetic.appearance.uiScale", "user", "number", 1, "live", "allowed"],
      ["kinetic.appearance.paletteRows", "user", "number", 8, "live", "allowed"],
      ["kinetic.appearance.language", "user", "enum", "en", "restart", "allowed"],
      ["kinetic.startup.startWith", "user", "enum", "startScreen", "live", "allowed"],
      ["kinetic.editing.editorCommand", "machine", "string", "", "live", "blocked"],
      ["kinetic.editing.timeFormat", "user", "enum", "seconds", "live", "allowed"],
      ["kinetic.codeEditor.tabPosition", "user", "enum", "top", "live", "allowed"],
      ["kinetic.layout.presets", "user", "json", [], "live", "ask"],
      ["kinetic.output.runsKept", "user", "number", 10, "restart", "ask"],
      ["kinetic.output.runSizeMb", "user", "number", 2, "restart", "allowed"],
      ["kinetic.output.reportIncludeOutput", "user", "boolean", true, "live", "ask"],
      ["kinetic.output.reportIncludeSystem", "user", "boolean", true, "live", "ask"],
      ["kinetic.preview.safeZones.showOptional", "user", "boolean", true, "live", "allowed"],
      ["kinetic.preview.safeZones.lastSet", "project-local", "json", null, "live", "allowed"],
      ["kinetic.preview.playRange", "project-local", "json", null, "live", "allowed"],
      ["kinetic.timeline.solo", "project-local", "json", [], "live", "blocked"],
      ["kinetic.assets.sort", "user", "json", "newest", "live", "blocked"],
      ["kinetic.assets.unusedOnly", "project-local", "json", false, "live", "blocked"],
      ["kinetic.preview.muted", "machine", "boolean", false, "live", "blocked"],
      ["kinetic.project.snapshotsKept", "project-local", "number", 30, "live", "ask"],
      ["kinetic.preview.scrubBar.show", "user", "boolean", false, "live", "allowed"],
      ["kinetic.agents.editing", "user", "enum", "allowed", "live", "blocked"],
      ["kinetic.agents.exporting", "user", "enum", "allowed", "live", "blocked"],
      ["kinetic.agents.outsideFiles", "user", "enum", "ask", "live", "blocked"],
      ["kinetic.agents.workMode", "user", "enum", "direct", "live", "blocked"],
      ["kinetic.updates.automatic", "machine", "enum", "notify", "live", "blocked"],
    ]);
    expect(uiScale.kind).toEqual({ type: "number", min: 0.8, max: 2, step: 0.01, unit: "%" });
    expect(byId("kinetic.output.runsKept").kind).toEqual({
      type: "number",
      min: 1,
      max: 100,
      step: 1,
    });
    expect(byId("kinetic.output.runSizeMb").kind).toEqual({
      type: "number",
      min: 1,
      max: 50,
      step: 1,
      unit: "MB",
    });
    expect(editor.kind).toEqual({ type: "string", maxLength: 400 });
  });

  it("carry search keywords", () => {
    expect(Object.fromEntries(CORE_SETTINGS.map((s) => [s.id, s.keywords]))).toEqual({
      "kinetic.appearance.uiScale": ["zoom", "scale", "text size"],
      "kinetic.appearance.paletteRows": ["command palette", "results", "rows"],
      "kinetic.appearance.language": ["locale", "translation"],
      "kinetic.startup.startWith": ["launch", "open", "last project", "recent", "reopen"],
      "kinetic.editing.editorCommand": ["code editor", "vs code", "kate"],
      "kinetic.editing.timeFormat": ["timecode", "frames", "seconds", "ruler", "units"],
      "kinetic.codeEditor.tabPosition": ["file tabs", "vertical", "horizontal"],
      "kinetic.layout.presets": undefined,
      "kinetic.output.runsKept": ["log", "history"],
      "kinetic.output.runSizeMb": ["log", "size"],
      "kinetic.output.reportIncludeOutput": ["crash report", "log"],
      "kinetic.output.reportIncludeSystem": ["crash report", "graphics", "operating system"],
      "kinetic.preview.safeZones.showOptional": ["safe zones", "hatching", "overlay"],
      "kinetic.preview.safeZones.lastSet": undefined,
      "kinetic.timeline.solo": undefined,
      "kinetic.assets.sort": undefined,
      "kinetic.assets.unusedOnly": undefined,
      "kinetic.preview.muted": ["unmute", "audio", "volume"],
      "kinetic.project.snapshotsKept": ["backup", "history", "restore"],
      "kinetic.preview.scrubBar.show": ["scrub bar", "time ruler", "timeline", "playhead"],
      "kinetic.agents.editing": ["ai", "access", "permission"],
      "kinetic.agents.exporting": ["ai", "access", "permission"],
      "kinetic.agents.outsideFiles": ["ai", "access", "permission"],
      "kinetic.agents.workMode": ["ai", "draft", "review"],
      "kinetic.updates.automatic": ["release", "notifications", "background"],
    });
  });

  it("have unique ids, each in a core section", () => {
    const ids = CORE_SETTINGS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const sections = CORE_SECTIONS.map((s) => s.id);
    for (const s of CORE_SETTINGS) expect(sections, s.id).toContain(s.section);
  });

  it("put the sections on their tabs, in order", () => {
    expect(CORE_SECTIONS.map((s) => [s.id, s.tab])).toEqual([
      ["appearance", "app"],
      ["startup", "app"],
      ["editing", "app"],
      ["codeEditor", "app"],
      ["layout", "app"],
      ["preview", "app"],
      ["agents", "app"],
      ["output", "app"],
      ["updates", "app"],
      ["video", "project"],
      ["snapshots", "project"],
    ]);
    for (const tab of ["app", "project"]) {
      const orders = CORE_SECTIONS.filter((s) => s.tab === tab).map((s) => s.order);
      expect(orders, tab).toEqual([...orders].sort((a, b) => a - b));
    }
  });

  it("name only strings keys: titles, descriptions, option titles and check messages", () => {
    const keys = [
      ...CORE_SECTIONS.map((s) => s.title),
      ...CORE_SETTINGS.flatMap((s) => [
        s.title,
        ...(s.description ? [s.description] : []),
        ...(s.kind.type === "enum"
          ? s.kind.options.flatMap((o) => (o.title === undefined ? [] : [o.title]))
          : []),
      ]),
      editor.check?.("code --goto"),
    ];
    for (const key of keys) expect(Object.hasOwn(en, key as string), String(key)).toBe(true);
  });

  it("name each language in itself, never by a strings key (no language file can rename one)", () => {
    const language = byId("kinetic.appearance.language");
    expect(language.kind).toEqual({
      type: "enum",
      options: [{ value: "en", name: "English (US)" }],
    });
    expect(Object.keys(en).filter((k) => k.startsWith("settings.appearance.language."))).toEqual([
      "settings.appearance.language.title",
    ]);
  });

  it("give the editor command exemplar E29 as its description", () => {
    expect(editor.description).toBe("settings.editing.editorCommand.description");
    expect(en["settings.editing.editorCommand.description"].text).toBe(
      "Kinetic fills in '{file}' and '{line}'.",
    );
    expect(en["settings.editing.editorCommand.fileMissing"].text).toBe(
      "Add '{file}' where the file name goes.",
    );
  });

  it("remember the safe-zone choice: a set id or null, nothing else", () => {
    const last = byId("kinetic.preview.safeZones.lastSet");
    const check = (v: unknown) => resolveValue(last, v, true);
    expect(check("reels")).toEqual({ value: "reels", bad: false });
    expect(check(null)).toEqual({ value: null, bad: false });
    expect(check(5)).toEqual({ value: null, bad: true });
    expect(check({ id: "reels" })).toEqual({ value: null, bad: true });
    expect(resolveValue(last, undefined, false)).toEqual({ value: null, bad: false });
    const optional = byId("kinetic.preview.safeZones.showOptional");
    expect(resolveValue(optional, "no", true)).toEqual({ value: true, bad: true });
    expect(optional.title).toBe("settings.preview.safeZones.showOptional.title");
    expect(en["settings.preview.safeZones.showOptional.title"].text).toBe("Show Optional Areas");
    expect(en["settings.section.preview"].text).toBe("Preview");
  });

  it("are each accepted by defineSetting", () => {
    for (const s of CORE_SETTINGS) expect(() => defineSetting(s), s.id).not.toThrow();
  });
});

describe("the setting types", () => {
  it("isKind answers each kind (D21)", () => {
    for (const def of CORE_SETTINGS)
      for (const type of ["boolean", "number", "enum", "string", "json"] as const)
        expect(isKind(def, type), `${def.id} ${type}`).toBe(def.kind.type === type);
  });

  it("let only a narrowed setting run its check", () => {
    const raw: unknown = 5;
    const def: AnySettingDef = editor;
    // @ts-expect-error raw file data can't reach a check; resolveValue parses it first
    expect(() => def.check?.(raw)).toThrow();
    if (isKind(def, "string") && def.check) expect(def.check("code")).toBeDefined();
  });

  it("narrow the default by kind", () => {
    const def: AnySettingDef = uiScale;
    if (isKind(def, "number")) {
      const n: number = def.default;
      expect(n).toBe(1);
    }
  });
});

describe("the setting-id rule", () => {
  it("is the same in the registry and in setProjectPref (packages/project has its own copy)", () => {
    const ids = [
      "kinetic.appearance.uiScale",
      "acme.a.b",
      "acme-co.a-b.C9",
      "acme.a.b.c.d",
      "acme.a",
      "Acme.a.b",
      "9acme.a.b",
      "acme..b",
      "acme.a.b.",
      "acme.a_b.c",
      "acme.a.b ",
      "__proto__",
      "",
      ...CORE_SETTINGS.map((s) => s.id),
    ];
    for (const id of ids) expect(isPrefId(id), id).toBe(isSettingId(id));
  });
});

// #132, owner: "Rows can probably be a setting bc it depends on users screen size and
// orientation, so it's a nice option. 6-14 default 8?"
describe("the Palette Rows setting (#132)", () => {
  const ROWS = "kinetic.appearance.paletteRows";
  it("defaults to 8, whole rows from 6 to 14, with its words", () => {
    const def = byId(ROWS);
    expect(def.default).toBe(8);
    expect(def.kind).toEqual({ type: "number", min: 6, max: 14, step: 1 });
    expect(def.section).toBe("appearance");
    expect(def.scope).toBe("user");
    expect(def.applies).toBe("live");
    expect(en["settings.appearance.paletteRows.title"].text).toBe("Palette Rows");
    expect(def.title).toBe("settings.appearance.paletteRows.title");
    expect(def.description).toBe("settings.appearance.paletteRows.description");
    expect(en["settings.appearance.paletteRows.description"].text).toBe(
      "How many results the command palette lists before it scrolls. A short window lists fewer.",
    );
  });
  it("rejects 5, 15 and 8.5: the default is used and the value is bad", () => {
    const def = byId(ROWS);
    for (const ok of [6, 8, 12, 14])
      expect(resolveValue(def, ok, true), String(ok)).toEqual({ value: ok, bad: false });
    for (const bad of [5, 15, 8.5, "8", null])
      expect(resolveValue(def, bad, true), String(bad)).toEqual({ value: 8, bad: true });
    expect(resolveValue(def, undefined, false)).toEqual({ value: 8, bad: false });
  });
});

describe("the time format setting (#53)", () => {
  const def = byId("kinetic.editing.timeFormat");
  it("defaults to seconds, offers seconds, timecode and frames, each with English words", () => {
    expect(def.default).toBe("seconds");
    expect(def.kind.type === "enum" && def.kind.options.map((o) => o.value)).toEqual([
      "seconds",
      "timecode",
      "frames",
    ]);
    if (def.kind.type !== "enum") return;
    for (const o of def.kind.options)
      expect(en[o.title as keyof typeof en]?.text, o.value).toBeTruthy();
    expect(en[def.title as keyof typeof en]?.text).toBe("Time Format");
  });
  it("rejects any other value: the default is used and the value is bad", () => {
    expect(resolveValue(def, "timecode", true)).toEqual({ value: "timecode", bad: false });
    for (const bad of ["minutes", "", 3, null])
      expect(resolveValue(def, bad, true), String(bad)).toEqual({ value: "seconds", bad: true });
    expect(resolveValue(def, undefined, false)).toEqual({ value: "seconds", bad: false });
  });
});
