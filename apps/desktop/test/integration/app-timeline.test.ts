/**
 * The Timeline panel in the real window (plan Task 27): the example's tracks and clips at their
 * frames, a click selecting and Shift adding (without taking the focus, so Space still plays), the
 * corner's count badge arriving without moving anything, windowing in a 500-clip project, and a
 * frame-time ceiling while panning it (3× a 60 fps frame: no task over 50 ms). Each test opens its
 * own copy of the example.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import {
  type AppHarness,
  clickOn,
  launchApp,
  OPEN_WAIT_MS,
  press,
  tabInto,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit().catch(() => {});
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
const TL = '[data-panel-body="timeline"]';

/** A copy of the example, or with `doc` as its project.json (written, never read back). */
function project(doc?: Record<string, unknown>): string {
  const dir = copyExample();
  dirs.push(dirname(dir));
  if (doc) writeFileSync(join(dir, "project.json"), JSON.stringify(doc, null, 2));
  return dir;
}

/** `tracks` tracks of `per` Rect clips, 15 frames every 20. */
const grid = (tracks: number, per: number) => ({
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: per * 20, background: "#0b0820" },
  assets: [],
  tracks: Array.from({ length: tracks }, (_, t) => ({
    id: `t${t}`,
    name: `Track ${t}`,
    kind: "visual",
    clips: Array.from({ length: per }, (_, i) => ({
      id: `c${t}_${i}`,
      component: "Rect",
      from: i * 20,
      duration: 15,
      props: {},
    })),
  })),
});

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

/** 10 tracks of 50 Rect clips, 15 frames every 20: 500 clips over 1000 frames. */
const BIG = {
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: 1000, background: "#0b0820" },
  assets: [],
  tracks: Array.from({ length: 10 }, (_, t) => ({
    id: `t${t}`,
    name: `Track ${t}`,
    kind: "visual",
    clips: Array.from({ length: 50 }, (_, i) => ({
      id: `c${t}_${i}`,
      component: "Rect",
      from: i * 20,
      duration: 15,
      props: {},
    })),
  })),
};

async function openTimeline(dir: string, clips = true): Promise<AppHarness> {
  const a = await launchApp({ size: [1280, 800], folder: dir });
  apps.push(a);
  await vi.waitFor(async () => expect(await a.ui(`!!${STORE}.project`)).toBe(true), {
    timeout: OPEN_WAIT_MS,
  });
  await a.ui("window.__kineticTest.api.runCommand('window.show.timeline').then(() => 0)");
  await a.waitFor(`!!document.querySelector('${TL} ${clips ? "[data-clip]" : ".k-tl-body"}')`);
  await a.settle();
  return a;
}

const rectOf = (sel: string) =>
  `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`;
type Box = { x: number; y: number; w: number; h: number };

/** A click with Shift held at the centre of `sel`. */
async function shiftClick(a: AppHarness, sel: string): Promise<void> {
  const c = (await a.ui(rectOf(sel))) as Box;
  const zoom = await a.zoom();
  const x = Math.round((c.x + c.w / 2) * zoom);
  const y = Math.round((c.y + c.h / 2) * zoom);
  a.input({ type: "mouseMove", x, y });
  // raw-click: Shift+click (clickOn sends no modifiers)
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1, modifiers: ["shift"] });
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1, modifiers: ["shift"] });
}

