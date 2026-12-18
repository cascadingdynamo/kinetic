/**
 * One settings file, two Kinetic processes: the app, which keeps what it read at its start, and
 * `kinetic settings` (#104). Two `KeyedFile`s on one folder stand in for them: neither sees the
 * other's memory. The real two processes: test/integration/app-settings-cli.test.ts.
 */
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { KeyedFile, whenBackupsWritten } from "../../src/main/keyed-file.js";
import { ProjectLocalPrefs } from "../../src/main/project-local.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-two-");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const read = (...path: string[]) => JSON.parse(readFileSync(join(dir, ...path), "utf8"));
const load = async (name: "settings.json" | "machine.json" = "settings.json") =>
  (await KeyedFile.load(dir, name)).file;
const put = (content: unknown) =>
  writeFileSync(join(dir, "settings.json"), JSON.stringify(content));

/** The write lock in `folder`, held by a live process that isn't this one. */
function heldElsewhere(folder: string): () => void {
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  const token = "0123456789abcdef";
  const file = join(folder, ".kinetic", "write.lock", `${token}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: other.pid, token }));
  return () => {
    other.kill();
    rmSync(dirname(file), { recursive: true, force: true });
  };
}

/** A write lock an older Kinetic left as a file: refused at once, as a live holder is after 10 s. */
function stuckLock(folder: string): () => void {
  const file = join(folder, ".kinetic", "write.lock");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: 2 ** 30, token: "0123456789abcdef" }));
  return () => rmSync(file);
}

describe("settings.json and machine.json", () => {
  it("a save keeps the value another process wrote since the file was read, both ways", async () => {
    const app = await load();
    const cli = await load();
    await cli.set("a.b.cli", 1);
    await app.set("a.b.app", 2);
    expect(read("settings.json").values).toEqual({ "a.b.cli": 1, "a.b.app": 2 });
    expect(app.values()).toEqual({ "a.b.cli": 1, "a.b.app": 2 });
    await cli.remove("a.b.cli");
    expect(read("settings.json").values).toEqual({ "a.b.app": 2 });
    await app.set("a.b.app", 3);
    expect(read("settings.json").values).toEqual({ "a.b.app": 3 });
  });

  it("twenty writers at once: every value lands", async () => {
    const files = await Promise.all(Array.from({ length: 20 }, () => load()));
    await Promise.all(files.map((f, i) => f.set(`a.b.w${i}`, i)));
    expect(Object.keys(read("settings.json").values)).toHaveLength(20);
  });

  it("keeps a newer version and fields it doesn't know, written after the file was read", async () => {
    const app = await load();
    put({ version: 3, values: { futureThing: [1] }, extra: { deep: true } });
    await app.set("a.b.app", 2);
    expect(read("settings.json")).toEqual({
      version: 3,
      values: { futureThing: [1], "a.b.app": 2 },
      extra: { deep: true },
    });
  });

  it("an update works on the values as they are on the disk", async () => {
    const app = await load();
    await (await load()).set("a.b.n", 5);
    await app.update((v) => ({ patch: { "a.b.n": (v["a.b.n"] as number) + 1 }, result: 0 }));
    expect(read("settings.json").values).toEqual({ "a.b.n": 6 });
  });

  it("the last save as the session ends keeps another process's value too", async () => {
    const app = await load();
    await (await load()).set("a.b.cli", 1);
    void app.set("a.b.app", 2);
    expect(app.flushSync()).toBe(true);
    expect(read("settings.json").values).toEqual({ "a.b.cli": 1, "a.b.app": 2 });
  });

  it("as the session ends while another process writes: the change waits beside the file", async () => {
    const stores = await SettingsStores.load(dir);
    const free = heldElsewhere(dir);
    try {
      void stores.user.set("a.b.app", 2).catch(() => {});
      expect(stores.user.flushSync()).toBe(true);
      expect(existsSync(join(dir, "settings.json"))).toBe(false);
      expect(read("settings.json.pending").set).toEqual({ "a.b.app": 2 });
    } finally {
      stores.user.stop();
      free();
    }
    const next = await SettingsStores.load(dir);
    expect(next.user.values()).toEqual({ "a.b.app": 2 });
  });

  it("a pending file that can't be saved at the start: its changes outlive the next save", async () => {
    put({ version: 2, values: { "a.b.old": 1 } });
    const pending = { version: 1, id: "p1", set: { "a.b.kept": 2 }, removed: [] };
    writeFileSync(join(dir, "settings.json.pending"), JSON.stringify(pending));
    let full = true;
    const rename = async (from: string, to: string) => {
      if (full) throw Object.assign(new Error("full"), { code: "ENOSPC" });
      renameSync(from, to);
    };
    const { file } = await KeyedFile.load(dir, "settings.json", { rename }, { backup: true });
    full = false;
    await file.set("a.b.app", 3);
    expect(file.values()).toEqual({ "a.b.old": 1, "a.b.kept": 2, "a.b.app": 3 });
    file.stop();
    await whenBackupsWritten();
    const next = await KeyedFile.load(dir, "settings.json", {}, { backup: true });
    expect(next.notices).toEqual([]);
    expect(next.file.values()).toEqual({ "a.b.old": 1, "a.b.kept": 2, "a.b.app": 3 });
    await whenBackupsWritten();
  });

  /** Renames that take 100 ms each, as on a slow disk, with the files written in order. */
  function slowDisk() {
    const saved: string[] = [];
    const rename = async (from: string, to: string) => {
      await new Promise((r) => setTimeout(r, 100));
      renameSync(from, to);
      saved.push(basename(to));
    };
    return { saved, rename };
  }

  it("a save of one waits for at most the write under way and the next of the other", async () => {
    const { saved, rename } = slowDisk();
    const { file: user } = await KeyedFile.load(dir, "settings.json", { rename });
    const { file: machine } = await KeyedFile.load(dir, "machine.json", { rename });
    let done = false;
    const burst = (async () => {
      for (let i = 0; !done; i++) await user.set("a.b.n", i);
    })();
    await user.set("a.b.first", 1);
    const before = saved.length;
    await machine.set("a.b.m", 1);
    expect(saved.indexOf("machine.json") - before).toBeLessThanOrEqual(2);
    done = true;
    await burst;
  });

  it("a lock another process never gives back: the change waits beside the file, then joins it", async () => {
    const locked: boolean[] = [];
    const rename = async (from: string, to: string) => {
      if (to.endsWith("settings.json")) locked.push(existsSync(join(dir, ".kinetic/write.lock")));
      renameSync(from, to);
    };
    const stores = await SettingsStores.load(dir, { rename });
    const free = stuckLock(dir);
    await stores.user.set("a.b.app", 2);
    expect(stores.user.values()).toEqual({ "a.b.app": 2 });
    expect(read("settings.json.pending").set).toEqual({ "a.b.app": 2 });
    expect(existsSync(join(dir, "settings.json"))).toBe(false);
    const joined = new Promise<void>((r) => {
      stores.user.onReloaded = r;
    });
    free();
    await joined;
    expect(locked).toEqual([true]); // the merge holds the lock too
    expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
    expect(read("settings.json").values).toEqual({ "a.b.app": 2 });
    await stores.user.set("a.b.app", 3);
    expect(read("settings.json").values).toEqual({ "a.b.app": 3 });
  });

  it("a save tells the listeners of the values it found", async () => {
    const app = await load();
    const heard = vi.fn();
    app.onReloaded = heard;
    await app.set("a.b.app", 1);
    expect(heard).not.toHaveBeenCalled();
    await (await load()).set("a.b.cli", 1);
    await app.set("a.b.app", 2);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("the start moves a state field to its setting under the write lock", async () => {
    put({ version: 2, values: {} });
    writeFileSync(join(dir, "state.json"), JSON.stringify({ safeZonesShowOptional: true }));
    const locked: boolean[] = [];
    const rename = async (from: string, to: string) => {
      if (to.endsWith("settings.json")) locked.push(existsSync(join(dir, ".kinetic/write.lock")));
      renameSync(from, to);
    };
    await SettingsStores.load(dir, { rename });
    await whenBackupsWritten();
    expect(locked).toEqual([true]);
  });

  it("a file deleted while the app is open, then made by another process: both keep their values", async () => {
    const app = await load();
    await app.setMany({ "a.b.app": 1, "a.b.both": 1 });
    rmSync(join(dir, "settings.json"));
    await app.refresh(); // the watch heard it
    expect(app.values()).toEqual({ "a.b.app": 1, "a.b.both": 1 });
    const cli = await load();
    await cli.setMany({ "a.b.cli": 2, "a.b.both": 2 });
    await app.refresh();
    await app.whenWritten();
    const all = { "a.b.app": 1, "a.b.both": 2, "a.b.cli": 2 };
    expect(app.values()).toEqual(all);
    expect(read("settings.json").values).toEqual(all);
    // and it is an ordinary file again: what another process removes is gone
    await (await load()).remove("a.b.app");
    await app.refresh();
    expect(app.values()).toEqual({ "a.b.both": 2, "a.b.cli": 2 });
  });

  it("a reset queued during refresh survives the merge with a recreated file", async () => {
    const app = await load();
    await app.setMany({ "a.b.reset": 1, "a.b.keep": 1, "a.b.both": 1 });
    rmSync(join(dir, "settings.json"));
    await app.refresh();
    await (await load()).setMany({ "a.b.cli": 2, "a.b.both": 2 });
    await Promise.all([app.refresh(), app.remove("a.b.reset")]);
    await app.whenWritten();
    const expected = { "a.b.keep": 1, "a.b.cli": 2, "a.b.both": 2 };
    expect(read("settings.json").values).toEqual(expected);
    expect(app.values()).toEqual(expected);
  });

  it("a reset by another writer between the refresh and the merge stays reset", async () => {
    const app = await load();
    await app.setMany({ "a.b.keep": 1, "a.b.both": 1 });
    rmSync(join(dir, "settings.json"));
    await app.refresh();
    put({ version: 2, values: { "a.b.cli": 2, "a.b.both": 2 } });
    app.onReloaded = () => {
      app.onReloaded = undefined;
      put({ version: 2, values: { "a.b.new": 3 } });
    };
    await app.refresh();
    await app.whenWritten();
    const expected = { "a.b.keep": 1, "a.b.new": 3 };
    expect(read("settings.json").values).toEqual(expected);
    expect(app.values()).toEqual(expected);
  });

  it("an empty replacement still gets the values held by the app", async () => {
    const app = await load();
    await app.set("a.b.keep", 1);
    const heard = vi.fn();
    app.onReloaded = heard;
    for (let i = 0; i < 2; i++) {
      rmSync(join(dir, "settings.json"));
      await app.refresh();
      await app.refresh();
      expect(existsSync(join(dir, "settings.json"))).toBe(false);
      put({ version: 2, values: {} });
      await app.refresh();
      await app.whenWritten();
      expect(read("settings.json").values).toEqual({ "a.b.keep": 1 });
    }
    expect(heard).not.toHaveBeenCalled();
  });

  it.each(["restart", "watch", "last save"] as const)(
    "a blocked merge keeps newer disk values and explicit edits on %s",
    async (resume) => {
      const { file } = await KeyedFile.load(dir, "settings.json", {}, { backup: true });
      await file.setMany({ keep: 11, changes: 22, edited: 1, reset: 1 });
      rmSync(join(dir, "settings.json"));
      await file.refresh();
      put({ version: 2, values: {} });
      const free = stuckLock(dir);
      try {
        if (resume === "last save") {
          // The session ends after the automatic write is queued, before it runs.
          const refreshing = file.refresh();
          const editing = file.setMany({ edited: 2 }, ["reset"]);
          await refreshing;
          expect(file.flushSync()).toBe(true);
          expect(read("settings.json.pending")).toMatchObject({
            fill: { keep: 11, changes: 22 },
            set: { edited: 2 },
            removed: ["reset"],
          });
          await editing;
        } else {
          await file.refresh();
          await file.whenWritten();
          await file.setMany({ edited: 2 }, ["reset"]);
        }
        // The writer that held the lock finishes after the app wrote its pending changes.
        put({ version: 2, values: { changes: 33, edited: 3, reset: 4 } });
        const expected = { keep: 11, changes: 33, edited: 2 };
        expect(await storedUserSettings(dir)).toEqual({ values: expected });
        if (resume !== "watch") {
          file.stop();
          free();
          const next = await KeyedFile.load(dir, "settings.json", {}, { backup: true });
          await whenBackupsWritten();
          expect(next.file.values()).toEqual(expected);
        } else {
          const joined = new Promise<void>((resolve) => {
            file.onReloaded = resolve;
          });
          free();
          await joined;
          expect(file.values()).toEqual(expected);
        }
        expect(read("settings.json").values).toEqual(expected);
        expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
      } finally {
        file.stop();
      }
    },
  );

  it("a blocked merge keeps only the app's missing values and reset in the pending file", async () => {
    const { file } = await KeyedFile.load(dir, "settings.json", {}, { backup: true });
    await file.setMany({ "a.b.keep": 1, "a.b.reset": 1 });
    rmSync(join(dir, "settings.json"));
    await file.refresh();
    put({ version: 2, values: { "a.b.cli": 2 } });
    const free = stuckLock(dir);
    try {
      await Promise.all([file.refresh(), file.remove("a.b.reset")]);
      await file.whenWritten();
      expect(read("settings.json.pending")).toMatchObject({
        fill: { "a.b.keep": 1 },
        removed: ["a.b.reset"],
      });
    } finally {
      file.stop();
      free();
    }
    await (await load()).remove("a.b.cli");
    const next = await KeyedFile.load(dir, "settings.json", {}, { backup: true });
    await whenBackupsWritten();
    expect(next.file.values()).toEqual({ "a.b.keep": 1 });
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a lock that can't be made: the save fails with the disk's own error",
    async () => {
      const app = await load();
      await app.set("a.b.app", 1);
      const folder = join(dir, ".kinetic");
      chmodSync(folder, 0o500);
      try {
        await expect(app.set("a.b.app", 2)).rejects.toMatchObject({ code: "EACCES" });
      } finally {
        chmodSync(folder, 0o700);
      }
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a file that may no longer be written is never written over: the save is refused (#78)",
    async () => {
      const app = await load();
      await app.set("a.b.app", 1);
      for (const mode of [0, 0o444]) {
        chmodSync(join(dir, "settings.json"), mode);
        await expect(app.set("a.b.more", 2)).rejects.toMatchObject({ code: "EACCES" });
        chmodSync(join(dir, "settings.json"), 0o600);
        expect(read("settings.json").values).toEqual({ "a.b.app": 1 });
      }
    },
  );

  it("refresh takes another process's values and tells the service's listeners once", async () => {
    const service = new SettingsService(await SettingsStores.load(dir));
    const heard = vi.fn();
    service.onChanged(heard);
    await service.refresh();
    expect(heard).not.toHaveBeenCalled();
    await (await load()).set("kinetic.appearance.uiScale", 1.5);
    await service.refresh();
    await service.refresh();
    expect(heard.mock.calls).toEqual([["user"]]);
    expect(service.all().user).toEqual({ "kinetic.appearance.uiScale": 1.5 });
  });
});

describe("a project's .kinetic/prefs.json", () => {
  it("a save keeps the value another process wrote since the project was opened", async () => {
    const { prefs: app } = await ProjectLocalPrefs.load(dir);
    const { prefs: cli } = await ProjectLocalPrefs.load(dir);
    await cli.set("a.b.cli", 1);
    await app.set("a.b.app", 2);
    expect(read(".kinetic", "prefs.json").values).toEqual({ "a.b.cli": 1, "a.b.app": 2 });
  });

  it("two processes writing at once: both values land", async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => ProjectLocalPrefs.load(dir)));
    await Promise.all(all.map(({ prefs }, i) => prefs.set(`a.b.w${i}`, i)));
    expect(Object.keys(read(".kinetic", "prefs.json").values)).toHaveLength(10);
  });

  it("as the session ends while another process holds the lock: saved without it, its values kept", async () => {
    const { prefs } = await ProjectLocalPrefs.load(dir);
    const { prefs: cli } = await ProjectLocalPrefs.load(dir);
    await cli.set("a.b.cli", 1);
    const free = heldElsewhere(dir);
    try {
      void prefs.set("a.b.app", 2).catch(() => {});
      expect(prefs.flushSync()).toBe(true);
      expect(read(".kinetic", "prefs.json").values).toEqual({ "a.b.cli": 1, "a.b.app": 2 });
    } finally {
      free();
    }
  });
});
