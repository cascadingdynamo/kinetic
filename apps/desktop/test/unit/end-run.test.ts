/**
 * One ending sequence (owner rule): every way out of a window session (a closed window, Ctrl+C or
 * SIGTERM, the test driver, the smoke check, later a restart) runs `endRun`: the agents' work
 * stopped, the last writes, the log, the clean-exit mark. Each caller adds only its own exit.
 */
import { describe, expect, it, vi } from "vitest";
import { exitAfterEnd, holdQuitForWrites, makeEndRun } from "../../src/main/end-run.js";

/** endRun's steps, each noting itself in `order`. */
const steps = (written = true) => {
  const order: string[] = [];
  return {
    order,
    stopAgents: async () => {
      order.push("agents");
    },
    finishWrites: async () => {
      order.push("writes");
      return written;
    },
    flushLog: async () => {
      order.push("log");
    },
    markClean: () => {
      order.push("clean");
    },
  };
};

describe("makeEndRun", () => {
  it("stops the agents' work, then the writes, the log and the clean-exit mark, in that order", async () => {
    const s = steps();
    expect(await makeEndRun(s)()).toBe(true);
    expect(s.order).toEqual(["agents", "writes", "log", "clean"]);
  });

  it("gives false when a write was still running at the bound; strict mode throws then", async () => {
    const lax = steps(false);
    expect(await makeEndRun(lax)()).toBe(false);
    expect(lax.order).toEqual(["agents", "writes", "log", "clean"]);
    const strict = steps(false);
    await expect(makeEndRun(strict)({ strict: true })).rejects.toThrow(
      "settings writes still running at the end",
    );
    expect(strict.order).toEqual(["agents", "writes", "log", "clean"]);
    expect(await makeEndRun(steps(true))({ strict: true })).toBe(true);
  });
});

describe("exitAfterEnd", () => {
  it("ends the run, tells beforeExit, then exits 0", async () => {
    const s = steps();
    await exitAfterEnd({
      endRun: makeEndRun(s),
      beforeExit: async (written, error) => {
        s.order.push(`before ${written} ${error}`);
      },
      exit: (code) => s.order.push(`exit ${code}`),
    });
    expect(s.order).toEqual([
      "agents",
      "writes",
      "log",
      "clean",
      "before true undefined",
      "exit 0",
    ]);
  });

  it("markCleanExit throws: beforeExit still hears it, and the exit still runs (code 1)", async () => {
    const s = steps();
    const heard: unknown[] = [];
    await expect(
      exitAfterEnd({
        endRun: makeEndRun({
          ...s,
          markClean: () => {
            throw new Error("read-only profile");
          },
        }),
        beforeExit: async (written, error) => {
          heard.push(written, String(error));
        },
        exit: (code) => s.order.push(`exit ${code}`),
      }),
    ).rejects.toThrow("read-only profile");
    expect(heard).toEqual([false, "Error: read-only profile"]);
    expect(s.order.at(-1)).toBe("exit 1");
  });

  it("beforeExit itself throws: the exit still runs", async () => {
    const s = steps();
    await expect(
      exitAfterEnd({
        endRun: makeEndRun(s),
        beforeExit: async () => {
          throw new Error("channel closed");
        },
        exit: (code) => s.order.push(`exit ${code}`),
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
      /** Quits that reached the windows' close (gone through, or cancelled by a question). */
      closes: 0,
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
        if (prevented) return;
        a.closes++;
        if (!o.closeHeld()) a.quits++;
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
    await vi.waitFor(() => expect(app.closes).toBe(1));
    expect(finishes).toBe(1);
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

describe("holdQuitForWrites with endRun (the user's quit)", () => {
  it("a closed window's quit runs the whole ending: the log is flushed and the exit marked", async () => {
    let handler: ((e: { preventDefault(): void }) => void) | undefined;
    let quits = 0;
    const app = {
      on: (_e: "before-quit", fn: (e: { preventDefault(): void }) => void) => {
        handler = fn;
      },
      quit: () => {
        let prevented = false;
        handler?.({ preventDefault: () => (prevented = true) });
        if (!prevented) quits++;
      },
    };
    const s = steps();
    holdQuitForWrites(app, makeEndRun(s));
    app.quit();
    await vi.waitFor(() => expect(quits).toBe(1));
    expect(s.order).toEqual(["agents", "writes", "log", "clean"]);
  });

  it("an ending that throws is logged, and the quit still goes on", async () => {
    let handler: ((e: { preventDefault(): void }) => void) | undefined;
    let quits = 0;
    const app = {
      on: (_e: "before-quit", fn: (e: { preventDefault(): void }) => void) => {
        handler = fn;
      },
      quit: () => {
        let prevented = false;
        handler?.({ preventDefault: () => (prevented = true) });
        if (!prevented) quits++;
      },
    };
    const failed = vi.fn();
    holdQuitForWrites(app, () => Promise.reject(new Error("disk gone")), failed);
    app.quit();
    await vi.waitFor(() => expect(quits).toBe(1));
    expect(failed).toHaveBeenCalledWith("Error: disk gone");
  });
});