describe("the Timeline panel", () => {
  it("shows the example's tracks by name and its clips at their frames", async () => {
    const a = await openTimeline(project());
    expect(
      await a.ui(`[...document.querySelectorAll('${TL} [data-track]')].map((e) => e.textContent)`),
    ).toEqual(["Background", "Main", "Captions"]);
    // title 0–90, chart 90–360 on Main: chart starts where title ends and is 3 times as wide
    const title = (await a.ui(rectOf(`${TL} [data-clip="title"]`))) as Box;
    const chart = (await a.ui(rectOf(`${TL} [data-clip="chart"]`))) as Box;
    expect(chart.x).toBeCloseTo(title.x + title.w, 0);
    expect(chart.w / title.w).toBeCloseTo(3, 1);
    expect(chart.y).toBe(title.y);
    // a clip's accessible name says its track and frames too (review I5)
    expect(
      await a.ui(
        `document.querySelector('${TL} [data-clip="title"] button').getAttribute('aria-label')`,
      ),
    ).toMatch(/, Main, .+ to .+/);
    // the ruler and the lanes are one width: the ruler's last frame is the lanes' right end
    const lanes = (await a.ui(rectOf(`${TL} [data-viewport]`))) as Box;
    const ruler = (await a.ui(rectOf(`${TL} .k-scrubber`))) as Box;
    expect(ruler.x).toBeCloseTo(lanes.x, 0);
    expect(ruler.w).toBeCloseTo(lanes.w, 0);
  });

  it("zooms out no further than the whole length", async () => {
    const a = await openTimeline(project());
    for (let i = 0; i < 30; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.zoomOut').then(() => 0)");
    await a.settle();
    // the video's whole length still spans the lanes: the last clip ends past their middle
    const lanes = (await a.ui(rectOf(`${TL} [data-viewport]`))) as Box;
    const right = (await a.ui(
      `Math.max(...[...document.querySelectorAll('${TL} [data-clip]')].map((e) => e.getBoundingClientRect().right))`,
    )) as number;
    expect(right).toBeGreaterThan(lanes.x + lanes.w / 2);
  });

  it("never scrolls the lanes against the ruler, even for a clip cut at the right edge", async () => {
    const a = await openTimeline(project());
    for (let i = 0; i < 6; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.zoomIn').then(() => 0)");
    await a.settle();
    const lanes = `document.querySelector('${TL} [data-viewport]')`;
    // zoomed in, the drawn clips (with the margin) reach past the box: there is something to scroll
    expect(await a.ui(`${lanes}.scrollWidth > ${lanes}.clientWidth`)).toBe(true);
    // a clip scrolled into view (find, a script) can't move the lanes against the ruler
    const cut = await a.ui(`(() => {
      const box = ${lanes}.getBoundingClientRect();
      const c = [...document.querySelectorAll('${TL} [data-clip]')].find(
        (e) => e.getBoundingClientRect().right > box.right,
      );
      if (!c) return false;
      c.scrollIntoView({ inline: "end" });
      return true;
    })()`);
    expect(cut).toBe(true);
    expect(await a.ui(`${lanes}.scrollLeft`)).toBe(0);
  });

  it("selects the clicked clip, adds with Shift, and leaves Space to play", async () => {
    const a = await openTimeline(project());
    await clickOn(a, `${TL} [data-clip="title"]`);
    await a.settle();
    expect(await a.ui(`${STORE}.selection.clips`)).toEqual(["title"]);
    await shiftClick(a, `${TL} [data-clip="cap1"]`);
    await a.settle();
    expect(await a.ui(`${STORE}.selection.clips`)).toEqual(["title", "cap1"]);
    expect(
      await a.ui(
        `document.querySelector('${TL} [data-clip="cap1"] button').getAttribute('aria-pressed')`,
      ),
    ).toBe("true");
    // a press takes no focus: Space plays
    expect(await a.ui(`!!document.activeElement?.closest('[data-clip]')`)).toBe(false);
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`);
  });

  it("the keyboard reaches a clip with Tab and selects it with Enter", async () => {
    const a = await openTimeline(project());
    await tabInto(a, `${TL} [data-clip]`);
    const id = await a.ui(`document.activeElement.closest('[data-clip]').dataset.clip`);
    press(a, "Enter");
    await a.waitFor(`${STORE}.selection.clips.join() === ${JSON.stringify(id)}`);
  });

  it("a click after the keyboard selected a clip leaves Space to play", async () => {
    const a = await openTimeline(project());
    await tabInto(a, `${TL} [data-clip]`);
    press(a, "Enter");
    await a.waitFor(`${STORE}.selection.clips.length === 1`);
    await clickOn(a, `${TL} [data-clip="cap1"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "cap1"`);
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`);
    expect(await a.ui(`${STORE}.selection.clips`)).toEqual(["cap1"]);
  });

  it("shows the count of a selection of several without moving anything", async () => {
    const a = await openTimeline(project());
    const parts = [
      `${TL} .k-scrubber`,
      `${TL} [data-viewport]`,
      `${TL} [data-track="main"]`,
      `${TL} [data-clip="title"]`,
      `${TL} [data-clip="chart"]`,
    ];
    const before = await Promise.all(parts.map((p) => a.ui(rectOf(p))));
    expect(await a.ui(`!!document.querySelector('${TL} [data-badge="selected"]')`)).toBe(false);
    await clickOn(a, `${TL} [data-clip="title"]`);
    await shiftClick(a, `${TL} [data-clip="chart"]`);
    await a.waitFor(`!!document.querySelector('${TL} [data-badge="selected"]')`);
    expect(await a.ui(`document.querySelector('${TL} [data-badge="selected"]').textContent`)).toBe(
      "2",
    );
    const after = await Promise.all(parts.map((p) => a.ui(rectOf(p))));
    expect(after).toEqual(before);
  });

  it("says a project has no tracks where it shows, with nothing to scroll", async () => {
    const a = await openTimeline(project({ ...BIG, tracks: [] }), false);
    await a.waitFor(`!!document.querySelector('${TL} .k-empty')`);
    const body = (await a.ui(rectOf(`${TL} .k-tl-body`))) as Box;
    const msg = (await a.ui(rectOf(`${TL} .k-empty`))) as Box;
    expect(msg.y).toBeGreaterThanOrEqual(body.y);
    expect(msg.y + msg.h).toBeLessThanOrEqual(body.y + body.h);
    expect(
      await a.ui(
        `(() => { const b = document.querySelector('${TL} .k-tl-body'); return b.scrollHeight <= b.clientHeight })()`,
      ),
    ).toBe(true);
  });

  it("draws only what shows of a 500-clip project, and the rest as it scrolls into view", async () => {
    const a = await openTimeline(project(BIG));
    const n = (await a.ui(`document.querySelectorAll('${TL} [data-clip]').length`)) as number;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(500);
    expect(await a.ui(`!!document.querySelector('${TL} [data-clip="c9_0"]')`)).toBe(false);
    await a.ui(
      `(() => { const b = document.querySelector('${TL} .k-tl-body'); b.scrollTop = b.scrollHeight; return 0 })()`,
    );
    await a.waitFor(`!!document.querySelector('${TL} [data-clip="c9_0"]')`);
  });

  it("plays a 4000-clip project at fit with no frame over 3× a 60 fps frame", async () => {
    const a = await openTimeline(project(grid(40, 100)));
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
