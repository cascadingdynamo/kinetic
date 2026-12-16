import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { link as realLink, lstat as realLstat, rename as realRename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ioOf,
  KeyedFile,
  moveToFree,
  RENAME_RETRY_MS,
  reasonOf,
  renameWithRetry,
  whenBackupsWritten,
} from "../../src/main/keyed-file.js";
import {
  addRecent,
  checkPlainJson,
  clampBounds,
  SettingsService,
  SettingsStores,
} from "../../src/main/settings.js";
import { StateStore } from "../../src/main/state.js";
import { chooseAgain } from "../../src/shared/agent-access.js";
import { MAX_RECENT } from "../../src/shared/recent-projects.js";
import { coreSetting } from "../../src/shared/settings/core.js";
import { DEFAULT_STATE } from "../../src/shared/state-schema.js";
import { samePath } from "../helpers/same-path.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

/** After a repair of settings.json the user must choose again what agents may do (#103):
    agent-access-repair.test.ts. */
const CHOOSE = { key: "settings.notice.agentsChoose" };
const UNSET = chooseAgain({});

/** chmod does not stop root, and Windows has no POSIX modes. */
const noChmod = process.platform === "win32" || process.getuid?.() === 0;

const UI_SCALE = coreSetting("kinetic.appearance.uiScale", "number");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-settings-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await whenBackupsWritten();
  rmSync(dir, { recursive: true, force: true });
});

const readJson = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

describe("StateStore.load", () => {
  it("missing file → defaults, no notice", async () => {
    const r = await StateStore.load(dir);
    expect(r.notice).toBeUndefined();
    expect(r.store.get()).toEqual(DEFAULT_STATE);
  });

  it("creates the folder when it does not exist yet", async () => {
    const sub = join(dir, "a", "b");
    const r = await StateStore.load(sub);
    await r.store.update({ recent: ["/a"] });
    expect(JSON.parse(readFileSync(join(sub, "state.json"), "utf8")).recent).toEqual(["/a"]);
  });

  it("corrupt JSON → defaults, a notice, original kept as state.json.corrupt", async () => {
    writeFileSync(join(dir, "state.json"), "{ not json");
    const r = await StateStore.load(dir);
    expect(r.notice).toEqual({
      key: "settings.notice.reset",
      file: "state.json",
      kept: "state.json.corrupt",
    });
    expect(r.store.get()).toEqual(DEFAULT_STATE);
    expect(readFileSync(join(dir, "state.json.corrupt"), "utf8")).toBe("{ not json");
  });

  it("a folder reached by another spelling (a link, an 8.3 short name): the copy beside the file is named by its name", async () => {
    // Windows' temp folder is a short name (RUNNER~1) that realpath spells long; a linked folder
    // is the same class on any OS: the copy is beside the file however its folder is spelled
    mkdirSync(join(dir, "real"));
    const linked = join(dir, "linked");
    symlinkSync(join(dir, "real"), linked, "junction");
    writeFileSync(join(linked, "state.json"), "{ not json");
    const r = await StateStore.load(linked);
    expect(r.notice).toEqual({
      key: "settings.notice.reset",
      file: "state.json",
      kept: "state.json.corrupt",
    });
  });

  it.skipIf(noChmod)(
    "a state file that can't be read (permission denied) → defaults + notice, never a throw",
    async () => {
      const file = join(dir, "state.json");
      writeFileSync(file, JSON.stringify({ version: 1, recent: ["/kept"] }));
      chmodSync(file, 0o000);
      try {
        const r = await StateStore.load(dir);
        expect(r.notice).toEqual({
          key: "settings.notice.unreadable",
          reason: "permission denied",
        });
        expect(r.store.get()).toEqual(DEFAULT_STATE);
        // Changes work for this session but never overwrite the file it couldn't read.
        await r.store.update({ recent: ["/new"] });
        expect(r.store.get().recent).toEqual(["/new"]);
      } finally {
        chmodSync(file, 0o644);
      }
      expect(readJson("state.json").recent).toEqual(["/kept"]);
    },
  );

  it("a folder named state.json → defaults + notice, never a throw", async () => {
    mkdirSync(join(dir, "state.json"));
    const r = await StateStore.load(dir);
    expect(r.notice?.key).toBe("settings.notice.unreadable");
    await expect(r.store.update({ recent: ["/a"] })).resolves.toBeUndefined();
  });

  it.skipIf(noChmod)(
    "a corrupt file that can't be set aside → defaults + notice, never a throw",
    async () => {
      writeFileSync(join(dir, "state.json"), "{ not json");
      chmodSync(dir, 0o500); // writing the .bad copy fails
      try {
        const r = await StateStore.load(dir);
        expect(r.notice).toEqual({ key: "settings.notice.resetNotKept", file: "state.json" });
        await r.store.update({ recent: ["/a"] });
      } finally {
        chmodSync(dir, 0o700);
      }
      // the original is left alone: it was never backed up
      expect(readFileSync(join(dir, "state.json"), "utf8")).toBe("{ not json");
    },
  );

  it("a folder that can't be created → defaults + notice, never a throw", async () => {
    const blocker = join(dir, "file");
    writeFileSync(blocker, "x");
    const r = await StateStore.load(join(blocker, "sub"));
    expect(r.notice?.key).toBe("settings.notice.unreadable");
    await expect(r.store.update({ recent: ["/a"] })).resolves.toBeUndefined();
  });

  it("trims an oversized recent list without resetting the rest of the state", async () => {
    const recent = Array.from({ length: MAX_RECENT + 1 }, (_, i) => `/p${i}`);
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ version: 1, recent, dismissedCompactHint: true }),
    );
    const r = await StateStore.load(dir);
    expect(r.notice).toBeUndefined();
    expect(r.store.get().recent).toEqual(recent.slice(0, MAX_RECENT));
    expect(r.store.get().dismissedCompactHint).toBe(true);
  });

  it("fills missing fields with defaults", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify({ version: 1, lastProject: "/p" }));
    const r = await StateStore.load(dir);
    expect(r.store.get()).toEqual({ ...DEFAULT_STATE, lastProject: "/p" });
  });

  it("keeps unknown fields and a newer version on every write", async () => {
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ version: 2, recent: ["/a"], newerThing: { b: 2 } }),
    );
    const r = await StateStore.load(dir);
    expect(r.notice).toBeUndefined();
    await r.store.update({ recent: ["/b"] });
    expect(readJson("state.json")).toMatchObject({
      version: 2,
      recent: ["/b"],
      newerThing: { b: 2 },
    });
  });
});

