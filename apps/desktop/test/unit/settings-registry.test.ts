import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CORE_SECTIONS, CORE_SETTINGS } from "../../src/shared/settings/core.js";
import {
  agentAccessOf,
  defineSetting,
  ownerOf,
  resolveValue,
  schemaOf,
} from "../../src/shared/settings/define.js";
import type { SettingDef } from "../../src/shared/settings/types.js";
import { en } from "../../src/shared/strings/index.js";

const byId = (id: string): SettingDef =>
  CORE_SETTINGS.find((s) => s.id === id) ?? expect.fail(`no core setting ${id}`);
const uiScale = byId("kinetic.appearance.uiScale") as SettingDef<number>;
const editor = byId("kinetic.editing.editorCommand") as SettingDef<string>;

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
          options: [{ value: "en", title: "settings.appearance.language.en" }],
        },
        default: "de",
      }),
    ).toThrow(/default/);
  });

  it("refuses a default its own check rejects", () => {
    expect(() => defineSetting({ ...editor, default: "code --goto" })).toThrow(/default/);
  });

  it("refuses a json kind without a schema", () => {
    expect(() =>
      defineSetting({ ...base, id: "kinetic.a.b", kind: { type: "json" }, default: [] }),
    ).toThrow(/schema/);
  });

  it("returns the declaration unchanged", () => {
    const def = { ...base, id: "kinetic.a.b", kind: { type: "boolean" }, default: true } as const;
    expect(defineSetting<boolean>(def)).toBe(def);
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
  });
});

describe("the core settings", () => {
  it("are the plan's table", () => {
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
      ["kinetic.appearance.language", "user", "enum", "en", "restart", "allowed"],
      ["kinetic.editing.editorCommand", "machine", "string", "", "live", "blocked"],
      ["kinetic.layout.presets", "user", "json", [], "live", "ask"],
      ["kinetic.output.runsKept", "user", "number", 10, "live", "allowed"],
      ["kinetic.output.runSizeMb", "user", "number", 2, "live", "allowed"],
      ["kinetic.output.reportIncludeOutput", "user", "boolean", true, "live", "ask"],
      ["kinetic.output.reportIncludeSystem", "user", "boolean", true, "live", "ask"],
    ]);
    expect(uiScale.kind).toEqual({ type: "number", min: 0.8, max: 2, step: 0.05, unit: "%" });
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

  it("have unique ids, each in a core section", () => {
    const ids = CORE_SETTINGS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const sections = CORE_SECTIONS.map((s) => s.id);
    for (const s of CORE_SETTINGS) expect(sections, s.id).toContain(s.section);
  });

  it("put the sections on their tabs, in order", () => {
    expect(CORE_SECTIONS.map((s) => [s.id, s.tab])).toEqual([
      ["appearance", "app"],
      ["editing", "app"],
      ["layout", "app"],
      ["output", "app"],
      ["video", "project"],
    ]);
    for (const tab of ["app", "project"]) {
      const orders = CORE_SECTIONS.filter((s) => s.tab === tab).map((s) => s.order);
      expect(orders, tab).toEqual([...orders].sort((a, b) => a - b));
    }
  });

  it("name only strings keys: titles, descriptions, options and check messages", () => {
    const keys = [
      ...CORE_SECTIONS.map((s) => s.title),
      ...CORE_SETTINGS.flatMap((s) => [
        s.title,
        ...(s.description ? [s.description] : []),
        ...(s.kind.type === "enum" ? s.kind.options.map((o) => o.title) : []),
      ]),
      editor.check?.("code --goto"),
    ];
    for (const key of keys) expect(Object.hasOwn(en, key as string), String(key)).toBe(true);
  });

  it("give the editor command exemplar E29 as its description", () => {
    expect(editor.description).toBe("settings.editing.editorCommand.description");
    expect(en["settings.editing.editorCommand.description"].text).toBe(
      "Kinetic fills in '{file}' and '{line}'.",
    );
  });

  it("are each accepted by defineSetting", () => {
    for (const s of CORE_SETTINGS) expect(() => defineSetting(s), s.id).not.toThrow();
  });
});
