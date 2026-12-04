/**
 * The kit's questions (`ui/look/kit/confirm.tsx`): `confirm` has no "Don't ask again", only
 * `confirmEdit` has, and only for an edit that goes through the undo history. The real dialog is
 * in `test/integration/app-settings.test.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_SECTIONS, CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { defineAskSetting, isAskSettingId } from "../../src/shared/settings/define.js";

const applyOp = vi.fn(async (..._args: unknown[]) => true);
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  applyOp: (...a: unknown[]) => applyOp(...a),
}));

import { confirm, confirmEdit } from "../../src/ui/look/kit/confirm.js";
import {
  listSettings,
  loadSettings,
  registerSetting,
  setValue,
} from "../../src/ui/settings/registry.js";

const files: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
const bridge = {
  all: vi.fn(async () => structuredClone(files)),
  set: vi.fn(async (scope: "user" | "machine", id: string, value: unknown) => {
    files[scope][id] = structuredClone(value);
  }),
  reset: vi.fn(async () => {}),
  onChanged: vi.fn(() => () => {}),
};
beforeEach(async () => {
  files.user = {};
  applyOp.mockClear();
  vi.stubGlobal("window", { kinetic: { settings: bridge, window: { setZoom: async () => {} } } });
  await loadSettings();
});
afterEach(() => vi.unstubAllGlobals());

const text = (s: string) => s as never;
const EDIT = { type: "setProjectPref", payload: { id: "kinetic.test.x", value: 1 } } as never;
const ASK = defineAskSetting({
  owner: "kinetic",
  section: "editing",
  name: "TestDelete",
  title: "settings.appearance.language.title",
  since: "0.7.0",
});

describe("confirm has no way to say 'don't ask again'", () => {
  it("askSetting is a type error on confirm", () => {
    // a type check only: never run
    const never = () =>
      confirm({
        title: text("Reset All Settings?"),
        action: text("Reset All"),
        // @ts-expect-error confirm takes no askSetting: only confirmEdit does
        askSetting: "kinetic.editing.askBeforeX",
      });
    expect(never).toBeTypeOf("function");
  });
  it("confirmEdit takes the history's own OperationCall, nothing else", () => {
    const never = () =>
      confirmEdit({
        title: text("Delete 3 clips?"),
        action: text("Delete"),
        // @ts-expect-error a plain function is not a history-recorded edit
        edit: () => {},
      });
    expect(never).toBeTypeOf("function");
  });
});

describe("confirmEdit and its askSetting", () => {
  it("defineAskSetting makes a user boolean, default true, named askBefore<Name>", () => {
    expect([ASK.id, ASK.scope, ASK.default]).toEqual([
      "kinetic.editing.askBeforeTestDelete",
      "user",
      true,
    ]);
    expect(isAskSettingId(ASK.id)).toBe(true);
    expect(isAskSettingId("kinetic.editing.editorCommand")).toBe(false);
  });
  it("while the setting is off, the edit is applied through the history and nothing is shown", async () => {
    registerSetting(ASK);
    await setValue(ASK.id, false);
    await expect(
      confirmEdit({
        title: text("Delete 3 clips?"),
        action: text("Delete"),
        edit: EDIT,
        askSetting: ASK.id,
      }),
    ).resolves.toBe(true);
    expect(applyOp).toHaveBeenCalledWith(EDIT, "you");
  });
  it("a setting that isn't a registered askBefore boolean is the caller's mistake", async () => {
    const options = { title: text("Delete?"), action: text("Delete"), edit: EDIT };
    await expect(confirmEdit({ ...options, askSetting: "kinetic.test.nothing" })).rejects.toThrow(
      /defineAskSetting/,
    );
    await expect(
      confirmEdit({ ...options, askSetting: "kinetic.appearance.uiScale" }),
    ).rejects.toThrow(/defineAskSetting/);
    expect(applyOp).not.toHaveBeenCalled();
  });
});

describe("guards", () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), "../../src");
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
    });

  /** The ids in `ids` that no source naming `confirmEdit(` mentions (by id or constant). */
  const unreferenced = (ids: string[], sources: string[]) =>
    ids.filter((id) => !sources.some((s) => s.includes("confirmEdit(") && s.includes(id)));

  it("every askBefore setting is named by a confirmEdit", () => {
    const sources = walk(src).map((f) => readFileSync(f, "utf8"));
    const ids = [...CORE_SETTINGS, ...listSettings()]
      .map((d) => d.id)
      .filter(isAskSettingId)
      .filter((id) => id !== ASK.id);
    expect(unreferenced(ids, sources)).toEqual([]);
  });
  it("the guard catches an askBefore setting nothing asks about", () => {
    expect(unreferenced(["kinetic.timeline.askBeforeDeleteClips"], ["confirmEdit({ x })"])).toEqual(
      ["kinetic.timeline.askBeforeDeleteClips"],
    );
    expect(
      unreferenced(
        ["kinetic.timeline.askBeforeDeleteClips"],
        ['confirmEdit({ askSetting: "kinetic.timeline.askBeforeDeleteClips" })'],
      ),
    ).toEqual([]);
  });
  it("no setting, section or command switches every question off at once", () => {
    const ids = [...CORE_SETTINGS.map((d) => d.id), ...CORE_SECTIONS.map((x) => x.id)];
    expect(
      ids.filter((id) => /confirm|askBefore|dontAsk|askAll/i.test(id) && !isAskSettingId(id)),
    ).toEqual([]);
    expect(CORE_SECTIONS.map((x) => x.id)).not.toContain("confirmations");
    const commands = readFileSync(join(src, "ui/commands/defaults.ts"), "utf8");
    expect(commands).not.toMatch(/id: "[^"]*(confirm|askBefore)/i);
  });
});
