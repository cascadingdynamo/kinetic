/**
 * The Timeline's frame ceilings in the real window: playing a 4000-clip project at fit and
 * panning a zoomed 500-clip project, each with no task over 50 ms (3x a 60 fps frame), measured
 * again in a fresh app when there is one (frame-ceiling.ts). The runner runs this file after the
 * rest, with no other test app open (`.alone.test.ts`, #297): with 5 or 6 test apps sharing the
 * CPU every frame doubled, and the ceiling measured them, not the Timeline.
 */
import { writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { OPEN_WAIT_MS, press } from "./app-harness.js";
import { type Frames, longTasks, TRIES } from "./frame-ceiling.js";
import { BIG, clipGrid, STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();

/** Page code that measures `n` animation frames, running `step` at the start of each. */
const measureFrames = (n: number, clips: string, step = "") => `(async () => {
  const long = [];
  const ob = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration); });
  ob.observe({ type: "longtask" });
  const gaps = [];
  let last = performance.now();
  for (let i = 0; i < ${n}; i++) {
    ${step}
    await new Promise((f) => requestAnimationFrame(f));
    const now = performance.now();
    gaps.push(now - last);
    last = now;
  }
  // the last frames' tasks reach the observer
  for (let i = 0; i < 3; i++) await new Promise((f) => requestAnimationFrame(f));
  ob.disconnect();
  gaps.sort((x, y) => x - y);
  return { long, p50: gaps[Math.floor(${n} / 2)], p95: gaps[Math.floor(${n} * 0.95)], max: gaps[${n} - 1],
    clips: document.querySelectorAll('${clips}').length };
})()`;

/** The app on `doc` with its opening over: the Preview's worker has answered that it loaded the
    project. What the app works out from that answer for 4000 clips is one task of its own (55 ms and
    more on a Mac slowed to half speed), not the Timeline's, and a late worker put it in the
    measured second (#413). */
const opened = async (doc: Record<string, unknown>) => {
  const a = await openTimeline(project(doc));
  await a.waitFor(`${STORE}.checksSettled`, {
    label: "the project loaded",
    timeoutMs: OPEN_WAIT_MS,
  });
  await a.settle();
  return a;
};
/** A local perf run (on the Deck) records its numbers: KINETIC_TIMELINE_PERF_OUT=<file>. */
const record = (stats: Frames, suffix = "") => {
  const out = process.env.KINETIC_TIMELINE_PERF_OUT;
  if (out) writeFileSync(`${out}${suffix}`, `${JSON.stringify(stats)}\n`);
};
const CLIPS = `${TL} [data-clip]`;

const slowRunner = process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true";

describe("the Timeline panel's frame ceilings", () => {
  beforeEach((ctx) => {
    if (slowRunner)
      ctx.skip(
        "GitHub's macOS runner is too slow for a 50 ms ceiling: three runs measured playback p95s of 218, 105 and 53 ms (a Mac and the Windows and Linux runners pass)",
      );
  });
  // each try opens a project of its own
  const TIMEOUT_MS = TRIES * INTEGRATION_TIMEOUT_MS;

  it(
    "plays a 4000-clip project at fit with no frame over 3× a 60 fps frame",
    async () => {
      const tries = await longTasks("playback", async () => {
        const a = await opened(clipGrid(40, 100));
        press(a, "Space");
        await a.waitFor(`${STORE}.playback.playing`);
        const stats = (await a.ui(measureFrames(60, CLIPS))) as Frames;
        record(stats, ".play");
        await a.quit("cleanup");
        return stats;
      });
      expect(tries.at(-1), JSON.stringify(tries)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "pans a zoomed 500-clip project with no frame over 3× a 60 fps frame",
    async () => {
      const tries = await longTasks("pan", async () => {
        const a = await opened(BIG);
        // zoomed in to 8 px a frame, then 60 pan steps, one a frame, measured in the page
        await a.ui(`(async () => {
        const lanes = document.querySelector('${TL} [data-viewport]');
        const r = lanes.getBoundingClientRect();
        window.__wheel = (o) => lanes.dispatchEvent(new WheelEvent("wheel",
          { bubbles: true, cancelable: true, clientX: r.x + 10, clientY: r.y + 10, ...o }));
        for (let i = 0; i < 12; i++) window.__wheel({ ctrlKey: true, deltaY: -100 });
        await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
      })()`);
        const pan = "window.__wheel({ deltaX: 60 });";
        const stats = (await a.ui(measureFrames(60, CLIPS, pan))) as Frames;
        record(stats);
        expect(stats.clips).toBeLessThan(500);
        await a.quit("cleanup");
        return stats;
      });
      expect(tries.at(-1), JSON.stringify(tries)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