describe("StateStore: one bad field costs only itself (I2)", () => {
  const good = {
    version: 1,
    window: { x: 10, y: 20, width: 900, height: 700, maximized: false },
    recent: ["/a", "/b"],
    lastProject: "/a",
    layout: { grid: 1 },
    dismissedCompactHint: true,
    extra: "kept",
  };
  const cases: [string, unknown][] = [
    ["window", { ...good.window, width: 0 }],
    ["recent", "oops"],
    ["dismissedCompactHint", "yes"],
    ["lastProject", 5],
  ];
  for (const [field, bad] of cases) {
    it(`a bad ${field} falls back alone, and stays in the file until it is written`, async () => {
      writeFileSync(join(dir, "state.json"), JSON.stringify({ ...good, [field]: bad }));
      const { store, notice } = await StateStore.load(dir);
      expect(notice).toBeUndefined();
      expect(readdirSync(dir)).not.toContain("state.json.corrupt");
      const { version: _v, extra: _e, ...known } = good;
      const expected: Record<string, unknown> = { ...known, extra: "kept" };
      if (field === "lastProject") delete expected.lastProject;
      else expected[field] = (DEFAULT_STATE as Record<string, unknown>)[field];
      expect(store.get()).toMatchObject(expected);
      // another field written: the bad raw value is still there
      const other = field === "layout" ? "recent" : "layout";
      await store.update({ [other]: other === "recent" ? ["/c"] : { grid: 2 } });
      expect(readJson("state.json")[field]).toEqual(bad);
      expect(readJson("state.json").extra).toBe("kept");
      // the field itself written: the new value replaces it
      const fresh = (DEFAULT_STATE as Record<string, unknown>)[field] ?? "/new";
      await store.update({ [field]: fresh });
      expect(readJson("state.json")[field]).toEqual(fresh);
    });
  }

  it("a top level that isn't an object is still broken: kept as .corrupt", async () => {
    writeFileSync(join(dir, "state.json"), "[1, 2]");
    const { notice } = await StateStore.load(dir);
    expect(notice).toEqual(expect.objectContaining({ key: "settings.notice.reset" }));
    expect(readdirSync(dir)).toContain("state.json.corrupt");
  });
});

