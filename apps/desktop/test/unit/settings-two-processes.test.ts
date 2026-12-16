/**
 * One settings file, two Kinetic processes: the app, which keeps what it read at its start, and
 * `kinetic settings` (#104). Two `KeyedFile`s on one folder stand in for them: neither sees the
 * other's memory. The real two processes: test/integration/app-settings-cli.test.ts.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("as the session ends while another process writes: says it could not save", async () => {
    const { prefs } = await ProjectLocalPrefs.load(dir);
    const free = heldElsewhere(dir);
    try {
      void prefs.set("a.b.app", 2).catch(() => {});
      expect(prefs.flushSync()).toBe(false);
    } finally {
      free();
    }
  });
});
