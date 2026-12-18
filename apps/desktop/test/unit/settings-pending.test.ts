/**
 * A settings file another program holds (locked, EBUSY) after the start's retries: the store
 * starts from the backup, keeps this session's changes in `<name>.pending`, keeps trying the real
 * file in the background and, once it reads, puts the pending changes on top of it and saves.
 * Fake timers drive the waits; the file steps are real, in a temp folder.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyedFile, whenBackupsWritten } from "../../src/main/keyed-file.js";
import { whenLockChecksDone } from "../../src/main/pending-file.js";
import { StateStore } from "../../src/main/state.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const noChmod = process.platform === "win32" || process.getuid?.() === 0;

let dir: string;
let locked: Set<string>;
beforeEach(() => {
  dir = realTempDir("kinetic-pending-");
  locked = new Set();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  // The app's last work (a lock check, the merge it starts, a delete tried again, a backup write)
  // ends on fake time, before real time comes back: switching first dropped the fake timer such
  // work waited on, so it never ended, and every later test's wait for it hung (#188). The folder
  // goes whatever happened.
  try {
    await drain(() => Promise.all([whenLockChecksDone(), whenBackupsWritten()]));
  } finally {
    vi.useRealTimers();
    if (existsSync(dir)) chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The real file steps, counted (fake time waits for them); reads refused with EBUSY while the
    file's name is in `locked`. */
const { io, advance, advanceUntil, advanceWhileHeld, hold, run, drain } = fakeTimeIo({
  readFile: async (path: string) => {
    for (const name of locked)
      if (path === join(dir, name)) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return readFileSync(path);
  },
});
const keyed = (values: Record<string, unknown>) =>
  `${JSON.stringify({ version: 2, values }, null, 2)}\n`;
const json = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

const loadUser = () => run(KeyedFile.load(dir, "settings.json", io, { backup: true }));

