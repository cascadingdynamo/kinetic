import { afterEach, describe, expect, it, vi } from "vitest";
import { HeartbeatMonitor, ReopenTimer, RestartPolicy } from "../../src/main/liveness.js";

function clock() {
  let t = 1000;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

/** Advances in checker-sized steps, calling tick() like the interval does; returns the first verdict. */
function run(m: HeartbeatMonitor, c: ReturnType<typeof clock>, ms: number, step = 500) {
  for (let done = 0; done < ms; done += step) {
    c.advance(step);
    const v = m.tick();
    if (v !== undefined) return v;
  }
  return undefined;
}

describe("HeartbeatMonitor", () => {
  it("reports a page that stays silent past the timeout", () => {
    const c = clock();
    const m = new HeartbeatMonitor({ timeoutMs: 5000, tickMs: 500, now: c.now });
    expect(run(m, c, 4500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(5000);
  });

  it("stays quiet while heartbeats arrive", () => {
    const c = clock();
    const m = new HeartbeatMonitor({ timeoutMs: 5000, tickMs: 500, now: c.now });
    for (let i = 0; i < 40; i++) {
      expect(run(m, c, 1000)).toBeUndefined();
      m.beat();
    }
  });

  it("does not blame the page when the checker itself was suspended", () => {
    const c = clock();
    const m = new HeartbeatMonitor({ timeoutMs: 5000, tickMs: 500, now: c.now });
    run(m, c, 1000);
    c.advance(60 * 60 * 1000); // the process slept for an hour
    expect(m.tick()).toBeUndefined();
    // and genuine silence after the resume is still caught
    expect(run(m, c, 4500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(5000);
  });

  // Until the host has drawn its first frame, Chromium may hold the page's main thread while the
  // GPU process starts. From a cold disk that took 5 to 9 s on Ubuntu 24.04 runners (v0.6.0's
  // release smoke): a 5 s limit killed a healthy page and the export failed with exit 70.
  it("allows the longer cold limit until warm(), then the normal one", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    expect(run(m, c, 29500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(30000);
    m.reset();
    m.warm();
    expect(run(m, c, 4500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(5000);
  });

  it("stays warm across reset(): the GPU process outlives a page", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.warm();
    m.reset();
    expect(run(m, c, 5000)).toBe(5000);
  });

  // Every start retry used to get the cold limit again: a page that never became ready took
  // 4 x 30 s + backoff (about 127 s) to give up instead of about 27 s.
  it("gives only the first page the cold limit; later pages get the normal one", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.newPage();
    expect(run(m, c, 29500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(30000);
    // a retry, still without a frame drawn
    m.newPage();
    expect(run(m, c, 4500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(5000);
  });

  it("a resume during the first page keeps its cold limit", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.newPage();
    run(m, c, 2000);
    m.reset();
    expect(run(m, c, 29500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(30000);
  });

  it("reset() starts the count afresh", () => {
    const c = clock();
    const m = new HeartbeatMonitor({ timeoutMs: 5000, tickMs: 500, now: c.now });
    run(m, c, 4500);
    m.reset();
    expect(run(m, c, 4500)).toBeUndefined();
  });
});

describe("RestartPolicy", () => {
  it("backs off for a page that never becomes ready, then gives up", () => {
    const p = new RestartPolicy(3, 1000);
    expect(p.lost(false)).toEqual({ action: "reopen", delayMs: 1000 });
    expect(p.lost(false)).toEqual({ action: "reopen", delayMs: 2000 });
    expect(p.lost(false)).toEqual({ action: "reopen", delayMs: 4000 });
    expect(p.lost(false)).toEqual({ action: "give-up" });
  });

  it("reopens at once after a page that was ready freezes, and ready() resets the count", () => {
    const p = new RestartPolicy(3, 1000);
    p.lost(false);
    p.lost(false);
    p.ready();
    expect(p.lost(true)).toEqual({ action: "reopen", delayMs: 0 });
    expect(p.lost(false)).toEqual({ action: "reopen", delayMs: 1000 });
  });

  it("treats a crash before ready like a freeze before ready (backoff, then give up)", () => {
    // render-process-gone and a missing heartbeat both report the page as lost
    const p = new RestartPolicy(2, 500);
    expect(p.lost(false)).toEqual({ action: "reopen", delayMs: 500 });
    expect(p.lost(false)).toEqual({ action: "reopen", delayMs: 1000 });
    expect(p.lost(false)).toEqual({ action: "give-up" });
  });
});

describe("ReopenTimer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens once after the delay", () => {
    vi.useFakeTimers();
    const t = new ReopenTimer();
    const open = vi.fn();
    t.schedule(1000, open);
    expect(t.pending).toBe(true);
    vi.advanceTimersByTime(999);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(t.pending).toBe(false);
  });

  it("a newer schedule replaces the pending one: never two windows", () => {
    vi.useFakeTimers();
    const t = new ReopenTimer();
    const first = vi.fn();
    const second = vi.fn();
    t.schedule(1000, first);
    t.schedule(2000, second);
    vi.advanceTimersByTime(5000);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("cancel() (a window opened some other way, or close) stops the pending open", () => {
    vi.useFakeTimers();
    const t = new ReopenTimer();
    const open = vi.fn();
    t.schedule(1000, open);
    t.cancel();
    vi.advanceTimersByTime(5000);
    expect(open).not.toHaveBeenCalled();
    expect(t.pending).toBe(false);
  });
});