describe("StateStore.update", () => {
  it("persists a patch and reloads it", async () => {
    const { store } = await StateStore.load(dir);
    await store.update({ recent: ["/a"], lastProject: "/a" });
    const again = await StateStore.load(dir);
    expect(again.store.get().recent).toEqual(["/a"]);
    expect(again.store.get().lastProject).toBe("/a");
  });

  it("clears an optional field set to undefined", async () => {
    const { store } = await StateStore.load(dir);
    await store.update({ lastProject: "/a" });
    await store.update({ lastProject: undefined });
    expect(readJson("state.json").lastProject).toBeUndefined();
  });

  it("rejects an invalid patch and leaves the state unchanged", async () => {
    const { store } = await StateStore.load(dir);
    await expect(
      store.update({ window: { width: 0, height: 10, maximized: false } }),
    ).rejects.toThrow();
    expect(store.get().window).toEqual(DEFAULT_STATE.window);
  });

  it("keeps an old safe-zone toggle as a field it doesn't know (it is a setting now)", async () => {
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ version: 1, safeZonesShowOptional: false }),
    );
    const { store } = await StateStore.load(dir);
    await store.update({ recent: ["/a"] });
    expect(readJson("state.json").safeZonesShowOptional).toBe(false);
  });

  it("writes atomically (temp then rename; a crash between leaves the old file intact)", async () => {
    const rename = vi.fn(realRename);
    const { store } = await StateStore.load(dir, { rename });
    await store.update({ recent: ["/a"] });
    const before = readFileSync(join(dir, "state.json"), "utf8");
    rename.mockClear();
    rename.mockRejectedValueOnce(new Error("crash"));
    await expect(store.update({ recent: ["/b"] })).rejects.toThrow("crash");
    expect(rename).toHaveBeenCalledTimes(1);
    const [from, to] = rename.mock.calls[0] as [string, string];
    expect(from).not.toBe(to);
    // the code writes to the real path: on Windows the temp folder's 8.3 short name is expanded
    expect(samePath(to, join(dir, "state.json"))).toBe(true);
    expect(readFileSync(join(dir, "state.json"), "utf8")).toBe(before);
    expect(store.get().recent).toEqual(["/a"]);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("a failed save is reported once (for a notice), however many saves fail", async () => {
    const rename = vi.fn().mockRejectedValue(new Error("disk full"));
    const { store } = await StateStore.load(dir, { rename });
    const failed = vi.fn();
    store.onSaveFailed = failed;
    await expect(store.update({ recent: ["/a"] })).rejects.toThrow("disk full");
    await expect(store.update({ recent: ["/b"] })).rejects.toThrow("disk full");
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("serializes concurrent updates", async () => {
    const { store } = await StateStore.load(dir);
    await Promise.all([store.update({ lastProject: "/x" }), store.update({ recent: ["/x"] })]);
    const again = await StateStore.load(dir);
    expect(again.store.get().lastProject).toBe("/x");
    expect(again.store.get().recent).toEqual(["/x"]);
  });
});

describe("KeyedFile", () => {
  it("a file saved with a UTF-8 BOM (a Windows editor) reads as written, with no notice", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      `\uFEFF${JSON.stringify({ version: 2, values: { "kinetic.appearance.uiScale": 1.25 } })}`,
    );
    const { file, notice } = await KeyedFile.load(dir, "settings.json");
    expect(notice).toBeUndefined();
    expect(file.values()).toEqual({ "kinetic.appearance.uiScale": 1.25 });
    expect(existsSync(join(dir, "settings.json.corrupt"))).toBe(false);
  });

  it("missing file → no values, no notice; a set writes version 2", async () => {
    const { file, notice } = await KeyedFile.load(dir, "settings.json");
    expect(notice).toBeUndefined();
    expect(file.values()).toEqual({});
    await file.set("kinetic.appearance.uiScale", 1.5);
    expect(readJson("settings.json")).toEqual({
      version: 2,
      values: { "kinetic.appearance.uiScale": 1.5 },
    });
  });

  it("an unknown id survives a set of another id", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "acme.x.y": { deep: [1, 2] } } }),
    );
    const { file } = await KeyedFile.load(dir, "settings.json");
    await file.set("kinetic.appearance.uiScale", 1.5);
    expect(readJson("settings.json").values).toEqual({
      "acme.x.y": { deep: [1, 2] },
      "kinetic.appearance.uiScale": 1.5,
    });
  });

  it("version 3 with an extra field → read per key, nothing reset, written back as version 3", async () => {
    const text = JSON.stringify({
      version: 3,
      profiles: ["a"],
      values: { "kinetic.appearance.uiScale": 1.25, "kinetic.new.thing": "x" },
    });
    writeFileSync(join(dir, "settings.json"), text);
    const { file, notice } = await KeyedFile.load(dir, "settings.json");
    expect(notice).toBeUndefined();
    expect(file.values()["kinetic.appearance.uiScale"]).toBe(1.25);
    expect(readdirSync(dir)).not.toContain("settings.json.corrupt");
    await file.set("kinetic.output.runsKept", 20);
    expect(readJson("settings.json")).toEqual({
      version: 3,
      profiles: ["a"],
      values: {
        "kinetic.appearance.uiScale": 1.25,
        "kinetic.new.thing": "x",
        "kinetic.output.runsKept": 20,
      },
    });
  });

  it("removes ids and applies a batch at once", async () => {
    const { file } = await KeyedFile.load(dir, "machine.json");
    await file.setMany({ "a.b.c": 1, "a.b.d": 2 });
    await file.remove("a.b.c");
    await file.setMany({ "a.b.e": 3 }, ["a.b.d"]);
    expect(readJson("machine.json")).toEqual({ version: 2, values: { "a.b.e": 3 } });
  });

  it("corrupt JSON or a wrong shape → empty, a notice, original kept as .corrupt", async () => {
    for (const text of ["{ not json", JSON.stringify({ version: 2, values: [1] }), "[]"]) {
      writeFileSync(join(dir, "settings.json"), text);
      const { file, notice } = await KeyedFile.load(dir, "settings.json");
      expect(notice).toEqual(expect.objectContaining({ key: "settings.notice.reset" }));
      expect(file.values()).toEqual({});
      expect(readFileSync(join(dir, "settings.json.corrupt"), "utf8")).toBe(text);
      // the broken file is gone, so the next start doesn't reset again (K7)
      expect(existsSync(join(dir, "settings.json"))).toBe(false);
      rmSync(join(dir, "settings.json.corrupt"));
    }
  });

  it.skipIf(noChmod)("a broken file that can't be set aside is never written (K15)", async () => {
    const path = join(dir, "settings.json");
    writeFileSync(path, "{ not json");
    chmodSync(dir, 0o500); // the .bad copy can't be written
    try {
      const { file, notice } = await KeyedFile.load(dir, "settings.json");
      expect(notice).toEqual({ key: "settings.notice.resetNotKept", file: "settings.json" });
      await file.set("a.b.c", 1);
      expect(file.values()["a.b.c"]).toBe(1);
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });

  it.skipIf(noChmod)("a file that can't be read → memory only, never written", async () => {
    const path = join(dir, "settings.json");
    writeFileSync(path, JSON.stringify({ version: 2, values: { "a.b.c": 1 } }));
    chmodSync(path, 0o000);
    try {
      const { file, notice } = await KeyedFile.load(dir, "settings.json");
      expect(notice).toEqual({ key: "settings.notice.unreadable", reason: "permission denied" });
      await file.set("a.b.c", 2);
      expect(file.values()["a.b.c"]).toBe(2);
    } finally {
      chmodSync(path, 0o644);
    }
    expect(readJson("settings.json").values["a.b.c"]).toBe(1);
  });

  it("writes atomically, reports a failed save once and keeps the old values", async () => {
    const rename = vi.fn(realRename);
    const { file } = await KeyedFile.load(dir, "settings.json", { rename });
    await file.set("a.b.c", 1);
    const failed = vi.fn();
    file.onSaveFailed = failed;
    rename.mockRejectedValue(new Error("disk full"));
    await expect(file.set("a.b.c", 2)).rejects.toThrow("disk full");
    await expect(file.set("a.b.c", 3)).rejects.toThrow("disk full");
    expect(failed).toHaveBeenCalledTimes(1);
    expect(file.values()["a.b.c"]).toBe(1);
    expect(readJson("settings.json").values["a.b.c"]).toBe(1);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("serializes concurrent sets", async () => {
    const { file } = await KeyedFile.load(dir, "settings.json");
    await Promise.all([file.set("a.b.c", 1), file.set("a.b.d", 2), file.remove("a.b.c")]);
    expect(readJson("settings.json").values).toEqual({ "a.b.d": 2 });
  });
});

describe("safe file writes", () => {
  it("keeps a .corrupt copy byte for byte, and never overwrites an earlier one (M4)", async () => {
    const first = Buffer.from([0xff, 0xfe, 0x00, 0x80]);
    writeFileSync(join(dir, "settings.json"), first);
    await KeyedFile.load(dir, "settings.json");
    writeFileSync(join(dir, "settings.json"), "{ second");
    await KeyedFile.load(dir, "settings.json");
    writeFileSync(join(dir, "settings.json"), "{ third");
    await KeyedFile.load(dir, "settings.json");
    expect(readFileSync(join(dir, "settings.json.corrupt")).equals(first)).toBe(true);
    expect(readFileSync(join(dir, "settings.json.corrupt.2"), "utf8")).toBe("{ second");
    expect(readFileSync(join(dir, "settings.json.corrupt.3"), "utf8")).toBe("{ third");
  });

  it("writes through a symlinked file to its target, keeping the link (M5)", async () => {
    mkdirSync(join(dir, "dotfiles"));
    const target = join(dir, "dotfiles", "kinetic-settings.json");
    writeFileSync(target, JSON.stringify({ version: 2, values: {} }));
    symlinkSync(target, join(dir, "settings.json"));
    const { file } = await KeyedFile.load(dir, "settings.json");
    await file.set("a.b.c", 1);
    expect(lstatSync(join(dir, "settings.json")).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(target, "utf8")).values).toEqual({ "a.b.c": 1 });
  });

  it("a corrupt symlinked file: the target is set aside, the link stays and is written through", async () => {
    mkdirSync(join(dir, "dotfiles"));
    const target = join(dir, "dotfiles", "kinetic-settings.json");
    writeFileSync(target, "{ not json");
    symlinkSync(target, join(dir, "settings.json"));
    const { file, notice } = await KeyedFile.load(dir, "settings.json");
    expect(notice).toEqual(expect.objectContaining({ key: "settings.notice.reset" }));
    expect(readFileSync(`${target}.corrupt`, "utf8")).toBe("{ not json");
    expect(lstatSync(join(dir, "settings.json")).isSymbolicLink()).toBe(true);
    await file.set("a.b.c", 1);
    expect(lstatSync(join(dir, "settings.json")).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(target, "utf8")).values).toEqual({ "a.b.c": 1 });
  });

  it.skipIf(noChmod)("keeps the file's mode (M11)", async () => {
    const path = join(dir, "machine.json");
    writeFileSync(path, JSON.stringify({ version: 2, values: {} }));
    chmodSync(path, 0o600);
    const { file } = await KeyedFile.load(dir, "machine.json");
    await file.set("a.b.c", 1);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("retries a rename that a scanner holds up (EBUSY, EPERM), then succeeds (M8)", async () => {
    const busy = (code: string) => Object.assign(new Error(code), { code });
    const rename = vi
      .fn(realRename)
      .mockRejectedValueOnce(busy("EBUSY"))
      .mockRejectedValueOnce(busy("EPERM"));
    const { file } = await KeyedFile.load(dir, "settings.json", { rename });
    await file.set("a.b.c", 1);
    expect(rename).toHaveBeenCalledTimes(3);
    expect(readJson("settings.json").values).toEqual({ "a.b.c": 1 });
  });

  it("keeps retrying a busy rename for about 2 s in all, as a Windows scanner can take (I5)", async () => {
    expect(RENAME_RETRY_MS.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1800);
    expect(RENAME_RETRY_MS.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(2500);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const busy = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      let calls = 0;
      const t = fakeTimeIo({
        rename: async () => {
          calls++;
          if (calls <= RENAME_RETRY_MS.length) throw busy;
        },
      });
      let done = false;
      void renameWithRetry(t.io, "a", "b").then(() => {
        done = true;
      });
      expect(await t.advanceUntil(() => done, 5000)).toBe(true);
      expect(calls).toBe(RENAME_RETRY_MS.length + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names common failures in plain words (M7)", () => {
    const err = (code: string) => Object.assign(new Error(code), { code });
    expect(reasonOf(err("ENOSPC"))).toBe("the disk is full");
    expect(reasonOf(err("EROFS"))).toBe("the disk is read-only");
    expect(reasonOf(err("EACCES"))).toBe("permission denied");
    expect(reasonOf(err("EPERM"))).toBe("permission denied");
  });
});

describe("SettingsStores.load", () => {
  it("gives one notice per damaged file, each naming its file (S2; copy round fix 1: M4)", async () => {
    // the reset notices name their file, so two files reset at one start are two facts: both
    // are said (one of them used to be dropped as a repeat), an identical notice still once
    writeFileSync(join(dir, "settings.json"), "{ not json");
    writeFileSync(join(dir, "machine.json"), "{ not json");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([
      expect.objectContaining({ key: "settings.notice.reset", file: "settings.json" }),
      expect.objectContaining({ key: "settings.notice.reset", file: "machine.json" }),
      CHOOSE,
    ]);
  });

  it("a fresh folder → three empty stores, no notice, no bad ids", async () => {
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([]);
    expect(r.badIds).toEqual([]);
    expect(r.user.values()).toEqual({});
    expect(r.machine.values()).toEqual({});
    expect(r.state.get()).toEqual(DEFAULT_STATE);
  });

  it("names every core setting with a bad value, with one notice for all of them", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        version: 2,
        values: { "kinetic.appearance.uiScale": 9, "kinetic.output.runsKept": "many" },
      }),
    );
    writeFileSync(
      join(dir, "machine.json"),
      JSON.stringify({ version: 2, values: { "kinetic.editing.editorCommand": "code" } }),
    );
    const r = await SettingsStores.load(dir);
    expect(r.badIds).toEqual([
      "kinetic.appearance.uiScale",
      "kinetic.editing.editorCommand",
      "kinetic.output.runsKept",
    ]);
    expect(r.notices).toEqual([{ key: "settings.notice.badValues", count: 3 }]);
  });

  it("gives each kind of problem its own notice, never glued into one (M1)", async () => {
    writeFileSync(
      join(dir, "machine.json"),
      JSON.stringify({ version: 2, values: { "kinetic.editing.editorCommand": "code" } }),
    );
    writeFileSync(join(dir, "state.json"), "[]");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([
      expect.objectContaining({ key: "settings.notice.reset" }),
      expect.objectContaining({ key: "settings.notice.badValues" }),
    ]);
  });
});