describe("a settings file locked at the start", () => {
  it("starts from the backup, keeps changes in .pending, then merges them once the lock clears", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1, "x.y.z": 2 }));
    writeFileSync(join(dir, "settings.json.backup"), keyed({ "a.b.c": 1 }));
    locked.add("settings.json");
    const r = await loadUser();
    expect(r.notice).toBeUndefined();
    expect(r.file.isMemoryOnly).toBe(false);
    expect(r.file.values()).toEqual({ "a.b.c": 1 });
    const notices: unknown[] = [];
    let reloaded = 0;
    r.file.onLateNotice = (n) => notices.push(n);
    r.file.onReloaded = () => reloaded++;

    await run(r.file.set("n.e.w", 3));
    expect(json("settings.json.pending")).toMatchObject({
      version: 1,
      set: { "n.e.w": 3 },
      removed: [],
    });
    expect(json("settings.json").values).toEqual({ "a.b.c": 1, "x.y.z": 2 });
    expect(json("settings.json.backup").values).toEqual({ "a.b.c": 1 });

    locked.clear();
    // the next try (1 s, 3 s, 7 s, … after the start) reads it, well before 30 s
    expect(await advanceUntil(() => reloaded > 0, 20_000)).toBe(true);
    expect(r.file.values()).toEqual({ "a.b.c": 1, "x.y.z": 2, "n.e.w": 3 });
    expect(json("settings.json").values).toEqual({ "a.b.c": 1, "x.y.z": 2, "n.e.w": 3 });
    expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
    expect(reloaded).toBe(1);
    // saving is back to normal
    await run(r.file.set("a.b.c", 9));
    expect(json("settings.json").values["a.b.c"]).toBe(9);
    await advance(40_000);
    expect(notices).toEqual([]);
  });

  // #130: the lock's retry fires while a pending write is half done (its rename held)
  it("a retry that reads the freed file while a change is being written waits for that write, then merges it", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    locked.add("settings.json");
    const r = await loadUser();
    let reloaded = 0;
    r.file.onReloaded = () => reloaded++;
    const gate = hold("rename");
    const setting = r.file.set("n.e.w", 3);
    await gate.reached;
    locked.clear();
    // the 1 s try runs now, in the middle of the write: it reads the freed file, then waits its turn
    await advanceWhileHeld(5000);
    expect(reloaded).toBe(0);
    expect(json("settings.json").values).toEqual({ "a.b.c": 1 });
    gate.release();
    await run(setting);
    expect(await advanceUntil(() => reloaded > 0, 20_000)).toBe(true);
    expect(r.file.values()).toEqual({ "a.b.c": 1, "n.e.w": 3 });
    expect(json("settings.json").values).toEqual({ "a.b.c": 1, "n.e.w": 3 });
    expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
    expect(reloaded).toBe(1);
  });

  it("still locked after 30 s: one notice, however long it stays locked", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({}));
    locked.add("settings.json");
    const r = await loadUser();
    const notices: unknown[] = [];
    r.file.onLateNotice = (n) => notices.push(n);
    await advance(70_000);
    expect(notices).toEqual([{ key: "settings.notice.locked", file: "settings.json" }]);
    r.file.stop();
  });

  it("a reset while locked removes the key once the file is free", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1, "d.e.f": 2 }));
    writeFileSync(join(dir, "settings.json.backup"), keyed({ "a.b.c": 1, "d.e.f": 2 }));
    locked.add("settings.json");
    const r = await loadUser();
    await run(r.file.remove("d.e.f"));
    expect(json("settings.json.pending")).toMatchObject({
      version: 1,
      set: {},
      removed: ["d.e.f"],
    });
    locked.clear();
    const merged = () => !existsSync(join(dir, "settings.json.pending"));
    expect(await advanceUntil(merged, 20_000)).toBe(true);
    expect(json("settings.json").values).toEqual({ "a.b.c": 1 });
  });

  it("quit while locked: the next start applies the pending changes and removes the file", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    locked.add("settings.json");
    const first = await loadUser();
    await run(first.file.set("n.e.w", 3));
    first.file.stop();
    locked.clear();
    const next = await loadUser();
    expect(next.file.values()).toEqual({ "a.b.c": 1, "n.e.w": 3 });
    expect(json("settings.json").values).toEqual({ "a.b.c": 1, "n.e.w": 3 });
    expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
  });

  it.each(["{ nope", JSON.stringify({ id: "p", set: { "a.b.c": 2 }, removed: [], fill: [] })])(
    "an unreadable pending file is kept as .pending.corrupt and never applied (%#)",
    async (bad) => {
      writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
      writeFileSync(join(dir, "settings.json.pending"), bad);
      const r = await loadUser();
      expect(r.file.values()).toEqual({ "a.b.c": 1 });
      expect(readFileSync(join(dir, "settings.json.pending.corrupt"), "utf8")).toBe(bad);
      expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
    },
  );

  it.skipIf(noChmod)(
    "a folder nothing can be written in: the backup's values in memory only, as before",
    async () => {
      writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
      writeFileSync(join(dir, "settings.json.backup"), keyed({ "a.b.c": 2 }));
      chmodSync(dir, 0o555);
      locked.add("settings.json");
      const r = await loadUser();
      expect(r.notice).toEqual({ key: "settings.notice.backupUnsaved" });
      expect(r.file.isMemoryOnly).toBe(true);
      expect(r.file.values()).toEqual({ "a.b.c": 2 });
      expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
    },
  );

  it("state.json does the same", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify({ version: 1, recent: ["/a"] }));
    locked.add("state.json");
    const r = await run(StateStore.load(dir, io));
    expect(r.notice).toBeUndefined();
    await run(r.store.update({ lastProject: "/p" }));
    expect(json("state.json.pending").set).toEqual({ lastProject: "/p" });
    locked.clear();
    expect(await advanceUntil(() => r.store.get().recent.length > 0, 20_000)).toBe(true);
    expect(r.store.get().recent).toEqual(["/a"]);
    expect(r.store.get().lastProject).toBe("/p");
    expect(json("state.json")).toMatchObject({ recent: ["/a"], lastProject: "/p" });
    expect(existsSync(join(dir, "state.json.pending"))).toBe(false);
  });
});

