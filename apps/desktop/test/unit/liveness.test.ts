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

  it("counts silence from the latest frame when heartbeats stop", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    run(m, c, 500);
    m.warm();
    expect(run(m, c, 4500)).toBeUndefined();
    m.warm();
    expect(run(m, c, 4500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(5000);
  });

  it("says how late its own checks ran since the last beat: main's event-loop lag", () => {
    const c = clock();
    const m = new HeartbeatMonitor({ timeoutMs: 5000, tickMs: 500, now: c.now });
    run(m, c, 1000);
    expect(m.lagMs).toBe(0);
    c.advance(1700); // main was busy 1.2 s past the tick
    m.tick();
    run(m, c, 1000);
    expect(m.lagMs).toBe(1200);
    m.beat();
    expect(m.lagMs).toBe(0);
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
  it("a page opened after the cold deadline gets the normal limit", () => {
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

  // #37: the cold limit is a deadline from the first page's open, not a first-page flag. A first
  // page that dies fast (a crash, or lost before its first frame) left the retry only 5 s while
  // the GPU process could still be starting.
  it("gives a retry after a fast first-page death the rest of the cold budget", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.newPage();
    run(m, c, 2000); // page 1 dies 2 s in
    c.advance(1000); // the 1 s backoff
    m.newPage(); // opened 3 s after the first page: 27 s of the cold budget are left
    expect(run(m, c, 26500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(27000);
  });

  it("gives each of several retries inside the cold window what is left of it", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.newPage();
    run(m, c, 500); // page 1 dies 0.5 s in
    c.advance(1000); // backoff
    m.newPage(); // opened at 1.5 s: 28.5 s left
    run(m, c, 1000); // page 2 dies 1 s in
    c.advance(2000); // backoff
    m.newPage(); // opened at 4.5 s: 25.5 s left
    expect(run(m, c, 25000)).toBeUndefined();
    expect(run(m, c, 500)).toBe(25500);
  });

  it("never gives a retry less than the normal limit, however late in the cold window", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.newPage();
    run(m, c, 28000);
    m.newPage(); // 2 s of the cold budget left: the normal 5 s still applies
    expect(run(m, c, 4500)).toBeUndefined();
    expect(run(m, c, 500)).toBe(5000);
  });

  it("a retry after warm() gets the normal limit, even inside the cold window", () => {
    const c = clock();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    m.newPage();
    run(m, c, 2000);
    m.warm(); // a frame was drawn: the GPU process is up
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

// The monitor and the restart policy together, as the render host drives them: a host whose
// pages never become ready must give up in about 52 s (docs/guide/rendering.md), whichever way
// its pages fail.
describe("HeartbeatMonitor with RestartPolicy: the give-up bound", () => {
  /**
   * Opens pages until the policy gives up. Each page dies after `diesAfter[i]` ms (a crash) or,
   * when that is undefined, is killed for silence. Returns the time from the first open.
   */
  function giveUpTime(diesAfter: (number | undefined)[]): number {
    const c = clock();
    const start = c.now();
    const m = new HeartbeatMonitor({
      timeoutMs: 5000,
      coldTimeoutMs: 30000,
      tickMs: 500,
      now: c.now,
    });
    const p = new RestartPolicy(3, 1000);
    for (let page = 0; ; page++) {
      m.newPage();
      const death = diesAfter[page];
      if (death === undefined) expect(run(m, c, 60_000)).toBeDefined();
      else expect(run(m, c, death)).toBeUndefined();
      const d = p.lost(false);
      if (d.action === "give-up") return c.now() - start;
      c.advance(d.delayMs);
    }
  }

  it("gives up after 52 s when every page freezes", () => {
    expect(giveUpTime([])).toBe(52000);
  });

  it("never takes longer when early pages die fast", () => {
    for (const pattern of [[500], [500, 500], [500, 500, 500], [28500], [29500]]) {
      expect(giveUpTime(pattern)).toBeLessThanOrEqual(52000);
    }
  });
});
