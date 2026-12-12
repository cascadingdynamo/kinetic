/**
 * One ending sequence (owner rule): every way out of a window session (a closed window, Ctrl+C or
 * SIGTERM, the test driver, the smoke check, later a restart) runs `endRun`: the agents' work
 * stopped, the last writes, the log, the clean-exit mark. Each caller adds only its own exit.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import {
  boundLogFlush,
  exitAfterEnd,
  holdQuitForWrites,
  makeEndRun,
  TurnedBackError,
} from "../../src/main/end-run.js";
import { flushBoundMs } from "../../src/main/store-flush.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** endRun's steps, each noting itself in `order`. */
const steps = (written = true, pageSaved = true) => {
  const order: string[] = [];
  return {
    order,
    boundMs: 10_000,
    stopAgents: async () => {
      order.push("agents");
    },
    savePage: async () => {
      order.push("page");
      return pageSaved;
    },
    finishWrites: async (o: { strict: boolean; boundMs: number }) => {
      order.push(o.strict ? "writes (strict)" : "writes");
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
  it("stops the agents' work, then the page's saves, the writes, the log and the clean-exit mark, in that order", async () => {
    const s = steps();
    expect(await makeEndRun(s)()).toBe(true);
    expect(s.order).toEqual(["agents", "page", "writes", "log", "clean"]);
  });

  it("gives false when a write wasn't saved by the bound; strict mode throws then", async () => {
    const lax = steps(false);
    expect(await makeEndRun(lax)()).toBe(false);
    expect(lax.order).toEqual(["agents", "page", "writes", "log", "clean"]);
    const strict = steps(false);
    await expect(makeEndRun(strict)({ strict: true })).rejects.toThrow(
      "settings not all saved at the end",
    );
    // the writes step hears it is strict (a restart: nothing may be left only in memory)
    expect(strict.order).toEqual(["agents", "page", "writes (strict)", "log", "clean"]);
    expect(await makeEndRun(steps(true))({ strict: true })).toBe(true);
  });
});

describe("makeEndRun keeps one deadline for the whole ending", () => {
  it("the page's saves and the writes share one bound: the page up to all of it, the writes what is left", async () => {
    let clock = 0;
    const s = steps();
    const heard: number[] = [];
    await makeEndRun({
      ...s,
      boundMs: 10_000,
      now: () => clock,
      savePage: async (boundMs) => {
        heard.push(boundMs);
        clock += 3000;
        return true;
      },
      finishWrites: async (o) => {
        heard.push(o.boundMs);
        return true;
      },
    })();
    expect(heard).toEqual([10_000, 7000]);
  });

  it("a page that doesn't answer (a busy page) uses the whole bound; the writes still get half", async () => {
    let clock = 0;
    const heard: number[] = [];
    await makeEndRun({
      ...steps(),
      boundMs: 10_000,
      now: () => clock,
      savePage: async (boundMs) => {
        clock += boundMs;
        return false;
      },
      finishWrites: async (o) => {
        heard.push(o.boundMs);
        return true;
      },
    })();
    expect(heard).toEqual([5000]);
  });

  it("a slow step before them that uses up the deadline still leaves the writes half the bound", async () => {
    let clock = 0;
    const heard: number[] = [];
    await makeEndRun({
      ...steps(),
      boundMs: 1000,
      now: () => clock,
      stopAgents: async () => {
        clock += 5000;
      },
      finishWrites: async (o) => {
        heard.push(o.boundMs);
        return true;
      },
    })();
    expect(heard).toEqual([500]);
  });

  it("hides the window first, before the page's saves: a slow page or disk never leaves it frozen on screen (#165)", async () => {
    const s = steps();
    await makeEndRun({ ...s, hideWindow: () => s.order.push("hidden") })();
    expect(s.order).toEqual(["hidden", "agents", "page", "writes", "log", "clean"]);
  });
});

describe("makeEndRun's hidden wait (#182)", () => {
  /** The bounds the page's saves and the writes heard (the page moves the clock `pageMs`). */
  const heardBy = async (o: {
    strict?: boolean;
    pageMs?: number;
    hiddenBoundMs?: number | undefined;
  }): Promise<{ page: number; writes: number; lateAfterMs?: number }> => {
    let clock = 0;
    const heard: { page: number; writes: number; lateAfterMs?: number } = { page: -1, writes: -1 };
    await makeEndRun({
      ...steps(),
      boundMs: 10_000,
      ...("hiddenBoundMs" in o ? { hiddenBoundMs: () => o.hiddenBoundMs } : {}),
      now: () => clock,
      savePage: async (ms) => {
        heard.page = ms;
        clock += o.pageMs ?? 0;
        return true;
      },
      finishWrites: async (w) => {
        heard.writes = w.boundMs;
        if (w.lateAfterMs !== undefined) heard.lateAfterMs = w.lateAfterMs;
        return true;
      },
    })({ strict: o.strict ?? false });
    return heard;
  };

  it("a quit's writes get the hidden wait; its page keeps the shown deadline (it only hands its saves to main)", async () => {
    // the writes hear the shown bound too, for the log
    expect(await heardBy({ hiddenBoundMs: 60_000, pageMs: 3000 })).toEqual({
      page: 10_000,
      writes: 60_000,
      lateAfterMs: 7000,
    });
    // a page that took the whole shown deadline: the writes' shown share is the half-bound floor
    expect(await heardBy({ hiddenBoundMs: 60_000, pageMs: 10_000 })).toEqual({
      page: 10_000,
      writes: 60_000,
      lateAfterMs: 5000,
    });
  });

  it("a restart (strict) keeps the shown deadline: a failed one runs on with the change still in memory", async () => {
    expect(await heardBy({ strict: true, hiddenBoundMs: 60_000, pageMs: 3000 })).toEqual({
      page: 10_000,
      writes: 7000,
    });
  });

  it("no hidden wait asked (a system quit) or none set: the shown deadline, as before", async () => {
    expect(await heardBy({ hiddenBoundMs: undefined, pageMs: 3000 })).toEqual({
      page: 10_000,
      writes: 7000,
    });
    expect(await heardBy({ pageMs: 3000 })).toEqual({ page: 10_000, writes: 7000 });
  });

  it("a quit that joined a restart during its page's saves gives the writes the hidden wait (the app exits)", async () => {
    const s = steps();
    const heard: number[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const endRun = makeEndRun({
      ...s,
      boundMs: 10_000,
      hiddenBoundMs: () => 60_000,
      now: () => 0,
      savePage: async () => {
        await gate;
        return true;
      },
      finishWrites: async (w) => {
        heard.push(w.boundMs);
        return true;
      },
    });
    const restart = endRun({ strict: true });
    const quit = endRun();
    release();
    await Promise.all([restart, quit]);
    expect(heard).toEqual([60_000]);
  });
});

describe("makeEndRun turns back (#147)", () => {
  /** Steps whose writes never land: only a turn back ends them. */
  const stuck = () => {
    const s = steps();
    let writing: () => void = () => {};
    const started = new Promise<void>((r) => (writing = r));
    return {
      s: {
        ...s,
        finishWrites: async () => {
          s.order.push("writes");
          writing();
          return await new Promise<boolean>(() => {});
        },
      },
      started,
    };
  };

  it("a turn back during the writes ends their wait at once: the run answers false, then the log and the mark", async () => {
    const { s, started } = stuck();
    const endRun = makeEndRun(s);
    const quit = endRun();
    await started;
    endRun.turnBack();
    expect(await quit).toBe(false);
    expect(s.order).toEqual(["agents", "page", "writes", "log", "clean"]);
  });

  it("turned back during the page's saves, the writes step is skipped: it would close the creates again (#147)", async () => {
    const s = steps();
    let asked: () => void = () => {};
    const pageAsked = new Promise<void>((r) => (asked = r));
    const finishWrites = vi.fn(async () => true);
    const endRun = makeEndRun({
      ...s,
      finishWrites,
      savePage: async () => {
        s.order.push("page");
        asked();
        return await new Promise<boolean>(() => {});
      },
    });
    const quit = endRun();
    await pageAsked;
    endRun.turnBack();
    expect(await quit).toBe(false);
    expect(finishWrites).not.toHaveBeenCalled();
    expect(s.order).toEqual(["agents", "page", "log", "clean"]);
  });

  it("a turn back during the page's saves skips its wait too", async () => {
    const s = steps();
    let asked: () => void = () => {};
    const pageAsked = new Promise<void>((r) => (asked = r));
    const endRun = makeEndRun({
      ...s,
      savePage: async () => {
        asked();
        return await new Promise<boolean>(() => {});
      },
    });
    const quit = endRun();
    await pageAsked;
    endRun.turnBack();
    expect(await quit).toBe(false);
  });

  it("a turned-back restart (strict) throws and runs on", async () => {
    const { s, started } = stuck();
    const resumed = vi.fn();
    const endRun = makeEndRun({ ...s, resumed });
    const restart = endRun({ strict: true });
    await started;
    endRun.turnBack();
    // a TurnedBackError, not a failure to save: the restart answers it as cancelled (no notice)
    await expect(restart).rejects.toBeInstanceOf(TurnedBackError);
    expect(resumed).toHaveBeenCalledTimes(1);
  });

  it("a strict ending that fails without a turn back still throws a plain failure", async () => {
    const s = steps();
    const endRun = makeEndRun({ ...s, finishWrites: async () => false });
    const restart = endRun({ strict: true });
    await expect(restart).rejects.toThrow("settings not all saved at the end");
    await expect(restart).rejects.not.toBeInstanceOf(TurnedBackError);
  });

  it("a turn back with no ending running does nothing; the next ending isn't turned back by it", async () => {
    const s = steps();
    const endRun = makeEndRun(s);
    endRun.turnBack();
    expect(await endRun()).toBe(true);
  });

  it("aboutToExit is the steps' own (one place says the app will exit)", () => {
    const aboutToExit = vi.fn();
    makeEndRun({ ...steps(), aboutToExit }).aboutToExit();
    expect(aboutToExit).toHaveBeenCalledTimes(1);
  });
});

describe("makeEndRun and the page's saves", () => {
  it("a page that couldn't save makes the run unwritten: a quit goes on, strict (a restart) throws", async () => {
    const lax = steps(true, false);
    expect(await makeEndRun(lax)()).toBe(false);
    expect(lax.order).toEqual(["agents", "page", "writes", "log", "clean"]);
    await expect(makeEndRun(steps(true, false))({ strict: true })).rejects.toThrow(
      "settings not all saved at the end",
    );
  });
});

describe("makeEndRun runs one ending at a time", () => {
  /** Steps whose writes wait for `release`, so a second call comes while the first runs. */
  const gated = (written = true) => {
    const s = steps(written);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    return {
      ...s,
      finishWrites: async (o: { strict: boolean; boundMs: number }) => {
        await gate;
        return s.finishWrites(o);
      },
      release: () => release(),
    };
  };

  it("a restart (strict) and a quit together run one ending; both hear it, the session ends clean", async () => {
    const s = gated();
    const resumed = vi.fn();
    const endRun = makeEndRun({ ...s, resumed });
    const restart = endRun({ strict: true });
    const quit = endRun();
    await Promise.resolve();
    s.release();
    expect(await restart).toBe(true);
    expect(await quit).toBe(true);
    expect(s.order).toEqual(["agents", "page", "writes (strict)", "log", "clean"]);
    expect(resumed).not.toHaveBeenCalled();
  });

  it("a strict call joining a running quit upgrades its writes to strict", async () => {
    const s = gated();
    const endRun = makeEndRun(s);
    const quit = endRun();
    const restart = endRun({ strict: true });
    s.release();
    await Promise.all([quit, restart]);
    expect(s.order).toEqual(["agents", "page", "writes (strict)", "log", "clean"]);
  });

  it("a strict call joining a quit whose writes already started gets the quit's looser result, and doesn't turn back", async () => {
    const s = steps();
    let writing: () => void = () => {};
    const started = new Promise<void>((r) => (writing = r));
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const resumed = vi.fn();
    const endRun = makeEndRun({
      ...s,
      resumed,
      finishWrites: async (o) => {
        writing();
        await gate;
        return s.finishWrites(o);
      },
    });
    const quit = endRun();
    await started;
    const restart = endRun({ strict: true });
    release();
    // the writes ran lax (nothing held in memory alone was checked), and the restart hears true
    expect(await restart).toBe(true);
    expect(await quit).toBe(true);
    expect(s.order).toEqual(["agents", "page", "writes", "log", "clean"]);
    expect(resumed).not.toHaveBeenCalled();
  });

  it("a failed strict ending turns back (the session runs on) only when no quit joined it", async () => {
    const alone = gated(false);
    const resumedAlone = vi.fn();
    const endAlone = makeEndRun({ ...alone, resumed: resumedAlone });
    const r1 = endAlone({ strict: true });
    alone.release();
    await expect(r1).rejects.toThrow("settings not all saved at the end");
    expect(resumedAlone).toHaveBeenCalledTimes(1);

    // a quit joined: the app ends anyway, so the session stays marked clean (no false crash)
    const both = gated(false);
    const resumed = vi.fn();
    const endBoth = makeEndRun({ ...both, resumed });
    const restart = endBoth({ strict: true });
    const quit = endBoth();
    both.release();
    await expect(restart).rejects.toThrow("settings not all saved at the end");
    expect(await quit).toBe(false);
    expect(resumed).not.toHaveBeenCalled();
    expect(both.order.filter((o) => o === "clean")).toEqual(["clean"]);
  });

  it("once an ending is over, the next call runs a new one", async () => {
    const s = steps();
    const endRun = makeEndRun(s);
    await endRun();
    await endRun();
    expect(s.order.filter((o) => o === "clean")).toHaveLength(2);
  });
});

describe("exitAfterEnd", () => {
  it("says the point of no return first, ends the run, tells beforeExit, then exits 0", async () => {
    const s = steps();
    await exitAfterEnd({
      endRun: makeEndRun({ ...s, aboutToExit: () => s.order.push("about to exit") }),
      beforeExit: async (written, error) => {
        s.order.push(`before ${written} ${error}`);
      },
      exit: (code) => s.order.push(`exit ${code}`),
    });
    expect(s.order).toEqual([
      "about to exit",
      "agents",
      "page",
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

  it("a quit a question cancels ends nothing: the session stays running, the agents and writes untouched", async () => {
    const dir = realTempDir("kinetic-end-run-");
    try {
      markRunning(dir);
      let held = true;
      const app = fakeApp({ closeHeld: () => held });
      const s = steps();
      const marker = () => JSON.parse(readFileSync(join(dir, "session.marker"), "utf8")).state;
      holdQuitForWrites(app, makeEndRun({ ...s, markClean: () => markCleanExit(dir) }), {
        closeHeld: () => held,
      });
      app.quit(); // a quit with a question open: the close guard cancels it
      expect(app.closes).toBe(1);
      expect(app.quits).toBe(0);
      expect(s.order).toEqual([]); // no agents stopped, no writes, no log
      expect(marker()).toBe("running");
      held = false; // the user answered the question and quits again: now it ends
      app.quit();
      await vi.waitFor(() => expect(app.quits).toBe(1));
      expect(s.order).toEqual(["agents", "page", "writes", "log"]);
      expect(marker()).toBe("clean");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
    holdQuitForWrites(app, makeEndRun(s), { lettingGo: () => s.order.push("let go") });
    app.quit();
    await vi.waitFor(() => expect(quits).toBe(1));
    // the quit after the wait is told before the windows close (their close then passes)
    expect(s.order).toEqual(["agents", "page", "writes", "log", "clean", "let go"]);
  });

  it("tells `exiting` just before the quit after the ending, never when the app runs on", async () => {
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
    holdQuitForWrites(app, makeEndRun(s), {
      exiting: () => s.order.push("exiting"),
      lettingGo: () => s.order.push("let go"),
    });
    app.quit();
    await vi.waitFor(() => expect(quits).toBe(1));
    expect(s.order).toEqual(["agents", "page", "writes", "log", "clean", "exiting", "let go"]);

    // a question opened (or a launch turned it back) during the ending: the app runs on, so
    // nothing is told
    let held = false;
    const exiting = vi.fn();
    const resumed = vi.fn();
    const b = { ...app };
    let bHandler: ((e: { preventDefault(): void }) => void) | undefined;
    b.on = (_e, fn) => {
      bHandler = fn;
    };
    b.quit = () => bHandler?.({ preventDefault: () => {} });
    holdQuitForWrites(
      b,
      async () => {
        held = true;
      },
      { closeHeld: () => held, exiting, resumed },
    );
    b.quit();
    await vi.waitFor(() => expect(resumed).toHaveBeenCalledTimes(1));
    expect(exiting).not.toHaveBeenCalled();
  });

  it("an ending a launch turned back runs on (resumed, no quit again), as one a question cancelled", async () => {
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
    let back = false;
    const resumed = vi.fn();
    const exiting = vi.fn();
    holdQuitForWrites(
      app,
      async () => {
        back = true;
      },
      { turnedBack: () => back, resumed, exiting },
    );
    app.quit();
    await vi.waitFor(() => expect(resumed).toHaveBeenCalledTimes(1));
    expect(quits).toBe(0);
    expect(exiting).not.toHaveBeenCalled();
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
    holdQuitForWrites(app, () => Promise.reject(new Error("disk gone")), { failed });
    app.quit();
    await vi.waitFor(() => expect(quits).toBe(1));
    expect(failed).toHaveBeenCalledWith("Error: disk gone");
  });
});

describe("boundLogFlush", () => {
  /** A stand-in for the clock: the bound passes when the test says so. */
  const gate = () => {
    let pass = () => {};
    const asked: number[] = [];
    return {
      asked,
      pass: () => pass(),
      wait: (ms: number) => {
        asked.push(ms);
        return new Promise<void>((r) => {
          pass = r;
        });
      },
    };
  };

  it("a log flush that never ends is let go at the bound, and said on stderr", async () => {
    const g = gate();
    const timedOut = vi.fn();
    const bound = flushBoundMs(0, "linux");
    const ended = boundLogFlush(() => new Promise<void>(() => {}), {
      boundMs: bound,
      wait: g.wait,
      timedOut,
    });
    expect(g.asked).toEqual([bound]);
    g.pass();
    await ended;
    expect(timedOut).toHaveBeenCalledWith(bound);
  });

  it("a flush that ends first (or fails) needs no bound and says nothing", async () => {
    const timedOut = vi.fn();
    await boundLogFlush(async () => {}, { boundMs: 1000, wait: gate().wait, timedOut });
    await boundLogFlush(() => Promise.reject(new Error("disk full")), {
      boundMs: 1000,
      wait: gate().wait,
      timedOut,
    });
    expect(timedOut).not.toHaveBeenCalled();
  });
});

describe("holdQuitForWrites and the close guard", () => {
  function app() {
    let handler: ((e: { preventDefault(): void }) => void) | undefined;
    const a = {
      quits: 0,
      on: (_e: "before-quit", fn: (e: { preventDefault(): void }) => void) => {
        handler = fn;
      },
      quit: () => {
        let prevented = false;
        handler?.({ preventDefault: () => (prevented = true) });
        if (!prevented) a.quits++;
      },
    };
    return a;
  }

  it("a guard that throws counts as not held: the ending runs, and it is logged once", async () => {
    const a = app();
    const s = steps();
    const failed = vi.fn();
    holdQuitForWrites(a, makeEndRun(s), {
      closeHeld: () => {
        throw new Error("Object has been destroyed");
      },
      failed,
    });
    a.quit();
    await vi.waitFor(() => expect(a.quits).toBe(1));
    expect(s.order).toEqual(["agents", "page", "writes", "log", "clean"]);
    a.quit();
    await vi.waitFor(() => expect(a.quits).toBe(2));
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith("Error: Object has been destroyed");
  });

  it("a question that opens while the ending runs: the session goes back to running, no re-quit", async () => {
    const a = app();
    let held = false;
    const s = steps();
    const resumed = vi.fn();
    // each ending's writes wait until the test lets them go; `writing` says they have started
    let release = () => {};
    let writing = Promise.resolve();
    let started = () => {};
    const nextWrite = () => {
      writing = new Promise<void>((r) => {
        started = r;
      });
    };
    nextWrite();
    holdQuitForWrites(
      a,
      makeEndRun({
        ...s,
        finishWrites: () =>
          new Promise<boolean>((r) => {
            release = () => r(true);
            started();
          }),
      }),
      { closeHeld: () => held, resumed },
    );
    a.quit();
    await writing;
    held = true; // a question opens during the writes' wait
    release();
    await vi.waitFor(() => expect(resumed).toHaveBeenCalledTimes(1));
    expect(a.quits).toBe(0);
    held = false; // answered: the next quit ends the session again and goes through
    nextWrite();
    a.quit();
    await writing;
    release();
    await vi.waitFor(() => expect(a.quits).toBe(1));
    expect(resumed).toHaveBeenCalledTimes(1);
  });

  it("a resume that throws is logged, never an unhandled rejection", async () => {
    const a = app();
    const failed = vi.fn();
    holdQuitForWrites(a, async () => {}, {
      closeHeld: (() => {
        let asks = 0;
        return () => asks++ > 0; // not held at the quit, held by the ending's end
      })(),
      resumed: () => {
        throw new Error("marker locked");
      },
      failed,
    });
    a.quit();
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("Error: marker locked"));
    expect(a.quits).toBe(0);
  });
});
