/**
 * Ripple edits, edit points and the play range in the real window (plan Task 38; #11, #51, #46):
 * Delete and Close Gap (Shift+Delete) and Ripple Trim Start (Q) are one Undo each; ArrowDown
 * and ArrowUp walk the clip edges; I and O set a range kept in `.kinetic/prefs.json` (project.json
 * untouched), drawn as brackets on the Timeline's ruler and the Preview's scrub bar; playing
 * with Loop stays inside it, and without Loop stops at its out point. Set KINETIC_SHOTS_DIR to
 * save play-range-timeline.png and play-range-preview.png there.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type AppHarness, clickOn, press } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const SHOTS = process.env.KINETIC_SHOTS_DIR;
const DOC = `${STORE}.project.load.project`;
const RANGE = "kinetic.preview.playRange";

const rect = (id: string, from: number, duration: number) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
});

/** main: a 0–30, b 30–60, c 60–90; over: d 70–80. 90 frames. */
const PROJECT = timelineProject([
  {
    id: "main",
    name: "Main",
    kind: "visual",
    clips: [rect("a", 0, 30), rect("b", 30, 30), rect("c", 60, 30)],
  },
  { id: "over", name: "Over", kind: "visual", clips: [rect("d", 70, 10)] },
]);

const { project, openTimeline } = timelineWindows();
const undo = (a: AppHarness) =>
  a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
const frame = (a: AppHarness, f: number) => a.ui(`${STORE}.setFrame(${f})`);
const rect_ = async (a: AppHarness, sel: string) =>
  (await a.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`)) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };

describe("ripple edits", () => {
  it("Shift+Delete deletes and closes the gap, Q ripple trims the start, each one Undo", async () => {
    const a = await openTimeline(project(PROJECT));
    await clickOn(a, `${TL} [data-clip="b"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "b"`);
    press(a, "Delete", ["shift"]);
    await a.waitFor(`${DOC}.tracks[0].clips.length === 2 && ${DOC}.tracks[0].clips[1].from === 30`);
    await a.whenSettled();
    await undo(a);
    await a.waitFor(`${DOC}.tracks[0].clips.length === 3 && ${DOC}.tracks[0].clips[2].from === 60`);
    await a.whenSettled();
    // Q: b loses its first 10 frames and keeps its place; c follows
    await frame(a, 40);
    await clickOn(a, `${TL} [data-clip="b"]`);
    press(a, "Q");
    await a.waitFor(
      `${DOC}.tracks[0].clips[1].from === 30 && ${DOC}.tracks[0].clips[1].duration === 20 && ${DOC}.tracks[0].clips[2].from === 50`,
    );
    await a.whenSettled();
    await undo(a);
    await a.waitFor(
      `${DOC}.tracks[0].clips[1].duration === 30 && ${DOC}.tracks[0].clips[2].from === 60`,
    );
  });
});

describe("edit points", () => {
  it("ArrowDown and ArrowUp walk the clip edges on every track", async () => {
    const a = await openTimeline(project(PROJECT));
    await frame(a, 0);
    const walk: number[] = [];
    for (let i = 0; i < 4; i++) {
      const before = (await a.ui(`${STORE}.playback.frame`)) as number;
      press(a, "ArrowDown");
      await a.waitFor(`${STORE}.playback.frame !== ${before}`);
      walk.push((await a.ui(`${STORE}.playback.frame`)) as number);
    }
    expect(walk).toEqual([30, 60, 70, 80]);
    press(a, "ArrowUp");
    await a.waitFor(`${STORE}.playback.frame === 70`);
  });
});

describe("the play range", () => {
  it("I and O set it in .kinetic/prefs.json, project.json untouched, and both rulers show it", async () => {
    const dir = project(PROJECT);
    const a = await openTimeline(dir);
    await a.ui(
      `window.__kineticTest.settings.setValue("kinetic.preview.scrubBar.show", true).then(() => 0)`,
    );
    await a.whenSettled();
    const before = readFileSync(join(dir, "project.json"), "utf8");
    await frame(a, 20);
    press(a, "I");
    await frame(a, 50);
    press(a, "O");
    await a.waitFor(
      `JSON.stringify(window.__kineticTest.settings.getValue(${JSON.stringify(RANGE)})) === '{"in":20,"out":50}'`,
    );
    // the brackets, on both rulers
    await a.waitFor(
      `document.querySelectorAll('[role="slider"][aria-label="In Point"]').length === 2`,
    );
    await a.whenSettled();
    expect(JSON.parse(readFileSync(join(dir, ".kinetic", "prefs.json"), "utf8")).values).toEqual({
      [RANGE]: { in: 20, out: 50 },
    });
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
    if (SHOTS) {
      await frame(a, 35);
      await a.settle();
      writeFileSync(
        join(SHOTS, "play-range-timeline.png"),
        await a.capture(await rect_(a, `${TL} .k-tl-top`)),
      );
      writeFileSync(
        join(SHOTS, "play-range-preview.png"),
        await a.capture(await rect_(a, "[data-scrub]")),
      );
    }
    // Alt+X clears it: no brackets
    press(a, "X", ["alt"]);
    await a.waitFor(`document.querySelectorAll('[aria-label="In Point"]').length === 0`);
  });

  it("plays inside it: Loop wraps there, and without Loop it stops at the out point", async () => {
    const a = await openTimeline(project(PROJECT));
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(RANGE)}, { in: 10, out: 25 }).then(() => 0)`,
    );
    // from outside the range, Play starts at its in point; looping, it never leaves it
    await frame(a, 70);
    await a.ui(`${STORE}.setLoop(true)`);
    // every frame playback shows, kept in the page until it has wrapped twice
    await a.ui(`(() => {
      const seen = (window.__rangeSeen = []);
      window.__rangeOff = window.__kineticPreview.store.subscribe((s) => {
        if (s.playback.playing) seen.push(s.playback.frame);
      });
      return 0;
    })()`);
    press(a, "Space");
    await a.waitFor(
      "window.__rangeSeen.filter((f, i, all) => i > 0 && f < all[i - 1]).length >= 2",
      { label: "playback wrapped twice" },
    );
    press(a, "Space");
    const seen = (await a.ui("(window.__rangeOff(), window.__rangeSeen)")) as number[];
    expect(seen[0]).toBe(10);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...seen)).toBeLessThanOrEqual(25);
    // not looping: it ends on the out point
    await a.ui(`${STORE}.setLoop(false)`);
    await frame(a, 12);
    press(a, "Space");
    await a.waitFor(`!${STORE}.playback.playing && ${STORE}.playback.frame === 25`, {
      label: "stopped at the out point",
    });
  });
});
