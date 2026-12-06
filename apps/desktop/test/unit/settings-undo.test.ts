/**
 * Settings' own undo (plan Task 6): Ctrl+Z / Ctrl+Shift+Z in the Settings window undo and redo
 * the settings changed there, one control's change at a time. An undo writes `before` back (a
 * value, or nothing stored: a reset), so a project setting's undo is a new project edit and main's
 * Ctrl+Z keeps working on the one history. The list lives while the window is open.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canRedoSetting,
  canUndoSetting,
  clearSettingsUndo,
  recordSettingChange,
  redoSetting,
  setSettingWriter,
  undoSetting,
} from "../../src/ui/settings/undo.js";

const writes: string[] = [];
let off: () => void = () => {};
const fake = () => {
  off = setSettingWriter({
    set: vi.fn(async (id: string, v: unknown) => {
      writes.push(`${id}=${JSON.stringify(v)}`);
    }),
    reset: vi.fn(async (id: string) => {
      writes.push(`${id} reset`);
    }),
  });
};
afterEach(() => {
  writes.length = 0;
  clearSettingsUndo();
  off();
});

describe("Settings' undo", () => {
  it("undo writes `before` back and redo `after`, for user, machine and project settings", async () => {
    fake();
    recordSettingChange({ id: "kinetic.a.user", before: { value: 1 }, after: { value: 2 } });
    recordSettingChange({ id: "kinetic.a.machine", before: undefined, after: { value: "x" } });
    recordSettingChange({ id: "kinetic.a.project", before: { value: true }, after: undefined });
    expect(canUndoSetting()).toBe(true);
    expect(canRedoSetting()).toBe(false);
    await undoSetting();
    await undoSetting();
    await undoSetting();
    // an undo of a reset restores the old value; an undo of a first change resets
    expect(writes).toEqual([
      "kinetic.a.project=true",
      "kinetic.a.machine reset",
      "kinetic.a.user=1",
    ]);
    expect(canUndoSetting()).toBe(false);
    writes.length = 0;
    await redoSetting();
    await redoSetting();
    expect(writes).toEqual(["kinetic.a.user=2", 'kinetic.a.machine="x"']);
  });

  it("a new change after an undo drops what could be redone; nothing to undo does nothing", async () => {
    fake();
    await undoSetting();
    expect(writes).toEqual([]);
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    await undoSetting();
    expect(canRedoSetting()).toBe(true);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 3 } });
    expect(canRedoSetting()).toBe(false);
    await redoSetting();
    expect(writes).toEqual(["a=1"]);
  });

  it("a write that fails keeps the change where it was", async () => {
    off = setSettingWriter({
      set: async () => {
        throw new Error("disk");
      },
      reset: async () => {},
    });
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    await expect(undoSetting()).rejects.toThrow("disk");
    expect(canUndoSetting()).toBe(true);
    expect(canRedoSetting()).toBe(false);
  });
});