describe("the settings service with a locked file", () => {
  it("announces the merged values, says a long lock once to its listener, and stops on quit", async () => {
    const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
    writeFileSync(join(dir, "settings.json"), keyed({ "kinetic.appearance.uiScale": 1.5 }));
    writeFileSync(join(dir, "machine.json"), keyed({}));
    locked.add("settings.json");
    locked.add("machine.json");
    const service = new SettingsService(await run(SettingsStores.load(dir, io)));
    const changed: unknown[] = [];
    const notices: unknown[] = [];
    service.onChanged((scope, id) => changed.push([scope, id]));
    service.onNotice((n) => notices.push(n));
    await advance(35_000);
    // once, naming the first file held
    expect(notices).toEqual([{ key: "settings.notice.locked", file: "settings.json" }]);
    locked.delete("settings.json");
    // the next try (at 61 s) reads it
    expect(await advanceUntil(() => changed.length > 0, 60_000)).toBe(true);
    expect(changed).toEqual([["user", undefined]]);
    expect(service.all().user).toEqual({ "kinetic.appearance.uiScale": 1.5 });
    service.stop();
    locked.clear();
    await advance(60_000);
    // stopped: machine.json was never read again
    expect(changed).toEqual([["user", undefined]]);
    expect(notices).toHaveLength(1);
  });
});

describe("a pending file applied once, and only onto the file it was made for", () => {
  const pendingOf = () => join(dir, "settings.json.pending");
  const later = (path: string, s: number) => {
    const t = new Date(Date.now() + s * 1000);
    utimesSync(path, t, t);
  };

  it("a merge whose pending file can't be deleted is never applied again (P1)", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    locked.add("settings.json");
    let rmFails = true;
    const logged: string[] = [];
    const io2 = {
      ...io,
      rm: async (path: string) => {
        if (rmFails && path === pendingOf())
          throw Object.assign(new Error("in use"), { code: "EPERM" });
        rmSync(path, { force: true });
      },
    };
    const options = { backup: true, log: (m: string) => logged.push(m) };
    const r = await run(KeyedFile.load(dir, "settings.json", io2, options));
    await run(r.file.set("a.b.c", 2));
    locked.clear();
    const merged = () => json("settings.json").values["a.b.c"] === 2;
    expect(await advanceUntil(merged, 20_000)).toBe(true);
    await advance(5000);
    expect(existsSync(pendingOf())).toBe(true);
    expect(json("settings.json").pendingApplied).toBe(json("settings.json.pending").id);
    expect(logged).toContain("Could not delete a settings pending file");
    // a newer value after the merge is the one kept
    await run(r.file.set("a.b.c", 3));
    r.file.stop();
    rmFails = false;
    const next = await run(KeyedFile.load(dir, "settings.json", io2, options));
    expect(next.file.values()).toEqual({ "a.b.c": 3 });
    expect(json("settings.json").values).toEqual({ "a.b.c": 3 });
    expect(existsSync(pendingOf())).toBe(false);
  });

  it("the file rewritten elsewhere while locked (v0.7): the changes are set aside, not applied", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    locked.add("settings.json");
    const r = await loadUser();
    const notices: unknown[] = [];
    let reloaded = 0;
    r.file.onLateNotice = (n) => notices.push(n);
    r.file.onReloaded = () => reloaded++;
    await run(r.file.set("n.e.w", 3));
    writeFileSync(join(dir, "settings.json"), keyed({ "x.y.z": 9 }));
    later(join(dir, "settings.json"), 60);
    locked.clear();
    expect(await advanceUntil(() => reloaded > 0, 20_000)).toBe(true);
    expect(r.file.values()).toEqual({ "x.y.z": 9 });
    expect(json("settings.json").values).toEqual({ "x.y.z": 9 });
    expect(existsSync(pendingOf())).toBe(false);
    expect(json("settings.json.pending.stale").set).toEqual({ "n.e.w": 3 });
    expect(notices).toEqual([expect.objectContaining({ key: "settings.notice.pendingStale" })]);
  });

  it("the same at the next start: the pending file is set aside, with the notice", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    writeFileSync(join(dir, "settings.json.pending.stale"), "an earlier one");
    locked.add("settings.json");
    const first = await loadUser();
    await run(first.file.set("n.e.w", 3));
    first.file.stop();
    writeFileSync(join(dir, "settings.json"), keyed({ "x.y.z": 9 }));
    later(join(dir, "settings.json"), 60);
    locked.clear();
    const next = await loadUser();
    expect(next.notices).toEqual([
      {
        key: "settings.notice.pendingStale",
        file: "settings.json",
        kept: "settings.json.pending.stale.2",
      },
    ]);
    expect(next.file.values()).toEqual({ "x.y.z": 9 });
    expect(existsSync(pendingOf())).toBe(false);
    expect(readFileSync(join(dir, "settings.json.pending.stale"), "utf8")).toBe("an earlier one");
    expect(json("settings.json.pending.stale.2").set).toEqual({ "n.e.w": 3 });
  });

  it("a broken file found when the lock clears is copied to .corrupt once, however many tries (Min2)", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    locked.add("settings.json");
    let renames = 0;
    const io2 = {
      ...io,
      rename: async (from: string, to: string) => {
        if (to === join(dir, "settings.json") && renames++ < 3)
          throw Object.assign(new Error("no"), { code: "EIO" });
        renameSync(from, to);
      },
    };
    const r = await run(KeyedFile.load(dir, "settings.json", io2, { backup: true }));
    await run(r.file.set("n.e.w", 3));
    writeFileSync(join(dir, "settings.json"), "{ broken");
    locked.clear();
    const merged = () => !existsSync(pendingOf());
    expect(await advanceUntil(merged, 60_000)).toBe(true);
    expect(readdirSync(dir).filter((n) => n.includes(".corrupt"))).toEqual([
      "settings.json.corrupt",
    ]);
    expect(json("settings.json").values).toEqual({ "n.e.w": 3 });
  });
});

