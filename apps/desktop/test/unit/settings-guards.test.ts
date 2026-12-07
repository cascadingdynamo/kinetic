/**
 * Setting guards (owner's confirm-dangerous rule, Task 21 review): a change that deletes something
 * asks first through the kit's ConfirmDialog, whoever writes it, and Cancel keeps the old value
 * without reporting a failure. Snapshots Kept asks when lowered below the project's snapshots.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const confirmAsked: unknown[] = [];
let confirmAnswer = false;
vi.mock("../../src/ui/look/kit/confirm.js", () => ({
  confirm: vi.fn(async (o: unknown) => {
    confirmAsked.push(o);
    return confirmAnswer;
  }),
}));

import { CORE_SETTINGS, SNAPSHOTS_KEPT_ID } from "../../src/shared/settings/core.js";
import { defineAskSetting } from "../../src/shared/settings/define.js";
import { saveSetting } from "../../src/ui/settings/feedback.js";
import {
  checkSettingGuard,
  registerSettingGuard,
  SettingDeclined,
} from "../../src/ui/settings/guards.js";
import { loadSettings, registerSetting, setValue } from "../../src/ui/settings/registry.js";
import { registerSnapshotsKeptGuard } from "../../src/ui/settings/snapshots-kept-guard.js";
import { useStore } from "../../src/ui/store.js";

const files: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
const bridge = {
  all: vi.fn(async () => structuredClone(files)),
  set: vi.fn(async (scope: "user" | "machine", id: string, value: unknown) => {
    files[scope][id] = structuredClone(value);
  }),
  reset: vi.fn(async () => {}),
  onChanged: vi.fn(() => () => {}),
};
let snapshots = 0;

beforeEach(async () => {
  files.user = {};
  confirmAsked.length = 0;
  bridge.set.mockClear();
  vi.stubGlobal("window", {
    kinetic: {
      settings: bridge,
      window: { setZoom: async () => {} },
      project: { snapshotCount: async () => snapshots },
    },
  });
  await loadSettings();
});
afterEach(() => vi.unstubAllGlobals());

const SETTING = defineAskSetting({
  owner: "kinetic",
  section: "editing",
  name: "TestGuarded",
  title: "settings.appearance.language.title",
  since: "0.7.0",
});

describe("a setting's guard", () => {
  it("declined: nothing is written, the old value stays, and no failure is reported", async () => {
    registerSetting(SETTING);
    const off = registerSettingGuard(SETTING.id, async () => false);
    try {
      await expect(setValue(SETTING.id, false)).rejects.toBeInstanceOf(SettingDeclined);
      expect(bridge.set).not.toHaveBeenCalled();
      expect(await saveSetting(SETTING, false)).toBe(false);
      expect(useStore.getState().toasts).toEqual([]);
    } finally {
      off();
    }
    // without the guard the same write goes through
    await setValue(SETTING.id, false);
    expect(bridge.set).toHaveBeenCalledTimes(1);
  });

  it("one guard per setting", () => {
    const off = registerSettingGuard("kinetic.test.one", async () => true);
    expect(() => registerSettingGuard("kinetic.test.one", async () => true)).toThrow(/already/);
    off();
  });
});

describe("Snapshots Kept", () => {
  it("is 'ask' for agents: lowering it deletes snapshots", () => {
    expect(CORE_SETTINGS.find((d) => d.id === SNAPSHOTS_KEPT_ID)?.agent).toBe("ask");
  });

  it("lowered below the project's snapshots: asks first, naming how many go, as a danger", async () => {
    const off = registerSnapshotsKeptGuard();
    try {
      snapshots = 12;
      confirmAnswer = false;
      await expect(checkSettingGuard(SNAPSHOTS_KEPT_ID, 5)).rejects.toBeInstanceOf(SettingDeclined);
      expect(confirmAsked).toEqual([
        expect.objectContaining({
          title: "Delete old snapshots?",
          // the next snapshot is the 13th: 13 - 5 go (the count starts from count + 1)
          body: "The 8 oldest snapshots of this project are deleted with the next snapshot.",
          action: "Delete Snapshots",
          variant: "danger",
        }),
      ]);
      confirmAnswer = true;
      await expect(checkSettingGuard(SNAPSHOTS_KEPT_ID, 11)).resolves.toBeUndefined();
      expect(confirmAsked[1]).toMatchObject({
        body: "The 2 oldest snapshots of this project are deleted with the next snapshot.",
      });
    } finally {
      off();
    }
  });

  it("raised, or still holding them all: asks nothing", async () => {
    const off = registerSnapshotsKeptGuard();
    try {
      snapshots = 12;
      await checkSettingGuard(SNAPSHOTS_KEPT_ID, 12);
      await checkSettingGuard(SNAPSHOTS_KEPT_ID, 50);
      expect(confirmAsked).toEqual([]);
    } finally {
      off();
    }
  });
});
