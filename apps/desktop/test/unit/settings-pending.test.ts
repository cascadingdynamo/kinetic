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
import { importSettings, restoreSettings } from "../../src/main/settings-transfer.js";
import { StateStore } from "../../src/main/state.js";
import { chooseAgain } from "../../src/shared/agent-access.js";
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
  it("a final save before dispatch retires the edits it wrote", async () => {
    const { file } = await loadUser();
    const { store } = await run(StateStore.load(dir, io));
    const increment = file.update((v) => ({
      patch: { count: Number(v.count ?? 0) + 1 },
      result: v.count,
    }));
    const change = store.update(({ recent }) => ({ recent: ["/one", ...recent] }));
    expect(file.flushSync()).toBe(true);
    expect(store.flushSync()).toBe(true);
    await run(Promise.all([change, file.whenWritten(), store.whenWritten()]));
    expect(await increment).toBeUndefined();
    expect(json("settings.json").values).toEqual({ count: 1 });
    expect(json("state.json").recent).toEqual(["/one"]);
  });

  it("a held direct state save cannot replace a later window size on cancelled shutdown", async () => {
    const { store } = await run(StateStore.load(dir, io));
    const size = (width: number) => ({ window: { width, height: 600, maximized: false } });
    const gate = hold("rename");
    const first = store.update(size(420));
    await gate.reached;
    const next = store.update(size(800));
    const saved = store.flushSync(size(1600));
    gate.release();
    await run(Promise.all([first, next]));
    expect(saved).toBe(true);
    expect((await run(StateStore.load(dir, io))).store.get()).toMatchObject(size(1600));
  });

  it("a held direct settings save keeps the final choice when shutdown is cancelled", async () => {
    const { file } = await loadUser();
    const gate = hold("rename");
    const first = file.set("width", 420);
    await gate.reached;
    const next = file.set("width", 800);
    const saved = file.flushSync([() => ({ patch: { width: 1600 } })]);
    gate.release();
    await run(Promise.all([first, next, file.whenWritten()]));
    const current = file.values().width;
    file.stop();
    expect(saved).toBe(true);
    expect([(await loadUser()).file.values().width, current]).toEqual([1600, 1600]);
  });

  it("does not replay an increment already renamed when a last save starts", async () => {
    const name = "settings.json";
    const ending = {
      ...io,
      rename: async (from: string, to: string) => {
        await io.rename(from, to);
        if (to === join(dir, name)) saved.push(file.flushSync());
      },
    };
    const saved: boolean[] = [];
    const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
    const before = await run(
      file.update((v) => ({ patch: { count: Number(v.count ?? 0) + 1 }, result: v.count })),
    );
    expect(saved).toEqual([true]);
    expect(before).toBeUndefined();
    expect(json(name).values).toEqual({ count: 1 });
  });

  it.each([
    ["settings.json", "held"],
    ["machine.json", "held"],
    ["settings.json", "queued"],
    ["machine.json", "queued"],
    ["settings.json", "failed flush"],
    ["settings.json", "superseded"],
    ["machine.json", "superseded"],
  ] as const)("%s takes a newer outside save after a rename (%s)", async (name, variant) => {
    const path = join(dir, name);
    const editing = "kinetic.agents.editing";
    const superseded = variant === "superseded";
    const allow = superseded && name === "settings.json";
    const failed = variant === "failed flush";
    writeFileSync(path, keyed({ other: 0 }));
    const landed = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const ending = {
      ...io,
      rename: async (from: string, to: string) => {
        await io.rename(from, to);
        if (to !== path) return;
        landed.resolve();
        await gate.promise;
      },
    };
    const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
    const first = superseded
      ? file.setMany({ held: true, ...(allow ? { [editing]: "allowed" } : {}) })
      : file.set("held", true);
    await landed.promise;
    const outside = {
      version: 3,
      values: {
        ...json(name).values,
        other: 42,
        ...(superseded ? { held: false } : {}),
        ...(allow ? { [editing]: "blocked" } : {}),
      },
      future: { extra: 1 },
    };
    writeFileSync(path, JSON.stringify(outside));
    const later =
      variant === "queued" || failed
        ? file.update((v) => ({
            patch: { later: Number(v.later ?? 0) + 1, held: false },
            result: v.other,
          }))
        : undefined;
    const saved = file.flushSync(failed ? [() => ({ patch: { invalid: BigInt(1) } })] : []);
    const repeated = saved && file.flushSync();
    const atEnd = json(name);
    gate.resolve();
    const [, before] = await run(Promise.all([first, later, file.whenWritten()]));
    const expected = {
      ...outside,
      values: { ...outside.values, ...(later ? { later: 1, held: false } : {}) },
    };
    expect([saved, repeated]).toEqual([!failed, !failed]);
    expect(atEnd).toEqual(failed ? outside : expected);
    expect(before).toBe(later ? 42 : undefined);
    expect(file.values()).toEqual(expected.values);
    expect(json(name)).toEqual(expected);
    const reopened = await run(KeyedFile.load(dir, name, io, { backup: true }));
    expect(reopened.file.values()).toEqual(expected.values);
  });

  it("does not replay a saved change while notifying listeners under the write lock", async () => {
    const { file } = await loadUser();
    writeFileSync(join(dir, "settings.json"), keyed({ other: 1 }));
    const saved: boolean[] = [];
    file.onReloaded = () => saved.push(file.flushSync());
    const before = await run(
      file.update((v) => ({ patch: { count: Number(v.count ?? 0) + 1 }, result: v.count })),
    );
    expect(saved).toEqual([true]);
    expect(before).toBeUndefined();
    expect(json("settings.json").values).toEqual({ other: 1, count: 1 });
  });

  it.each(["before rename", "after failed rename cleanup"])(
    "applies the first update once over the outside file %s",
    async (when) => {
      const name = "settings.json";
      const path = join(dir, name);
      writeFileSync(path, keyed({ count: 1 }));
      const ready = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      let failed: string | undefined;
      const ending = {
        ...io,
        rename: async (from: string, to: string) => {
          if (to === path) {
            if (when === "after failed rename cleanup") {
              failed = from;
              throw Object.assign(new Error("disk"), { code: "EIO" });
            }
            ready.resolve();
            await gate.promise;
          }
          await io.rename(from, to);
        },
        rm: async (tmp: string) => {
          await io.rm(tmp);
          if (tmp === failed) {
            ready.resolve();
            await gate.promise;
          }
        },
      };
      const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
      const first = file.update((v) => ({
        patch: { count: Number(v.count) + 1 },
        result: v.count,
      }));
      await ready.promise;
      writeFileSync(path, keyed({ count: 4, other: 42 }));
      const saved = file.flushSync();
      gate.resolve();
      const [before] = await run(Promise.all([first, file.whenWritten()]));
      expect(saved).toBe(true);
      expect(before).toBe(4);
      expect(file.values()).toEqual({ count: 5, other: 42 });
      expect(json(name).values).toEqual(file.values());
    },
  );

  it("ignores a stale read from the writer a final settings save took over", async () => {
    const name = "settings.json";
    writeFileSync(join(dir, name), keyed({ count: 1 }));
    const saved: boolean[] = [];
    let ending = false;
    const { file } = await run(
      KeyedFile.load(
        dir,
        name,
        {
          ...io,
          readFile: async (path, max) => {
            const bytes = await io.readFile(path, max);
            if (ending && path === join(dir, name))
              saved.push(file.flushSync([() => ({ patch: { extra: true } })]));
            return bytes;
          },
        },
        { backup: true },
      ),
    );
    ending = true;
    const before = await run(
      file.update((v) => ({ patch: { count: Number(v.count) + 1 }, result: v.count })),
    );
    expect(saved).toEqual([true]);
    expect(before).toBe(1);
    expect(file.values()).toEqual({ count: 2, extra: true });
    expect(json(name).values).toEqual({ count: 2, extra: true });
  });

  it("a failed final save leaves queued edits and their outcomes with the writer", async () => {
    locked.add("settings.json");
    writeFileSync(join(dir, "settings.json"), keyed({}));
    const { file } = await loadUser();
    const gate = hold("rename");
    const first = file.set("width", 420);
    await gate.reached;
    const next = file.update((v) => ({ patch: { width: 800 }, result: v.width }));
    const saved = file.flushSync([() => ({ patch: { invalid: BigInt(1) } })]);
    gate.release();
    expect(await run(Promise.all([first, next]))).toEqual([undefined, 420]);
    expect(saved).toBe(false);
    file.stop();
    locked.clear();
    expect((await loadUser()).file.values()).toEqual({ width: 800 });
  });

  it.each(["settings.json", "machine.json"] as const)(
    "%s consumes the waiting batch once and keeps later edits separate",
    async (name) => {
      writeFileSync(join(dir, name), keyed({}));
      locked.add(name);
      const { file } = await run(KeyedFile.load(dir, name, io, { backup: true }));
      const gate = hold("rename");
      const first = file.set("width", 420);
      await gate.reached;
      const queued = file.set("width", 800);
      const once = file.update((values) => ({
        patch: { count: Number(values.count ?? 0) + 1 },
        result: values.width,
      }));
      const refused = file.update(() => {
        throw new Error("invalid change");
      });
      const rejected = expect(refused).rejects.toThrow("invalid change");
      const saved = file.flushSync([() => ({ patch: { width: 1600 } })]);
      const again = file.flushSync();
      const after = file.set("later", true);
      gate.release();
      const results = await run(Promise.all([first, queued, once, rejected, after]));
      expect(results[2]).toBe(800);
      expect([saved, again]).toEqual([true, true]);
      file.stop();
      locked.clear();
      const expected = { width: 1600, count: 1, later: true };
      expect(file.values()).toEqual(expected);
      const reopened = await run(KeyedFile.load(dir, name, io, { backup: true }));
      expect(reopened.file.values()).toEqual(expected);
    },
  );

  it("a queued import returns its original Undo data after a last save", async () => {
    const scale = "kinetic.appearance.uiScale";
    locked.add("settings.json");
    writeFileSync(join(dir, "settings.json"), keyed({}));
    const { file: user } = await loadUser();
    const gate = hold("rename");
    const first = user.set(scale, 1.5);
    await gate.reached;
    const change = importSettings(
      { user },
      JSON.stringify({
        kind: "kinetic-settings",
        version: 1,
        app: "0.7.0",
        values: { [scale]: 2 },
      }),
    );
    const saved = user.flushSync();
    gate.release();
    const [, result] = await run(Promise.all([first, change]));
    expect(saved).toBe(true);
    if ("problem" in result) throw new Error(result.problem.key);
    expect(result.previous).toEqual([{ id: scale, had: true, value: 1.5 }]);
    expect(await run(restoreSettings(user, result))).toEqual({ left: [] });
    user.stop();
    locked.clear();
    expect((await loadUser()).file.values()[scale]).toBe(1.5);
  });

  it("state consumes the waiting batch once even across a repeated last save", async () => {
    writeFileSync(join(dir, "state.json"), "{}");
    locked.add("state.json");
    const { store } = await run(StateStore.load(dir, io));
    const size = (width: number) => ({ window: { width, height: 600, maximized: false } });
    const gate = hold("rename");
    const first = store.update(size(420));
    await gate.reached;
    const queued = store.update(size(800));
    const once = store.update(({ recent }) => ({ recent: ["/one", ...recent] }));
    const rejected = expect(store.update(size(-1))).rejects.toThrow();
    const saved = store.flushSync(size(1600));
    const again = store.flushSync();
    const after = store.update({ lastProject: "/two" });
    gate.release();
    await run(Promise.all([first, queued, once, rejected, after]));
    expect([saved, again]).toEqual([true, true]);
    store.stop();
    locked.clear();
    const expected = { ...size(1600), recent: ["/one"], lastProject: "/two" };
    expect(store.get()).toMatchObject(expected);
    expect((await run(StateStore.load(dir, io))).store.get()).toMatchObject(expected);
  });

  it("does not cancel a valid pending write if the last save cannot be prepared", async () => {
    const name = "settings.json";
    writeFileSync(join(dir, name), keyed({}));
    locked.add(name);
    const saved: boolean[] = [];
    const ending = {
      ...io,
      rename: async (from: string, to: string) => {
        if (to === join(dir, `${name}.pending`))
          saved.push(file.flushSync([() => ({ patch: { invalid: BigInt(1) } })]));
        await io.rename(from, to);
      },
    };
    const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
    await run(file.set("kept", "valid"));
    file.stop();
    expect(saved).toEqual([false]);
    locked.clear();
    expect((await loadUser()).file.values()).toEqual({ kept: "valid" });
  });

  it.each([
    ["settings.json", "write"],
    ["settings.json", "rename"],
    ["settings.json", "retry"],
    ["state.json", "write"],
    ["state.json", "rename"],
    ["state.json", "retry"],
  ])(
    "%s retains a final save made during a pending %s even if shutdown is cancelled",
    async (name, step) => {
      const settings = name === "settings.json";
      writeFileSync(join(dir, name), settings ? keyed({}) : "{}");
      locked.add(name);
      let save: () => boolean;
      const saved: boolean[] = [];
      const pending = join(dir, `${name}.pending`);
      const ending = {
        ...io,
        writeFile: async (path: string, data: string | Uint8Array) => {
          // A subsequent repair may be interrupted or have no space left to write.
          if (saved.length) throw Object.assign(new Error("full"), { code: "ENOSPC" });
          await io.writeFile(path, data);
          if (step === "write" && path.startsWith(`${pending}.`)) saved.push(save());
        },
        rename: async (from: string, to: string) => {
          if (to === pending && !saved.length) {
            saved.push(save());
            if (step === "retry") throw Object.assign(new Error("busy"), { code: "EBUSY" });
          }
          await io.rename(from, to);
        },
      };
      const store = settings
        ? (await run(KeyedFile.load(dir, "settings.json", ending, { backup: true }))).file
        : (await run(StateStore.load(dir, ending))).store;
      const patch = { recent: ["/last"] };
      if (store instanceof KeyedFile) {
        save = () => store.flushSync([() => ({ patch })]);
        await run(store.set("lastProject", "/held"));
      } else {
        save = () => store.flushSync(patch);
        await run(store.update({ lastProject: "/held" }));
      }
      store.stop();
      expect(saved).toEqual([true]);
      const expected = { lastProject: "/held", ...patch };
      expect(json(`${name}.pending`).set).toEqual(expected);
      expect(store instanceof KeyedFile ? store.values() : store.get()).toMatchObject(expected);
      locked.clear();
      const restarted = settings
        ? (await loadUser()).file.values()
        : (await run(StateStore.load(dir, io))).store.get();
      expect(restarted).toMatchObject(expected);
      await run(whenBackupsWritten());
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    },
  );

  it("keeps a last save made during deletion when a file blocks the lock folder", async () => {
    const name = "settings.json";
    writeFileSync(join(dir, ".kinetic"), "occupied");
    writeFileSync(join(dir, name), keyed({ "a.b.old": 0 }));
    locked.add(name);
    const saved: boolean[] = [];
    const ending = {
      ...io,
      rm: async (path: string) => {
        if (path === join(dir, `${name}.pending`))
          saved.push(file.flushSync([() => ({ patch: { "a.b.two": 2 } })]));
        await io.rm(path);
      },
    };
    const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
    await run(file.set("a.b.one", 1));
    locked.clear();
    expect(await advanceUntil(() => saved.length > 0, 20_000)).toBe(true);
    await run(file.whenWritten());
    file.stop();
    expect(saved).toEqual([true]);
    expect(file.values()).toEqual({ "a.b.old": 0, "a.b.one": 1, "a.b.two": 2 });
    expect(existsSync(join(dir, `${name}.pending`))).toBe(false);
    const next = await loadUser();
    expect(next.file.values()).toEqual({ "a.b.old": 0, "a.b.one": 1, "a.b.two": 2 });
  });

  it.each([
    ["settings.json", "move"],
    ["state.json", "move"],
    ["settings.json", "stat"],
    ["state.json", "stat"],
    ["settings.json", "first read"],
    ["state.json", "first read"],
    ["settings.json", "second read"],
    ["settings.json", "first read permission reset"],
    ["settings.json", "second read blocked permission reset"],
    ["settings.json", "permission reset"],
    ["settings.json", "failed permission reset"],
    ["settings.json", "retry after failed permission reset"],
    ["settings.json", "retry after editing following a failed permission reset"],
  ])(
    "%s keeps the outside edit when a last save lands during the stale file's %s",
    async (name, moment) => {
      const settings = name === "settings.json";
      const editing = "kinetic.agents.editing";
      const conflict = moment.endsWith("permission reset");
      const blocked = moment.includes("blocked");
      const edit = moment.includes("editing");
      const path = join(dir, name);
      const write = (lastProject: string) => {
        const values = {
          lastProject,
          ...(conflict ? { [editing]: blocked ? "blocked" : "ask" } : {}),
        };
        writeFileSync(path, settings ? keyed(values) : JSON.stringify(values));
      };
      write("/start");
      locked.add(name);
      let save: () => boolean;
      const saved: boolean[] = [];
      const after = join(dir, "after");
      const end = () => {
        if (locked.has(name) || saved.length) return;
        saved.push(save());
        mkdirSync(after);
        for (const n of readdirSync(dir).filter((n) => n.startsWith(name)))
          cpSync(join(dir, n), join(after, n), { preserveTimestamps: true });
      };
      const log = (_message: string, data: Record<string, unknown>) => {
        if (moment === "move" && data.aside) end();
      };
      let failedReset = false;
      let reads = 0;
      let failCopy: "read" | "write" | undefined;
      const ending = {
        ...io,
        readFile: async (file: string, max?: number) => {
          if (failCopy === "read" && file === `${path}.pending`)
            throw Object.assign(new Error("disk"), { code: "EIO" });
          const bytes = await io.readFile(file, max);
          if (file === path && !locked.has(name) && moment.includes("read")) {
            reads++;
            if (reads === (moment.startsWith("first") ? 1 : 2)) {
              end();
              write("/newer");
            }
          }
          return bytes;
        },
        writeNew: async (file: string, data: string | Uint8Array) => {
          if (failCopy === "write" && file === `${path}.pending.stale.2`)
            throw Object.assign(new Error("full"), { code: "ENOSPC" });
          return io.writeNew(file, data);
        },
        stat: async (file: string) => {
          const stamp = await io.stat(file);
          if (
            moment === "stat" &&
            file === `${path}.pending` &&
            !saved.length &&
            !locked.has(name)
          ) {
            end();
            write("/newer");
          }
          return stamp;
        },
        rename: async (from: string, to: string) => {
          if (conflict && to === path && !failedReset && !saved.length) {
            if (!moment.startsWith("retry")) end();
            if (moment.includes("failed")) {
              failedReset = true;
              throw Object.assign(new Error("full"), { code: "ENOSPC" });
            }
          }
          return io.rename(from, to);
        },
      };
      const options = { backup: true, log, standIn: chooseAgain };
      const store = settings
        ? (await run(KeyedFile.load(dir, "settings.json", ending, options))).file
        : (await run(StateStore.load(dir, ending, undefined, log))).store;
      const patch = { recent: ["/last"] };
      const held = { lastProject: "/held", ...(conflict ? { [editing]: "allowed" } : {}) };
      if (store instanceof KeyedFile) {
        await run(store.setMany(held));
        save = () => store.flushSync([() => ({ patch })]);
      } else {
        await run(store.update(held));
        save = () => store.flushSync(patch);
      }
      const earlier = new Date(Date.now() - 60_000);
      utimesSync(`${path}.pending`, earlier, earlier);
      writeFileSync(`${path}.pending.stale`, "an earlier one");
      write("/outside");
      locked.clear();
      if (moment.startsWith("retry")) {
        expect(await advanceUntil(() => failedReset, 20_000)).toBe(true);
        await run(store.whenWritten());
        if (edit && store instanceof KeyedFile) {
          const original = readFileSync(`${path}.pending`);
          for (const step of ["read", "write"] as const) {
            failCopy = step;
            await expect(run(store.set("extra", "failed"))).rejects.toMatchObject({
              code: step === "read" ? "EIO" : "ENOSPC",
            });
            expect(readFileSync(`${path}.pending`)).toEqual(original);
            expect(store.values()).not.toHaveProperty("extra");
          }
          failCopy = undefined;
          await run(store.set("extra", "resumed"));
        }
        end();
      }
      expect(await advanceUntil(() => saved.length > 0, 20_000)).toBe(true);
      expect(saved).toEqual([true]);
      const expected = {
        lastProject: "/outside",
        recent: ["/last"],
        ...(conflict ? { [editing]: blocked ? "blocked" : "choose again" } : {}),
        ...(edit ? { extra: "resumed" } : {}),
      };
      const restarted = settings
        ? (await run(KeyedFile.load(after, "settings.json", {}, options))).file.values()
        : (await run(StateStore.load(after))).store.get();
      expect(restarted).toMatchObject(expected);
      if (moment === "stat" || moment.includes("read")) expected.lastProject = "/newer";
      expect(await advanceUntil(() => !existsSync(`${path}.pending`), 20_000)).toBe(true);
      await run(store.whenWritten());
      expect(store instanceof KeyedFile ? store.values() : store.get()).toMatchObject(expected);
      // A cancelled shutdown can leave the same store serving more edits.
      if (store instanceof KeyedFile) await run(store.set("dismissedCompactHint", true));
      else await run(store.update({ dismissedCompactHint: true }));
      store.stop();
      const next = settings
        ? (await loadUser()).file.values()
        : (await run(StateStore.load(dir, io))).store.get();
      expect(next).toMatchObject({ ...expected, dismissedCompactHint: true });
      expect(readFileSync(`${path}.pending.stale`, "utf8")).toBe("an earlier one");
      expect(json(`${name}.pending.stale.2`).set).toEqual(held);
    },
  );

  it("keeps a last save when the file disappears during the watch's read", async () => {
    const name = "settings.json";
    const path = join(dir, name);
    writeFileSync(path, keyed({}));
    locked.add(name);
    const saved: boolean[] = [];
    const ending = {
      ...io,
      readFile: async (target: string, max?: number) => {
        if (target === path && !locked.has(name) && !saved.length)
          saved.push(file.flushSync([() => ({ patch: { last: 2 } })]));
        return io.readFile(target, max);
      },
    };
    const { file } = await run(KeyedFile.load(dir, name, ending, { backup: true }));
    await run(file.set("first", 1));
    rmSync(path);
    locked.clear();
    expect(await advanceUntil(() => saved.length > 0, 20_000)).toBe(true);
    await run(file.whenWritten());
    file.stop();
    expect(saved).toEqual([true]);
    expect((await loadUser()).file.values()).toEqual({ first: 1, last: 2 });
  });

  it("keeps the permission reset and the original pending file when moving it fails", async () => {
    const name = "settings.json";
    const path = join(dir, name);
    const editing = "kinetic.agents.editing";
    writeFileSync(join(dir, ".kinetic"), "occupied");
    writeFileSync(path, keyed({ [editing]: "allowed" }));
    const backup = keyed({ [editing]: "blocked" });
    writeFileSync(`${path}.backup`, backup);
    locked.add(name);
    const saved: boolean[] = [];
    const ending = {
      ...io,
      link: async (from: string, to: string) => {
        if (from === `${path}.pending`) {
          saved.push(file.flushSync([() => ({ patch: { last: 2 } })]));
          throw Object.assign(new Error("no hard links"), { code: "EXDEV" });
        }
        return io.link(from, to);
      },
      rename: async (from: string, to: string) => {
        if (from === `${path}.pending`) throw Object.assign(new Error("full"), { code: "ENOSPC" });
        return io.rename(from, to);
      },
    };
    const options = { backup: true, standIn: chooseAgain };
    const { file } = await run(KeyedFile.load(dir, name, ending, options));
    const notices: unknown[] = [];
    file.onLateNotice = (notice) => notices.push(notice);
    await run(file.setMany({ [editing]: "allowed", other: "old" }));
    const original = readFileSync(`${path}.pending`, "utf8");
    utimesSync(`${path}.pending`, 1, 1);
    writeFileSync(path, keyed({ [editing]: "ask", other: "new" }));
    locked.clear();
    expect(await advanceUntil(() => notices.length > 0, 20_000)).toBe(true);
    file.stop();
    expect(saved).toEqual([true]);
    expect(notices).toEqual([expect.objectContaining({ kept: `${name}.pending` })]);
    const expected = { [editing]: "choose again", other: "new", last: 2 };
    expect(file.values()).toEqual(expected);
    expect(json(name).values).toEqual(expected);
    expect(readFileSync(`${path}.pending`, "utf8")).toBe(original);
    expect(readFileSync(`${path}.backup`, "utf8")).toBe(backup);
    const next = await run(KeyedFile.load(dir, name, io, options));
    expect(next.file.values()).toEqual(expected);
    expect(readFileSync(`${path}.pending.stale`, "utf8")).toBe(original);
  });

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
