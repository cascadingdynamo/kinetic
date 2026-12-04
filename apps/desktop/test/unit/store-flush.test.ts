/**
 * Quitting waits for the settings writes (issue #113): every store's write in flight and the one
 * folded behind it land before the app exits, within `FLUSH_WAIT_MS`; a write that never ends is
 * logged and the quit goes on. Real timers: the bound is real time, as at a real quit.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ioOf, REAL_IO, slowIo } from "../../src/main/atomic-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import {
  FLUSH_WAIT_MS,
  finishQuitWrites,
  flushBoundMs,
  flushStores,
  holdQuitForWrites,
  runQuit,
} from "../../src/main/store-flush.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-flush-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("flushStores", () => {
  it("a change made right before quit on a slow disk is on disk once it resolves", async () => {
    const service = new SettingsService(await SettingsStores.load(dir, slowIo(REAL_IO, 40)));
    void service.state.update({ lastProject: "/p/a" });
    void service.state.update({ lastProject: "/p/b" });
    const log = vi.fn();
    expect(await flushStores([() => service.whenWritten()], log)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).lastProject).toBe("/p/b");
    expect(log).not.toHaveBeenCalled();
  });

  it("a write that never ends doesn't hold the quit past the bound: logged, and it goes on", async () => {
    const stuck = ioOf({
      writeFile: (path, data) =>
        path.includes("state.json.") ? new Promise<void>(() => {}) : REAL_IO.writeFile(path, data),
    });
    const service = new SettingsService(await SettingsStores.load(dir, stuck));
    void service.state.update({ lastProject: "/p/a" });
    const log = vi.fn();
    // false and the bound in the log: it gave up at the bound (a hang would hit the test timeout)
    expect(await flushStores([() => service.whenWritten()], log, 50)).toBe(false);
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
    expect(flushBoundMs(0)).toBe(5000);
    expect(flushBoundMs(400)).toBe(5000 + 20 * 400);
  });
});

describe("finishQuitWrites", () => {
  it("a stuck state write and a pending bounds save still end within the bound", async () => {
    const stuck = ioOf({
      writeFile: (path, data) =>
        path.includes("state.json.") ? new Promise<void>(() => {}) : REAL_IO.writeFile(path, data),
    });
    const service = new SettingsService(await SettingsStores.load(dir, stuck));
    void service.state.update({ lastProject: "/p/a" });
    let boundsSaved = false;
    const log = vi.fn();
    const written = await finishQuitWrites({
      // the debounced bounds save, run now: it only queues its write
      saveBounds: () => {
        boundsSaved = true;
        void service.state.update({ lastProject: "/p/b" });
      },
      waits: [() => service.whenWritten()],
      log,
      boundMs: 50,
    });
    expect(written).toBe(false);
    expect(boundsSaved).toBe(true);
    expect(log).toHaveBeenCalledWith("Settings writes still running at quit", { waitedMs: 50 });
  });

  it("gives true once the bounds save and every store's writes have landed", async () => {
    const service = new SettingsService(await SettingsStores.load(dir, slowIo(REAL_IO, 20)));
    const written = await finishQuitWrites({
      saveBounds: () => void service.state.update({ lastProject: "/p/c" }),
      waits: [() => service.whenWritten()],
      log: vi.fn(),
    });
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
});

describe("runQuit", () => {
  const steps = () => {
    const order: string[] = [];
    return {
      order,
      finish: async () => {
        order.push("finish");
        return true;
      },
      flushLog: async () => {
        order.push("log");
      },
      markClean: () => {
        order.push("clean");
      },
      exit: (code: number) => {
        order.push(`exit ${code}`);
      },
    };
  };

  it("saves, logs, marks the clean exit, tells beforeExit, then exits 0", async () => {
    const s = steps();
    await runQuit({
      ...s,
      beforeExit: async (written, error) => {
        s.order.push(`before ${written} ${error}`);
      },
    });
    expect(s.order).toEqual(["finish", "log", "clean", "before true undefined", "exit 0"]);
  });

  it("markCleanExit throws: beforeExit still hears it, and the exit still runs (code 1)", async () => {
    const s = steps();
    const heard: unknown[] = [];
    await expect(
      runQuit({
        ...s,
        markClean: () => {
          throw new Error("read-only profile");
        },
        beforeExit: async (written, error) => {
          heard.push(written, String(error));
        },
      }),
    ).rejects.toThrow("read-only profile");
    expect(heard).toEqual([true, "Error: read-only profile"]);
    expect(s.order.at(-1)).toBe("exit 1");
  });

  it("beforeExit itself throws: the exit still runs", async () => {
    const s = steps();
    await expect(
      runQuit({
        ...s,
        beforeExit: async () => {
          throw new Error("channel closed");
        },
      }),
    ).rejects.toThrow("channel closed");
    expect(s.order.at(-1)).toBe("exit 0");
  });
});

describe("holdQuitForWrites", () => {
  /**
   * Electron's quit as far as the hold sees it: `quit()` emits `before-quit` at once; when no
   * handler prevents it, the windows are asked to close, and a window whose close is held (a
   * question is open) cancels the quit.
   */
  function fakeApp(o: { closeHeld: () => boolean }) {
    let handler: ((e: { preventDefault(): void }) => void) | undefined;
    const a = {
      quits: 0,
      on: (_event: "before-quit", fn: (e: { preventDefault(): void }) => void) => {
        handler = fn;
      },
      quit: () => {
        let prevented = false;
        handler?.({
          preventDefault: () => {
            prevented = true;
          },
        });
        if (!prevented && !o.closeHeld()) a.quits++;
      },
    };
    return a;
  }

  it("a quit a question cancelled still waits for the writes the next time", async () => {
    let held = true;
    const app = fakeApp({ closeHeld: () => held });
    let finishes = 0;
    let done = Promise.resolve();
    holdQuitForWrites(app, () => {
      finishes++;
      done = Promise.resolve();
      return done.then(() => true);
    });
    app.quit(); // held for the writes, then let go: the open question cancels it
    await vi.waitFor(() => expect(finishes).toBe(1));
    await Promise.resolve();
    expect(app.quits).toBe(0);
    held = false; // the user answered the question and quits again
    app.quit();
    await vi.waitFor(() => expect(app.quits).toBe(1));
    expect(finishes).toBe(2);
  });

  it("a quit during the wait joins it: the writes are waited for once", async () => {
    const app = fakeApp({ closeHeld: () => false });
    let finishes = 0;
    let release = () => {};
    holdQuitForWrites(app, () => {
      finishes++;
      return new Promise<boolean>((r) => {
        release = () => r(true);
      });
    });
    app.quit();
    app.quit();
    expect(finishes).toBe(1);
    release();
    await vi.waitFor(() => expect(app.quits).toBe(1));
    expect(finishes).toBe(1);
  });
});
