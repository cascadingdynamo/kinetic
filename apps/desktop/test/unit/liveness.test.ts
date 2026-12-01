import { describe, expect, it } from "vitest";
import { HeartbeatMonitor, RestartPolicy } from "../../src/main/liveness.js";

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
    expect(p.killed(false)).toEqual({ action: "reopen", delayMs: 1000 });
    expect(p.killed(false)).toEqual({ action: "reopen", delayMs: 2000 });
    expect(p.killed(false)).toEqual({ action: "reopen", delayMs: 4000 });
    expect(p.killed(false)).toEqual({ action: "give-up" });
  });

  it("reopens at once after a page that was ready freezes, and ready() resets the count", () => {
    const p = new RestartPolicy(3, 1000);
    p.killed(false);
    p.killed(false);
    p.ready();
    expect(p.killed(true)).toEqual({ action: "reopen", delayMs: 0 });
    expect(p.killed(false)).toEqual({ action: "reopen", delayMs: 1000 });
  });
});
