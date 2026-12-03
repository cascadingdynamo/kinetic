/**
 * A settings file another program holds (locked, EBUSY) after the start's retries: the store
 * starts from the backup, keeps this session's changes in `<name>.pending`, keeps trying the real
 * file in the background and, once it reads, puts the pending changes on top of it and saves.
 * Fake timers drive the waits; the file steps are real, in a temp folder.
 */
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { KeyedFile, whenBackupsWritten } from "../../src/main/keyed-file.js";
import { whenLockChecksDone } from "../../src/main/pending-file.js";
import { StateStore } from "../../src/main/state.js";

const noChmod = process.platform === "win32" || process.getuid?.() === 0;

let dir: string;
let locked: Set<string>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-pending-"));
  locked = new Set();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  await whenLockChecksDone();
  await whenBackupsWritten();
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

/** File steps under way on the real disk (through `io`): fake time waits for them. */
let ioBusy = 0;
const counted =
  <A extends unknown[], R>(f: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    ioBusy++;
    try {
      return await f(...args);
    } finally {
      ioBusy--;
    }
  };

/** The real file steps, counted; reads refused with EBUSY while the file's name is in `locked`. */
const io = {
  readFile: counted(async (path: string) => {
    for (const name of locked)
      if (path === join(dir, name)) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return readFileSync(path);
  }),
  writeFile: counted(REAL_IO.writeFile),
  rename: counted(REAL_IO.rename),
  rm: counted(REAL_IO.rm),
};
const keyed = (values: Record<string, unknown>) =>
  `${JSON.stringify({ version: 2, values }, null, 2)}\n`;
const json = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const realTick = () => new Promise<void>((r) => setImmediate(r));

/** Real time a step waits at most for file work (a hung step fails the test, not this loop). */
const STEP_WAIT_MS = 10_000;

/**
 * Lets real file steps finish before fake time moves on. A try to read a locked file, and the
 * save it starts, run on the real disk, which can be slow (Windows: a flush, a scanner on a new
 * file); moving fake time on meanwhile would run out a test's budget of fake time before the disk
 * is done (Windows CI saw it). So it waits while a step through `io` is under way, never on a
 * fake timer (a delete or rename tried again waits on one, which only moving the clock ends).
 */
async function settle() {
  const start = Date.now();
  for (let i = 0; i < 20; i++) await realTick();
  while (ioBusy > 0 && Date.now() - start < STEP_WAIT_MS) await realTick();
  for (let i = 0; i < 20; i++) await realTick();
}

/** Moves fake time on by `ms`, in small steps. */
async function advance(ms: number) {
  for (let t = 0; t < ms; t += 100) {
    await vi.advanceTimersByTimeAsync(100);
    await settle();
  }
}

/** Moves fake time on, in small steps, until `done()` (at most `ms`); false if it never was. */
async function advanceUntil(done: () => boolean, ms: number): Promise<boolean> {
  for (let t = 0; t < ms && !done(); t += 100) {
    await vi.advanceTimersByTimeAsync(100);
    await settle();
  }
  return done();
}

/**
 * Runs `p` to its end, moving fake time on (for the start's read retries) only between its file
 * steps (`settle`): moving it while a slow disk (Windows) is still writing would make the
 * background tries' schedule depend on the disk's speed.
 */
async function run<T>(p: Promise<T>): Promise<T> {
  let done = false;
  void p.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  for (let t = 0; t < 10_000; t += 50) {
    await settle();
    if (done) break;
    await vi.advanceTimersByTimeAsync(50);
  }
  return p;
}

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

  it("still locked after 30 s: one notice, however long it stays locked", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({}));
    locked.add("settings.json");
    const r = await loadUser();
    const notices: unknown[] = [];
    r.file.onLateNotice = (n) => notices.push(n);
    await advance(70_000);
    expect(notices).toEqual([{ key: "settings.notice.locked" }]);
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

  it("a pending file that can't be read is kept as .pending.corrupt and never applied", async () => {
    writeFileSync(join(dir, "settings.json"), keyed({ "a.b.c": 1 }));
    writeFileSync(join(dir, "settings.json.pending"), "{ nope");
    const r = await loadUser();
    expect(r.file.values()).toEqual({ "a.b.c": 1 });
    expect(readFileSync(join(dir, "settings.json.pending.corrupt"), "utf8")).toBe("{ nope");
    expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
  });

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
    expect(notices).toEqual([{ key: "settings.notice.locked" }]);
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
    expect(notices).toEqual([{ key: "settings.notice.pendingStale" }]);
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
    expect(next.notices).toEqual([{ key: "settings.notice.pendingStale" }]);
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
      { key: "settings.notice.locked" },
      { key: "settings.notice.pendingStale" },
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