describe("SettingsService", () => {
  it("lists every stored value as stored, bad and unknown ones included", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        version: 2,
        values: { "kinetic.appearance.uiScale": 9, futureThing: { a: 1 }, "acme.a.b": true },
      }),
    );
    writeFileSync(
      join(dir, "machine.json"),
      JSON.stringify({ version: 2, values: { "kinetic.editing.editorCommand": "kate {file}" } }),
    );
    const service = new SettingsService(await SettingsStores.load(dir));
    expect(service.all()).toEqual({
      user: { "kinetic.appearance.uiScale": 9, futureThing: { a: 1 }, "acme.a.b": true },
      machine: { "kinetic.editing.editorCommand": "kate {file}" },
    });
    expect(service.value(UI_SCALE)).toBe(1);
    // a copy: changing it changes nothing stored
    (service.all().user.futureThing as { a: number }).a = 2;
    expect(service.all().user.futureThing).toEqual({ a: 1 });
  });

  it("stores exactly what was set, never a snapped or default value", async () => {
    const service = new SettingsService(await SettingsStores.load(dir));
    await service.set("user", UI_SCALE.id, 1.2000000000000002);
    expect(readJson("settings.json").values[UI_SCALE.id]).toBe(1.2000000000000002);
    expect(service.value(UI_SCALE)).toBe(1.2);
  });

  it("a set keeps unknown ids, bare v1 keys included", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { futureThing: { a: 1 }, "acme.x.y": 3 } }),
    );
    const service = new SettingsService(await SettingsStores.load(dir));
    await service.set("user", "kinetic.output.runsKept", 5);
    expect(readJson("settings.json").values).toEqual({
      futureThing: { a: 1 },
      "acme.x.y": 3,
      "kinetic.output.runsKept": 5,
    });
  });

  it("reset removes the stored value, so the default applies", async () => {
    const service = new SettingsService(await SettingsStores.load(dir));
    await service.set("machine", "kinetic.editing.editorCommand", "kate {file}");
    await service.reset("machine", "kinetic.editing.editorCommand");
    expect(readJson("machine.json").values).toEqual({});
  });

  it("reports a failed save nobody asked for once across the three files", async () => {
    const rename = vi.fn().mockRejectedValue(new Error("disk full"));
    const service = new SettingsService(await SettingsStores.load(dir, { rename }));
    const failed = vi.fn();
    service.onSaveFailed = failed;
    await expect(service.state.update({ recent: ["/a"] })).rejects.toThrow("disk full");
    await expect(service.state.update({ recent: ["/b"] })).rejects.toThrow("disk full");
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("leaves a failed set or reset to the page, which says it: no notice, so never two toasts", async () => {
    const rename = vi.fn().mockRejectedValue(new Error("disk full"));
    const service = new SettingsService(await SettingsStores.load(dir, { rename }));
    const failed = vi.fn();
    service.onSaveFailed = failed;
    await expect(service.set("user", UI_SCALE.id, 1.5)).rejects.toThrow("disk full");
    await expect(
      service.set("machine", "kinetic.editing.editorCommand", "kate {file}"),
    ).rejects.toThrow("disk full");
    await expect(service.reset("user", UI_SCALE.id)).rejects.toThrow("disk full");
    expect(failed).not.toHaveBeenCalled();
    // a write nobody asked for still gets main's one notice afterwards
    await expect(service.state.update({ recent: ["/a"] })).rejects.toThrow("disk full");
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("announces no change when the write fails", async () => {
    const rename = vi.fn().mockRejectedValue(new Error("disk full"));
    const service = new SettingsService(await SettingsStores.load(dir, { rename }));
    const changed = vi.fn();
    service.onChanged(changed);
    await expect(service.set("user", UI_SCALE.id, 1.5)).rejects.toThrow();
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("addRecent", () => {
  it("dedupes, puts newest first and drops the oldest when full", () => {
    expect(addRecent(["/a", "/b", "/c"], "/b")).toEqual(["/b", "/a", "/c"]);
    const many = Array.from({ length: MAX_RECENT }, (_, i) => `/p${i}`);
    const out = addRecent(many, "/new");
    expect(out).toEqual(["/new", ...many.slice(0, -1)]);
  });
});

describe("clampBounds", () => {
  const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  const second = { id: 2, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } };
  const win = (o: object) => ({ width: 800, height: 600, maximized: false, ...o });

  it("moves a window from a missing display fully onto the primary work area", () => {
    const b = clampBounds(win({ x: 5000, y: 300, displayId: 3 }), [primary], 1);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect((b.x ?? 0) + b.width).toBeLessThanOrEqual(1920);
    expect((b.y ?? 0) + b.height).toBeLessThanOrEqual(1080);
  });

  it("keeps a window that is fully visible", () => {
    const w = win({ x: 2000, y: 100 });
    expect(clampBounds(w, [primary, second], 1)).toEqual(w);
  });

  it("shrinks a window larger than the work area", () => {
    const b = clampBounds(win({ x: 0, y: 0, width: 4000, height: 3000 }), [primary], 1);
    expect(b.width).toBe(1920);
    expect(b.height).toBe(1080);
    expect(b.x).toBe(0);
    expect(b.y).toBe(0);
  });

  it("leaves a window with no saved position alone (size still capped)", () => {
    const b = clampBounds(win({}), [primary], 1);
    expect(b.x).toBeUndefined();
    expect(b.width).toBe(800);
  });
});

describe("KeyedFile.update (Task 11 re-review nit)", () => {
  it("a throwing fn rejects without using up the failed-save notice", async () => {
    const file = (
      await KeyedFile.load(dir, "settings.json", {
        rename: async () => {
          throw Object.assign(new Error("full"), { code: "ENOSPC" });
        },
      })
    ).file;
    const failed = vi.fn();
    file.onSaveFailed = failed;
    await expect(
      file.update(() => {
        throw new Error("bug in fn");
      }),
    ).rejects.toThrow("bug in fn");
    expect(failed).not.toHaveBeenCalled();
    await expect(file.set("a.b.c", 1)).rejects.toThrow("full");
    expect(failed).toHaveBeenCalledTimes(1);
  });
});

describe("the backup of each settings file", () => {
  const keyed = (values: Record<string, unknown>) =>
    `${JSON.stringify({ version: 2, values }, null, 2)}\n`;
  const bytes = (name: string) => readFileSync(join(dir, name));

  it("a clean load copies each file to <name>.backup, byte for byte; a missing file has none", async () => {
    writeFileSync(join(dir, "settings.json"), `﻿${keyed({ "kinetic.appearance.uiScale": 1.5 })}`);
    writeFileSync(join(dir, "state.json"), JSON.stringify({ version: 1, recent: ["/a"] }));
    await SettingsStores.load(dir);
    await whenBackupsWritten();
    expect(bytes("settings.json.backup").equals(bytes("settings.json"))).toBe(true);
    expect(bytes("state.json.backup").equals(bytes("state.json"))).toBe(true);
    expect(existsSync(join(dir, "machine.json.backup"))).toBe(false);
  });

  it("the backup is the app's own file: a symlinked .backup is replaced, its target untouched (M1)", async () => {
    const elsewhere = join(dir, "elsewhere.json");
    writeFileSync(elsewhere, "someone else's file");
    symlinkSync(elsewhere, join(dir, "settings.json.backup"));
    writeFileSync(join(dir, "settings.json"), keyed({ "kinetic.appearance.uiScale": 1.5 }));
    await SettingsStores.load(dir);
    await whenBackupsWritten();
    expect(lstatSync(join(dir, "settings.json.backup")).isSymbolicLink()).toBe(false);
    expect(bytes("settings.json.backup").equals(bytes("settings.json"))).toBe(true);
    expect(readFileSync(elsewhere, "utf8")).toBe("someone else's file");
  });

  it("a load doesn't wait for its backups; a backup that can't be written is logged (M8)", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "kinetic.appearance.uiScale": 1.5 }));
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const logged: string[] = [];
    const r = await SettingsStores.load(
      dir,
      {
        rename: async (from, to) => {
          if (to.endsWith(".backup")) {
            await held;
            throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
          }
          await realRename(from, to);
        },
      },
      (msg, data) => logged.push(`${msg} ${String(data?.file)}`),
    );
    // loaded while the backup's write is still held up
    expect(r.user.values()).toEqual({ "kinetic.appearance.uiScale": 1.5 });
    expect(existsSync(join(dir, "settings.json.backup"))).toBe(false);
    release();
    await whenBackupsWritten();
    expect(logged).toEqual([expect.stringMatching(/backup.*settings\.json\.backup/)]);
  });

  it("is refreshed only by a clean load: never by a write during the session", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "kinetic.appearance.uiScale": 1.5 }));
    const first = await SettingsStores.load(dir);
    await whenBackupsWritten();
    const before = bytes("settings.json.backup");
    await first.user.set("kinetic.appearance.uiScale", 2);
    expect(bytes("settings.json.backup").equals(before)).toBe(true);
    await SettingsStores.load(dir);
    await whenBackupsWritten();
    expect(JSON.parse(bytes("settings.json.backup").toString()).values).toEqual({
      "kinetic.appearance.uiScale": 2,
    });
  });

  it("a corrupt file with a good backup: the backup's values, written back, and its notice", async () => {
    const good = keyed({ "kinetic.appearance.uiScale": 1.5 });
    writeFileSync(join(dir, "settings.json.backup"), good);
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([{ key: "settings.notice.backupUsed" }, CHOOSE]);
    expect(r.user.values()).toEqual({ ...UNSET, "kinetic.appearance.uiScale": 1.5 });
    expect(readFileSync(join(dir, "settings.json.corrupt"), "utf8")).toBe("{ not json");
    expect(readJson("settings.json").values).toEqual(r.user.values());
    expect(readFileSync(join(dir, "settings.json.backup"), "utf8")).toBe(good);
  });

  it("a restore whose write fails: the broken file stays in place, the backup's values in memory only (M2, M5)", async () => {
    const good = keyed({ "kinetic.appearance.uiScale": 1.5 });
    writeFileSync(join(dir, "settings.json.backup"), good);
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await SettingsStores.load(dir, {
      rename: async () => {
        throw Object.assign(new Error("io"), { code: "EIO" });
      },
    });
    expect(r.notices).toEqual([{ key: "settings.notice.backupUnsaved" }, CHOOSE]);
    expect(r.user.values()).toEqual({ ...UNSET, "kinetic.appearance.uiScale": 1.5 });
    expect(r.user.isMemoryOnly).toBe(true);
    // never missing: the broken file is still there, and its copy too
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe("{ not json");
    expect(readFileSync(join(dir, "settings.json.corrupt"), "utf8")).toBe("{ not json");
    expect(readFileSync(join(dir, "settings.json.backup"), "utf8")).toBe(good);
  });

  it("state.json and machine.json fall back on their backups too", async () => {
    writeFileSync(join(dir, "state.json.backup"), JSON.stringify({ version: 1, recent: ["/b"] }));
    writeFileSync(join(dir, "state.json"), "{ nope");
    writeFileSync(
      join(dir, "machine.json.backup"),
      keyed({ "kinetic.editing.editorCommand": "code --goto {file}" }),
    );
    writeFileSync(join(dir, "machine.json"), "[1,");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([{ key: "settings.notice.backupUsed" }]);
    expect(r.state.get().recent).toEqual(["/b"]);
    expect(r.machine.values()).toEqual({ "kinetic.editing.editorCommand": "code --goto {file}" });
  });

  it("no backup: defaults and the reset notice, as before", async () => {
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([expect.objectContaining({ key: "settings.notice.reset" }), CHOOSE]);
    expect(r.user.values()).toEqual(UNSET);
  });

  it("a corrupt file never overwrites the backup, and a corrupt backup isn't used", async () => {
    writeFileSync(join(dir, "settings.json.backup"), "{ also broken");
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([expect.objectContaining({ key: "settings.notice.reset" }), CHOOSE]);
    expect(r.user.values()).toEqual(UNSET);
    expect(readFileSync(join(dir, "settings.json.backup"), "utf8")).toBe("{ also broken");
  });

  it("a project's .kinetic/prefs.json gets no backup", async () => {
    mkdirSync(join(dir, ".kinetic"));
    writeFileSync(join(dir, ".kinetic", "prefs.json"), keyed({}));
    await KeyedFile.load(
      join(dir, ".kinetic"),
      "prefs.json",
      {},
      { createDir: false, setAside: false },
    );
    expect(readdirSync(join(dir, ".kinetic"))).toEqual(["prefs.json"]);
  });
});