describe("late notices from the settings service", () => {
  it("each kind is said once a session, and both kinds are said", async () => {
    const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
    writeFileSync(join(dir, "settings.json"), keyed({}));
    writeFileSync(join(dir, "machine.json"), keyed({}));
    locked.add("settings.json");
    locked.add("machine.json");
    const service = new SettingsService(await run(SettingsStores.load(dir, io)));
    const notices: unknown[] = [];
    service.onNotice((n) => notices.push(n));
    await run(service.set("user", "kinetic.appearance.uiScale", 1.25));
    await advance(31_000);
    writeFileSync(join(dir, "settings.json"), keyed({ "x.y.z": 1 }));
    utimesSync(
      join(dir, "settings.json"),
      new Date(Date.now() + 60_000),
      new Date(Date.now() + 60_000),
    );
    locked.delete("settings.json");
    // the tries come 1, 3, 7, 15, 31, 61 s after the start, so the one that reads it may be
    // the one at 61 s: wait for it, not for a time that lands next to it
    expect(await advanceUntil(() => notices.length === 2, 60_000)).toBe(true);
    service.stop();
    expect(notices).toEqual([
      { key: "settings.notice.locked", file: "settings.json" },
      expect.objectContaining({ key: "settings.notice.pendingStale" }),
    ]);
  });
});

