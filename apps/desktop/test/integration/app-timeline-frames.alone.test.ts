/**
 * The Timeline's frame ceilings in the real window: playing a 4000-clip project at fit and
 * panning a zoomed 500-clip project, each with no task over 50 ms (3x a 60 fps frame). The
 * runner runs this file after the rest, with no other test app open (`.alone.test.ts`, #297):
 * with 5 or 6 test apps sharing the CPU every frame doubled, and the ceiling measured them, not
 * the Timeline.
 */
import { writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { press } from "./app-harness.js";
import { BIG, clipGrid, STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();

/** Frame gaps over `n` animation frames, and the long tasks (over 50 ms) among them. */
const FRAME_STATS = (n: number) => `(async () => {
  const long = [];
  const ob = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration); });
  ob.observe({ type: "longtask", buffered: false });
  const gaps = [];
  let last = performance.now();
  for (let i = 0; i < ${n}; i++) {
    await new Promise((f) => requestAnimationFrame(f));
    const now = performance.now();
    gaps.push(now - last);
    last = now;
  }
  for (let i = 0; i < 3; i++) await new Promise((f) => requestAnimationFrame(f));
  ob.disconnect();
  gaps.sort((x, y) => x - y);
  return { long, p50: gaps[Math.floor(${n} / 2)], p95: gaps[Math.floor(${n} * 0.95)], max: gaps[${n} - 1],
    clips: document.querySelectorAll('${TL} [data-clip]').length };
})()`;

const slowRunner = process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true";

describe("the Timeline panel's frame ceilings", () => {
  beforeEach((ctx) => {
    if (slowRunner)
      ctx.skip(
        "GitHub's macOS runner is too slow for a 50 ms ceiling: three runs measured playback p95s of 218, 105 and 53 ms (a Mac and the Windows and Linux runners pass)",
      );
  });
  it("plays a 4000-clip project at fit with no frame over 3× a 60 fps frame", async () => {
    const a = await openTimeline(project(clipGrid(40, 100)));
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`);
    const stats = (await a.ui(FRAME_STATS(60))) as {
      long: number[];
      p50: number;
      p95: number;
      max: number;
      clips: number;
    };
    console.log(
      `timeline playback: frame p50 ${stats.p50.toFixed(1)} ms, p95 ${stats.p95.toFixed(1)} ms, max ${stats.max.toFixed(1)} ms, ${stats.clips} clips drawn`,
    );
    const out = process.env.KINETIC_TIMELINE_PERF_OUT;
    if (out) writeFileSync(`${out}.play`, `${JSON.stringify(stats)}\n`);
    expect(stats.long).toEqual([]);
  });

  it("pans a zoomed 500-clip project with no frame over 3× a 60 fps frame", async () => {
    const a = await openTimeline(project(BIG));
    // zoomed in to 8 px a frame, then 60 pan steps, one a frame, measured in the page
    const stats = (await a.ui(`(async () => {
      const lanes = document.querySelector('${TL} [data-viewport]');
      const r = lanes.getBoundingClientRect();
      const wheel = (o) => lanes.dispatchEvent(new WheelEvent("wheel",
        { bubbles: true, cancelable: true, clientX: r.x + 10, clientY: r.y + 10, ...o }));
      for (let i = 0; i < 12; i++) wheel({ ctrlKey: true, deltaY: -100 });
      await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
      const long = [];
      const ob = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration); });
      ob.observe({ type: "longtask", buffered: false });
      const gaps = [];
      let last = performance.now();
      for (let i = 0; i < 60; i++) {
        wheel({ deltaX: 60 });
        await new Promise((f) => requestAnimationFrame(f));
        const now = performance.now();
        gaps.push(now - last);
        last = now;
      }
      // the last frames' tasks reach the observer
      for (let i = 0; i < 3; i++) await new Promise((f) => requestAnimationFrame(f));
      ob.disconnect();
      gaps.sort((x, y) => x - y);
      return { long, p50: gaps[30], p95: gaps[57], max: gaps[59],
        clips: document.querySelectorAll('${TL} [data-clip]').length };
    })()`)) as { long: number[]; p50: number; p95: number; max: number; clips: number };
    console.log(
      `timeline pan: frame p50 ${stats.p50.toFixed(1)} ms, p95 ${stats.p95.toFixed(1)} ms, max ${stats.max.toFixed(1)} ms, ${stats.clips} clips drawn`,
    );
    // a local perf run (on the Deck) records its numbers: KINETIC_TIMELINE_PERF_OUT=<file>
    const out = process.env.KINETIC_TIMELINE_PERF_OUT;
    if (out) writeFileSync(out, `${JSON.stringify(stats)}\n`);
    expect(stats.long).toEqual([]);
    expect(stats.clips).toBeLessThan(500);
  });
});