describe("a settings file that can't be read", () => {
  const keyed = (values: Record<string, unknown>) =>
    `${JSON.stringify({ version: 2, values }, null, 2)}\n`;
  const file = () => join(dir, "settings.json");
  const original = keyed({ "kinetic.appearance.uiScale": 1.75 });
  const good = keyed({ "kinetic.appearance.uiScale": 1.5 });
  const load = (io = {}) => KeyedFile.load(dir, "settings.json", io, { backup: true });
  /** A file nobody can read (the test runs as its owner, so the folder still allows renames). */
  const locked = (path: string, text: string) => {
    writeFileSync(path, text);
    chmodSync(path, 0o000);
  };
  afterEach(() => {
    // 755: the write lock's folder (.kinetic) has to open to be removed
    for (const f of readdirSync(dir)) chmodSync(join(dir, f), 0o755);
    chmodSync(dir, 0o755);
  });

  it("a file locked the whole time (EBUSY) is never moved: the backup's values, changes kept aside (I-B)", async () => {
    writeFileSync(join(dir, "settings.json.backup"), good);
    writeFileSync(file(), original);
    const r = await load({
      readFile: async (path: string) => {
        if (path === file()) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        return readFileSync(path);
      },
    });
    r.file.stop();
    // no notice yet (one comes if it is still locked after 30 s: settings-pending.test.ts)
    expect(r.notice).toBeUndefined();
    expect(r.file.isMemoryOnly).toBe(false);
    expect(r.file.values()).toEqual({ "kinetic.appearance.uiScale": 1.5 });
    expect(readFileSync(file(), "utf8")).toBe(original);
    expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
  }, 10_000);

  it("only a busy file is read again; permission denied is retried only on Windows (Min1)", async () => {
    writeFileSync(file(), original);
    let reads = 0;
    await load({
      readFile: async (path: string) => {
        if (path === file()) {
          reads++;
          throw Object.assign(new Error("denied"), { code: "EACCES" });
        }
        return readFileSync(path);
      },
    });
    expect(reads).toBe(process.platform === "win32" ? RENAME_RETRY_MS.length + 1 : 1);
  }, 10_000);

  /** Runs `fn` with `process.platform` reading as `platform`. */
  async function onPlatform<T>(platform: string, fn: () => Promise<T>): Promise<T> {
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: platform, configurable: true });
    try {
      return await fn();
    } finally {
      if (real) Object.defineProperty(process, "platform", real);
    }
  }
  const refusing = (code: string) => ({
    readFile: async (path: string) => {
      if (path === file()) throw Object.assign(new Error(code), { code });
      return readFileSync(path);
    },
  });

  it.each(["EPERM", "EACCES"])(
    "on Windows, %s that lasts past the retries is a lock: never moved aside (P2)",
    async (code) => {
      writeFileSync(join(dir, "settings.json.backup"), good);
      writeFileSync(file(), original);
      const r = await onPlatform("win32", () => load(refusing(code)));
      r.file.stop();
      expect(r.notice).toBeUndefined();
      expect(r.file.isMemoryOnly).toBe(false);
      expect(r.file.values()).toEqual({ "kinetic.appearance.uiScale": 1.5 });
      expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
    },
    10_000,
  );

  it.skipIf(noChmod)(
    "off Windows, permission denied is moved aside for the backup, not a lock (P2)",
    async () => {
      writeFileSync(join(dir, "settings.json.backup"), good);
      writeFileSync(file(), original);
      const r = await onPlatform("linux", () => load(refusing("EACCES")));
      expect(r.notice).toEqual({ key: "settings.notice.backupUsed" });
      expect(readdirSync(dir)).toContain("settings.json.unreadable");
    },
  );

  it("an error that doesn't pass with time (EIO) is not a lock: the backup for the session only (Min3)", async () => {
    writeFileSync(join(dir, "settings.json.backup"), good);
    writeFileSync(file(), original);
    const r = await load(refusing("EIO"));
    expect(r.notice).toEqual({ key: "settings.notice.backupUnsaved" });
    expect(r.file.isMemoryOnly).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
  });

  it("a move aside whose unlink fails leaves no stray copy (Min3)", async () => {
    writeFileSync(file(), original);
    await expect(
      moveToFree(
        ioOf(),
        file(),
        (n) => `${file()}.unreadable${n === 1 ? "" : `.${n}`}`,
        async () => {
          throw Object.assign(new Error("no"), { code: "EPERM" });
        },
      ),
    ).rejects.toThrow("no");
    expect(readdirSync(dir).sort()).toEqual(["settings.json"]);
  });

  it("a move aside where links aren't allowed never renames over a name it couldn't look at (EIO)", async () => {
    writeFileSync(file(), original);
    writeFileSync(`${file()}.unreadable`, "kept");
    const io = ioOf({
      link: async () => {
        throw Object.assign(new Error("no links"), { code: "EPERM" });
      },
      lstat: async () => {
        throw Object.assign(new Error("flaky"), { code: "EIO" });
      },
    });
    await expect(
      moveToFree(io, file(), (n) => `${file()}.unreadable${n === 1 ? "" : `.${n}`}`),
    ).rejects.toThrow("flaky");
    expect(readFileSync(`${file()}.unreadable`, "utf8")).toBe("kept");
    expect(readFileSync(file(), "utf8")).toBe(original);
  });

  it("moving the file back never renames over a name it couldn't look at (EIO) (#253)", async () => {
    writeFileSync(join(dir, "settings.json.backup"), good);
    writeFileSync(file(), original);
    // the backup's write fails, and meanwhile something takes the file's name; links aren't
    // allowed back there and a look at the name fails: the file there is kept, the moved one
    // stays aside
    let failed = false;
    const r = await onPlatform("linux", () =>
      load({
        ...refusing("EACCES"),
        rename: async (from: string, to: string) => {
          if (from.endsWith(".tmp")) {
            failed = true;
            writeFileSync(file(), "newer");
            throw Object.assign(new Error("io"), { code: "EIO" });
          }
          return realRename(from, to);
        },
        link: async (from: string, to: string) => {
          if (failed && to === file())
            throw Object.assign(new Error("no links"), { code: "EPERM" });
          return realLink(from, to);
        },
        lstat: async (path: string) => {
          if (failed && path === file()) throw Object.assign(new Error("flaky"), { code: "EIO" });
          return realLstat(path);
        },
      }),
    );
    expect(r.notice).toEqual({ key: "settings.notice.backupUnsaved" });
    expect(readFileSync(file(), "utf8")).toBe("newer");
    expect(readFileSync(`${file()}.unreadable`, "utf8")).toBe(original);
  });

  it("a read refused for a moment (a scanner, EBUSY) is tried again, and then loads", async () => {
    writeFileSync(file(), original);
    let refused = 0;
    const r = await load({
      readFile: async (path: string) => {
        if (path === file() && refused < 2) {
          refused++;
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        }
        return readFileSync(path);
      },
    });
    expect(refused).toBe(2);
    expect(r.notice).toBeUndefined();
    expect(r.file.values()).toEqual({ "kinetic.appearance.uiScale": 1.75 });
    expect(readdirSync(dir).filter((f) => f.includes("unreadable"))).toEqual([]);
  });

  it.skipIf(noChmod)(
    "still unreadable, with a good backup: set aside as .unreadable, the backup in its place, saving works",
    async () => {
      writeFileSync(join(dir, "settings.json.backup"), good);
      locked(file(), original);
      const r = await load();
      expect(r.notice).toEqual({ key: "settings.notice.backupUsed" });
      expect(r.file.isMemoryOnly).toBe(false);
      expect(r.file.values()).toEqual({ "kinetic.appearance.uiScale": 1.5 });
      expect(readFileSync(file(), "utf8")).toBe(good);
      chmodSync(join(dir, "settings.json.unreadable"), 0o644);
      expect(readFileSync(join(dir, "settings.json.unreadable"), "utf8")).toBe(original);
      await r.file.set("kinetic.appearance.uiScale", 2);
      expect(readJson("settings.json").values).toEqual({ "kinetic.appearance.uiScale": 2 });
    },
    10_000,
  );

  it.skipIf(noChmod)(
    "an earlier .unreadable is kept: the new one is numbered",
    async () => {
      writeFileSync(join(dir, "settings.json.unreadable"), "older");
      writeFileSync(join(dir, "settings.json.backup"), good);
      locked(file(), original);
      await load();
      expect(readFileSync(join(dir, "settings.json.unreadable"), "utf8")).toBe("older");
      chmodSync(join(dir, "settings.json.unreadable.2"), 0o644);
      expect(readFileSync(join(dir, "settings.json.unreadable.2"), "utf8")).toBe(original);
    },
    10_000,
  );

  it.skipIf(noChmod)(
    "a folder that can't be written: the backup's values in memory only, one notice, nothing moved",
    async () => {
      writeFileSync(join(dir, "settings.json.backup"), good);
      locked(file(), original);
      chmodSync(dir, 0o555);
      const r = await load();
      expect(r.notice).toEqual({ key: "settings.notice.backupUnsaved" });
      expect(r.file.isMemoryOnly).toBe(true);
      expect(r.file.values()).toEqual({ "kinetic.appearance.uiScale": 1.5 });
      expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
    },
    10_000,
  );

  it.skipIf(noChmod)(
    "set aside but the backup can't be written in its place: the original goes back, memory only",
    async () => {
      writeFileSync(join(dir, "settings.json.backup"), good);
      locked(file(), original);
      const r = await load({
        rename: async () => {
          throw Object.assign(new Error("io"), { code: "EIO" });
        },
      });
      expect(r.notice).toEqual({ key: "settings.notice.backupUnsaved" });
      expect(r.file.isMemoryOnly).toBe(true);
      expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
      chmodSync(file(), 0o644);
      expect(readFileSync(file(), "utf8")).toBe(original);
    },
    10_000,
  );

  it.skipIf(noChmod)(
    "no usable backup: defaults in memory, the unreadable notice, the file untouched",
    async () => {
      writeFileSync(join(dir, "settings.json.backup"), "{ broken");
      locked(file(), original);
      const r = await load();
      expect(r.notice?.key).toBe("settings.notice.unreadable");
      expect(r.file.isMemoryOnly).toBe(true);
      expect(r.file.values()).toEqual({});
      expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
    },
    10_000,
  );

  it.skipIf(noChmod)(
    "state.json does the same",
    async () => {
      writeFileSync(join(dir, "state.json.backup"), JSON.stringify({ version: 1, recent: ["/b"] }));
      locked(join(dir, "state.json"), JSON.stringify({ version: 1, recent: ["/a"] }));
      const r = await StateStore.load(dir);
      expect(r.notice).toEqual({ key: "settings.notice.backupUsed" });
      expect(r.store.get().recent).toEqual(["/b"]);
      expect(existsSync(join(dir, "state.json.unreadable"))).toBe(true);
    },
    10_000,
  );
});

describe("checkPlainJson", () => {
  it("refuses a value nested far too deep with that reason, never overflowing (#263)", () => {
    const n = 100_000;
    const deep = JSON.parse(`${'{"a":'.repeat(n)}1${"}".repeat(n)}`) as unknown;
    expect(() => checkPlainJson(deep, 1 << 30, "acme.a.b")).toThrow(
      /^acme\.a\.b: the value is nested too deep \(over 998 levels\) \(at a\.a/,
    );
    expect(() => checkPlainJson({ a: [1] }, 1024, "acme.a.b")).not.toThrow();
  });
});
