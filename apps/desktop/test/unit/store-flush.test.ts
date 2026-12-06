/**
 * Quitting waits for the settings writes (issue #113): every store's write in flight and the one
 * folded behind it land before the app exits, within `FLUSH_WAIT_MS`; a write that never ends is
 * logged and the quit goes on. The bound and the slow disk run on fake timers that move only while
 * no file step is in flight (fakeTimeIo), so a loaded machine can't make a write miss its bound; a
 * write that never ends is a step held at a gate. The file steps themselves are real.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ioOf, RENAME_RETRY_MS, slowIo, traceIo } from "../../src/main/atomic-file.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { whenLockChecksDone } from "../../src/main/pending-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import {
  endingBoundMs,
  FLUSH_WAIT_MS,
  finishQuitWrites,
  flushBoundMs,
  flushStores,
  LOG_SLICE_MS,
} from "../../src/main/store-flush.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

let dir: string;
let time: ReturnType<typeof fakeTimeIo>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-flush-"));
  time = fakeTimeIo();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
/** The services a test made: their writes end on fake time in afterEach (`serve`). */
const made: SettingsService[] = [];
const serve = (stores: ConstructorParameters<typeof SettingsService>[0]) => {
  const service = new SettingsService(stores);
  made.push(service);
  return service;
};
afterEach(async () => {
  // A write a test left held or waiting on a fake timer (a rename tried again) ends on fake time,
  // before real time comes back: switching first would drop the timer it waits on, and the write
  // would never end (#188). The folder goes whatever happened.
  try {
    await time.drain(() =>
      Promise.all([
        ...made.map((s) => s.whenWritten()),
        whenLockChecksDone(),
        whenBackupsWritten(),
      ]),
    );
  } finally {
    made.length = 0;
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("flushStores", () => {
  it("a change made right before quit on a slow disk is on disk once it resolves", async () => {
    const service = serve(await time.run(SettingsStores.load(dir, slowIo(time.io, 40))));
    void service.state.update({ lastProject: "/p/a" });
    void service.state.update({ lastProject: "/p/b" });
    const log = vi.fn();
    expect(await time.run(flushStores([() => service.whenWritten()], log))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).lastProject).toBe("/p/b");
    expect(log).not.toHaveBeenCalled();
  });

  it("a write still running at the bound is named in the log: its step, its file and how long it has run", async () => {
    // the clock the trace reads moves only when the test says: the step has run exactly 50 ms
    let clock = 0;
    const traced = traceIo(time.io, () => clock);
    const service = serve(await SettingsStores.load(dir, traced.io));
    const stuck = time.hold("writeFile");
    void service.state.update({ lastProject: "/p/a" });
    await stuck.reached;
    const log = vi.fn();
    const flushed = flushStores([() => service.whenWritten()], log, 50, traced.running);
    clock = 50;
    await time.advanceWhileHeld(50);
    expect(await flushed).toBe(false);
    const data = log.mock.calls[0]?.[1] as {
      running: { step: string; file: string; ms: number }[];
    };
    expect(data.running).toHaveLength(1);
    expect(data.running[0]?.step).toBe("writeFile");
    expect(data.running[0]?.file).toMatch(/^state\.json\./);
    expect(data.running[0]?.ms).toBe(50);
  });

  it("traceIo keeps the last slow steps, with how long each took and how long ago it ended", async () => {
    let clock = 0;
    const traced = traceIo(
      ioOf({
        stat: async () => {
          clock += 3000;
          return { mode: 0, mtimeMs: 0, size: 0 };
        },
        access: async () => {
          clock += 1;
        },
      }),
      () => clock,
    );
    await traced.io.stat("/a/state.json");
    await traced.io.access("/a/state.json", 0);
    clock += 500;
    // the quick one isn't kept
    expect(traced.recent()).toEqual([{ step: "stat", file: "state.json", ms: 3000, agoMs: 501 }]);
  });

  it("traceIo lists only the steps under way: a finished or failed one is gone", async () => {
    const traced = traceIo(
      ioOf({
        rename: () => Promise.reject(Object.assign(new Error("busy"), { code: "EBUSY" })),
        stat: () => new Promise(() => {}),
      }),
    );
    await expect(traced.io.rename("/a/x.tmp", "/a/x")).rejects.toThrow("busy");
    void traced.io.stat("/a/settings.json");
    expect(traced.running().map((r) => `${r.step} ${r.file}`)).toEqual(["stat settings.json"]);
  });

  it("a write that never ends doesn't hold the quit past the bound: logged, and it goes on", async () => {
    const service = serve(await SettingsStores.load(dir, time.io));
    const stuck = time.hold("writeFile");
    void service.state.update({ lastProject: "/p/a" });
    await stuck.reached;
    const log = vi.fn();
    // false and the bound in the log: it gave up at the bound (a hang would hit the test timeout)
    const flushed = flushStores([() => service.whenWritten()], log, 50);
    await time.advanceWhileHeld(50);
    expect(await flushed).toBe(false);
    expect(log).toHaveBeenCalledWith(
      "Settings writes still running at quit",
      expect.objectContaining({ waitedMs: 50 }),
    );
  });

  it("a wait that fails is logged, not thrown", async () => {
    const log = vi.fn();
    expect(await flushStores([() => Promise.reject(new Error("no"))], log)).toBe(false);
    expect(log).toHaveBeenCalledWith("Settings writes failed at quit", { error: "Error: no" });
  });

  it("bounds the wait at 5 s, as the app's ending bounds its stop", () => {
    expect(FLUSH_WAIT_MS).toBe(5000);
  });

  it("on a slow disk, adds the steps the slowest store may still owe at a quit: 20, each slowMs", () => {
    // every store owes at most 2 writes (in flight + folded) x 6 steps (realpath, readlink,
    // stat, writeFile, chmod, rename) = 12; project-local checks its folder before each of its
    // 2 writes: 5 steps the first time (lstat, mkdir, lstat, lstat, writeNew), 3 once it is
    // there (lstat, lstat, writeNew), so 12 + 8 = 20, the most of any store
    expect(flushBoundMs(0, "linux")).toBe(5000);
    expect(flushBoundMs(400, "linux")).toBe(5000 + 20 * 400);
  });

  it("on Windows, adds the busy-rename retries each owed write may take (#165): 2 x 2.05 s", () => {
    // an antivirus scan or the indexer holds a freshly written file, and the rename is retried
    // for about 2 s (RENAME_RETRY_MS); each store owes up to 2 writes at a quit
    const retries = RENAME_RETRY_MS.reduce((a, b) => a + b, 0);
    expect(retries).toBe(2050);
    expect(flushBoundMs(0, "win32")).toBe(5000 + 2 * retries);
    expect(flushBoundMs(400, "win32")).toBe(5000 + 20 * 400 + 2 * retries);
  });

  it("the whole ending's bound: one deadline, the writes' half-bound floor past it, then the log's short slice", () => {
    expect(LOG_SLICE_MS).toBe(2000);
    expect(endingBoundMs(0, "linux")).toBe(flushBoundMs(0, "linux") * 1.5 + LOG_SLICE_MS);
    expect(endingBoundMs(400, "win32")).toBe(flushBoundMs(400, "win32") * 1.5 + LOG_SLICE_MS);
  });
});

describe("finishQuitWrites", () => {
  it("a stuck state write and a pending bounds save still end within the bound", async () => {
    const service = serve(await SettingsStores.load(dir, time.io));
    const stuck = time.hold("writeFile");
    void service.state.update({ lastProject: "/p/a" });
    await stuck.reached;
    let boundsSaved = false;
    const log = vi.fn();
    const finishing = finishQuitWrites({
      // the debounced bounds save, run now: it only queues its write
      saveBounds: () => {
        boundsSaved = true;
        void service.state.update({ lastProject: "/p/b" });
      },
      waits: [() => service.whenWritten()],
      log,
      boundMs: 50,
    });
    await time.advanceWhileHeld(50);
    const written = await finishing;
    expect(written).toBe(false);
    expect(boundsSaved).toBe(true);
    expect(log).toHaveBeenCalledWith("Settings writes still running at quit", { waitedMs: 50 });
  });

  it("gives true once the bounds save and every store's writes have landed", async () => {
    const service = serve(await time.run(SettingsStores.load(dir, slowIo(time.io, 20))));
    const written = await time.run(
      finishQuitWrites({
        saveBounds: () => void service.state.update({ lastProject: "/p/c" }),
        waits: [() => service.whenWritten()],
        log: vi.fn(),
      }),
    );
    expect(written).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).lastProject).toBe("/p/c");
  });

  it("a bounds save that throws is logged and the stores still flush", async () => {
    const log = vi.fn();
    const written = await finishQuitWrites({
      saveBounds: () => {
        throw new Error("window gone");
      },
      waits: [],
      log,
    });
    expect(written).toBe(true);
    expect(log).toHaveBeenCalledWith("Could not save the window's bounds at quit", {
      error: "Error: window gone",
    });
  });

  it("strict (a restart): waits for the pending writes, then saves what only memory holds", async () => {
    const service = serve(await time.run(SettingsStores.load(dir, slowIo(time.io, 20))));
    void service.set("user", "kinetic.output.runsKept", 20);
    const order: string[] = [];
    const written = await time.run(
      finishQuitWrites({
        saveBounds: () => {},
        waits: [() => service.whenWritten().then(() => void order.push("writes landed"))],
        saveRest: () => {
          order.push("rest saved");
          service.flushOrThrow();
        },
        strict: true,
        log: vi.fn(),
      }),
    );
    expect(written).toBe(true);
    expect(order).toEqual(["writes landed", "rest saved"]);
    expect(
      JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values[
        "kinetic.output.runsKept"
      ],
    ).toBe(20);
  });

  it("strict: a rest that can't be saved gives false, logged with why", async () => {
    const log = vi.fn();
    const written = await finishQuitWrites({
      saveBounds: () => {},
      waits: [],
      saveRest: () => {
        throw new Error("Couldn't save state.json");
      },
      strict: true,
      log,
    });
    expect(written).toBe(false);
    expect(log).toHaveBeenCalledWith("Settings not saved at the end", {
      error: "Error: Couldn't save state.json",
    });
  });

  it("strict: the rest isn't tried when a write is still running at the bound", async () => {
    const saveRest = vi.fn();
    const written = await time.run(
      finishQuitWrites({
        saveBounds: () => {},
        waits: [() => new Promise<void>(() => {})],
        saveRest,
        strict: true,
        log: vi.fn(),
        boundMs: 20,
      }),
    );
    expect(written).toBe(false);
    expect(saveRest).not.toHaveBeenCalled();
  });

  it("not strict (a quit): the rest isn't saved here", async () => {
    const saveRest = vi.fn();
    expect(
      await finishQuitWrites({ saveBounds: () => {}, waits: [], saveRest, log: vi.fn() }),
    ).toBe(true);
    expect(saveRest).not.toHaveBeenCalled();
  });
});