describe("a pending file at a start that repairs the file (P3)", () => {
  const good = keyed({ "a.b.c": 1 });
  /** First session: the file held all along, one change made, then quit. */
  async function quitWhileLocked() {
    locked.add("settings.json");
    const first = await loadUser();
    await run(first.file.set("n.e.w", 3));
    first.file.stop();
    locked.clear();
  }

  it("a corrupt file replaced by its backup: the pending changes go on top, only backupUsed said", async () => {
    writeFileSync(join(dir, "settings.json"), "{ broken");
    writeFileSync(join(dir, "settings.json.backup"), good);
    await quitWhileLocked();
    const next = await loadUser();
    expect(next.notices).toEqual([{ key: "settings.notice.backupUsed" }]);
    expect(next.file.values()).toEqual({ "a.b.c": 1, "n.e.w": 3 });
    expect(json("settings.json").values).toEqual({ "a.b.c": 1, "n.e.w": 3 });
    expect(readdirSync(dir).filter((n) => n.includes(".pending"))).toEqual([]);
  });

  it.skipIf(process.platform === "win32" || noChmod)(
    "an unreadable file moved aside for its backup: the pending changes go on top",
    async () => {
      writeFileSync(join(dir, "settings.json"), good);
      writeFileSync(join(dir, "settings.json.backup"), good);
      await quitWhileLocked();
      const denied = {
        ...io,
        readFile: async (path: string) => {
          if (path === join(dir, "settings.json"))
            throw Object.assign(new Error("denied"), { code: "EACCES" });
          return readFileSync(path);
        },
      };
      const next = await run(KeyedFile.load(dir, "settings.json", denied, { backup: true }));
      expect(next.notices).toEqual([{ key: "settings.notice.backupUsed" }]);
      expect(next.file.values()).toEqual({ "a.b.c": 1, "n.e.w": 3 });
      expect(readdirSync(dir)).toContain("settings.json.unreadable");
      expect(readdirSync(dir).filter((n) => n.includes(".pending"))).toEqual([]);
    },
  );

  it("an outside edit still sets the changes aside, and its notice joins the read's own", async () => {
    writeFileSync(join(dir, "settings.json"), good);
    await quitWhileLocked();
    writeFileSync(join(dir, "settings.json"), keyed({ "x.y.z": 9 }));
    const t = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "settings.json"), t, t);
    // the file can't be read now (no backup): the unreadable notice, and the stale one
    const failing = {
      ...io,
      readFile: async (path: string) => {
        if (path === join(dir, "settings.json"))
          throw Object.assign(new Error("io"), { code: "EIO" });
        return readFileSync(path);
      },
    };
    const next = await run(KeyedFile.load(dir, "settings.json", failing, { backup: true }));
    expect(next.notices.map((n) => n.key)).toEqual([
      "settings.notice.unreadable",
      "settings.notice.pendingStale",
    ]);
    expect(readdirSync(dir)).toContain("settings.json.pending.stale");
  });
});

// The session ends (`flushSync`, then the process is gone: the folder as it was then is copied)
// while the freed file is being joined with its pending changes.
describe("the last save while the pending changes are being joined", () => {
  it.each([
    ["settings.json", "the file is renamed"],
    ["settings.json", "the pending file is about to go"],
    ["state.json", "the file is renamed"],
    ["state.json", "the pending file is about to go"],
  ])("%s, once %s: the next start has every change", async (name, moment) => {
    const after = join(dir, "after");
    let end: (() => boolean) | undefined;
    const ended: boolean[] = [];
    const die = () => {
      if (!end) return;
      ended.push(end());
      end = undefined;
      const names = readdirSync(dir).filter((n) => n.startsWith(name));
      mkdirSync(after);
      for (const n of names) cpSync(join(dir, n), join(after, n), { preserveTimestamps: true });
    };
    const ending = {
      ...io,
      rename: async (from: string, to: string) => {
        await io.rename(from, to);
        if (to === join(dir, name) && moment.startsWith("the file")) die();
      },
      rm: async (path: string) => {
        if (path === join(dir, `${name}.pending`) && moment.startsWith("the pending")) die();
        await io.rm(path);
      },
    };
    locked.add(name);
    if (name === "settings.json") {
      writeFileSync(join(dir, name), keyed({ "a.b.old": 0 }));
      const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
      await run(file.set("a.b.one", 1));
      end = () => {
        void file.set("a.b.two", 2);
        return file.flushSync();
      };
      locked.clear();
      expect(await advanceUntil(() => ended.length > 0, 20_000)).toBe(true);
      const all = { "a.b.old": 0, "a.b.one": 1, "a.b.two": 2 };
      const next = await run(KeyedFile.load(after, name, {}, { backup: true }));
      expect(next.file.values()).toEqual(all);
      expect(next.notices).toEqual([]);
      // and if the session goes on after all, the next try joins the rest
      const joined = () => !existsSync(join(dir, `${name}.pending`));
      expect(await advanceUntil(joined, 20_000)).toBe(true);
      await run(file.whenWritten());
      expect(json(name).values).toEqual(all);
    } else {
      writeFileSync(join(dir, name), JSON.stringify({ recent: ["/a"] }));
      const { store } = await run(StateStore.load(dir, ending));
      await run(store.update({ lastProject: "/one" }));
      end = () => store.flushSync({ recent: ["/two"] });
      locked.clear();
      expect(await advanceUntil(() => ended.length > 0, 20_000)).toBe(true);
      const next = await run(StateStore.load(after));
      expect(next.store.get()).toMatchObject({ lastProject: "/one", recent: ["/two"] });
    }
    expect(ended).toEqual([true]);
  });
});
