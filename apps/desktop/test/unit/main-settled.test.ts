import { describe, expect, it } from "vitest";
import { trackMainWork, workTracker } from "../integration/main-settled.js";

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
    t.track("settings write", a.p);
    t.track("project:open", b.p).catch(() => {});
    expect(t.running()).toEqual(["settings write", "project:open"]);
    expect(t.started()).toBe(2);
    const idle = t.idle(1000);
    a.resolve();
    b.reject(new Error("no"));
    await idle;
    expect(t.running()).toEqual([]);
  });

  it("names the work started since a given count, each label once", () => {
    const t = workTracker();
    t.track("settings write", Promise.resolve());
    const n = t.started();
    t.track("project:open", Promise.resolve());
    t.track("settings write", Promise.resolve());
    t.track("settings write", Promise.resolve());
    expect(t.labelsSince(n)).toEqual(["project:open", "settings write"]);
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
  it("counts handler calls (not the dialog) and settings writes", async () => {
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
    expect(t.running()).toEqual(["project:open", "settings write"]);
    w.resolve();
    await t.idle(1000);
  });
});
