import { describe, expect, it } from "vitest";
import {
  snapshotWaits,
  trackMainWork,
  trackSnapshots,
  workTracker,
} from "../integration/main-settled.js";

const later = () => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const p = new Promise<void>((y, n) => {
    resolve = y;
    reject = n;
  });
  return { p, resolve, reject };
};

describe("workTracker", () => {
  it("is idle at once with nothing running", async () => {
    const t = workTracker();
    await t.idle(10);
    expect(t.started()).toBe(0);
  });

  it("counts a promise until it settles, rejected ones too", async () => {
    const t = workTracker();
    const a = later();
    const b = later();
    t.track("state write", a.p);
    t.track("project:open", b.p).catch(() => {});
    expect(t.running()).toEqual(["state write", "project:open"]);
    expect(t.started()).toBe(2);
    const idle = t.idle(1000);
    a.resolve();
    b.reject(new Error("no"));
    await idle;
    expect(t.running()).toEqual([]);
  });

  it("names the work started since a given count, each label once", () => {
    const t = workTracker();
    t.track("state write", Promise.resolve());
    const n = t.started();
    t.track("project:open", Promise.resolve());
    t.track("state write", Promise.resolve());
    t.track("state write", Promise.resolve());
    expect(t.labelsSince(n)).toEqual(["project:open", "state write"]);
    expect(t.labelsSince(t.started())).toEqual([]);
  });

  it("passes plain values through without counting them", () => {
    const t = workTracker();
    expect(t.track("settings:get", 5)).toBe(5);
    expect(t.started()).toBe(0);
  });

  it("idle fails, naming what still runs, when its bound passes", async () => {
    const t = workTracker();
    t.track("stuck", new Promise(() => {}));
    await expect(t.idle(20)).rejects.toThrow("main still busy after 20ms: stuck");
  });
});

describe("trackMainWork", () => {
  it("counts handler calls (not the dialog) and state writes", async () => {
    const t = workTracker();
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipcMain = {
      handle: (ch: string, fn: (...a: unknown[]) => unknown) => void handlers.set(ch, fn),
    };
    const w = later();
    class Store {
      update(_patch: unknown): Promise<void> {
        return w.p;
      }
    }
    trackMainWork(t, ipcMain as never, Store);
    ipcMain.handle("project:open", () => w.p);
    ipcMain.handle("project:openDialog", () => new Promise(() => {}));
    void handlers.get("project:open")?.();
    void handlers.get("project:openDialog")?.();
    void new Store().update({ recent: [] });
    expect(t.running()).toEqual(["project:open", "state write"]);
    w.resolve();
    await t.idle(1000);
  });
});

describe("trackSnapshots", () => {
  it("counts every snapshot taken, in any instance, until it ends", async () => {
    const t = workTracker();
    const w = later();
    class Snapshots {
      take(_why: string): Promise<unknown> {
        return w.p;
      }
    }
    trackSnapshots(t, Snapshots);
    // the open's own runs on after the open answers, and after its project closed
    void new Snapshots().take("open");
    void new Snapshots().take("edit");
    expect(t.running()).toEqual(["snapshot", "snapshot"]);
    w.resolve();
    await t.idle(1000);
  });
});

describe("snapshotWaits", () => {
  it("changes no wait until it lets go; then waits begun before and after it end", async () => {
    const copy = later();
    class Snapshots {
      whenIdle(): Promise<void> {
        return copy.p as Promise<void>;
      }
    }
    const letGo = snapshotWaits(Snapshots);
    let ended = false;
    const before = new Snapshots().whenIdle().then(() => {
      ended = true;
    });
    await new Promise((r) => setImmediate(r));
    expect(ended).toBe(false);
    letGo(); // the copy itself never ends here
    await before;
    await new Snapshots().whenIdle();
  });

  it("a wait nobody let go ends with its snapshot", async () => {
    const copy = later();
    class Snapshots {
      whenIdle(): Promise<void> {
        return copy.p as Promise<void>;
      }
    }
    snapshotWaits(Snapshots);
    const wait = new Snapshots().whenIdle();
    copy.resolve();
    await wait;
  });
});
