/**
 * Ripple edits, edit points and the play range in the real window (plan Task 38; #11, #51, #46):
 * Delete and Close Gap (Shift+Delete) and Ripple Trim Start (Q) are one Undo each; ArrowDown
 * and ArrowUp walk the clip edges; I and O set a range kept in `.kinetic/prefs.json` (project.json
 * untouched), drawn as brackets on the Timeline's ruler and the Preview's scrub bar; playing
 * with Loop stays inside it, and without Loop stops at its out point; a new frame rate keeps it
 * on the clip it was set to, and moves nothing on the Timeline. Set KINETIC_SHOTS_DIR to
 * save play-range-timeline.png and play-range-preview.png there.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ProjectDoc, rescaleFrames } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { setSetting } from "../../src/main/agent-settings.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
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

/** Moving c also moves y on Held back from 70 to 40. */
const grouped = (locked: boolean) =>
  timelineProject([
    {
      id: "main",
      name: "Main",
      kind: "visual",
      clips: [rect("a", 0, 30), rect("b", 30, 30), { ...rect("c", 60, 30), group: "g" }],
    },
    {
      id: "held",
      name: "Held",
      kind: "visual",
      locked,
      clips: [...(locked ? [] : [rect("x", 40, 10)]), { ...rect("y", 70, 10), group: "g" }],
    },
  ]);

const ENTRIES = "window.__kineticTest.history.entries().length";
const BAD_TOASTS = `${STORE}.toasts.filter((t) => t.tone === "bad").map((t) => t.text)`;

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

describe("a refused ripple", () => {
  it.each([true, false])(
    "Shift+Delete, locked=%s: one specific toast and no entry (#336)",
    async (locked) => {
      const dir = project(grouped(locked));
      const a = await openTimeline(dir);
      await a.whenSettled();
      const before = readFileSync(join(dir, "project.json"), "utf8");
      const n0 = (await a.ui(ENTRIES)) as number;
      await clickOn(a, `${TL} [data-clip="b"]`);
      await a.waitFor(`${STORE}.selection.clips.join() === "b"`);
      press(a, "Delete", ["shift"]);
      await a.waitFor(`${BAD_TOASTS}.length > 0`);
      await a.whenSettled();
      const toasts = (await a.ui(BAD_TOASTS)) as string[];
      expect(toasts).toHaveLength(1);
      if (locked) {
        expect(toasts[0]).toMatch(/track “Held” is locked/);
        expect(toasts[0]).toMatch(/Turn off “Lock Track” on “Held”/);
      } else {
        expect(toasts[0]).toMatch(/“y” would overlap “x” on track “Held”/);
      }
      expect(toasts[0]).not.toMatch(/See Output/);
      // refused whole: b still there, nothing moved, no entry, the file untouched
      expect(await a.ui(`${DOC}.tracks[0].clips.map((c) => c.id + c.from).join()`)).toBe(
        "a0,b30,c60",
      );
      expect(await a.ui(ENTRIES)).toBe(n0);
      expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
    },
  );
});

describe("edit points", () => {
  it("a focused Output log keeps ArrowDown: it scrolls, the playhead stays (I1)", async () => {
    const a = await openTimeline(project(PROJECT));
    await frame(a, 0);
    await a.ui(
      "(Array.from({ length: 120 }, (_, i) => window.__kineticTest.appendOutput('line ' + i)), 0)",
    );
    await a.ui("window.__kineticLayout.showPanel('output'), 0");
    const log = "document.querySelector('.k-output-scroll')";
    await a.waitFor(`!!${log} && ${log}.scrollHeight > ${log}.clientHeight`, {
      label: "the Output log scrolls",
    });
    await a.ui(`(${log}.scrollTop = 0, ${log}.focus(), 0)`);
    await a.waitFor(`document.activeElement === ${log} && ${log}.scrollTop === 0`);
    press(a, "ArrowDown");
    await a.waitFor(`${log}.scrollTop > 0`, { label: "ArrowDown scrolled the log" });
    expect(await a.ui(`${STORE}.playback.frame`)).toBe(0);
  });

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
      `JSON.stringify(window.__kineticTest.settings.getValue(${JSON.stringify(RANGE)})) === '{"in":20,"out":50,"fps":30}'`,
    );
    // the brackets, on both rulers
    await a.waitFor(
      `document.querySelectorAll('[role="slider"][aria-label="In Point"]').length === 2`,
    );
    await frame(a, 35); // the playhead away from the brackets
    await a.settle();
    // each bracket's pointer target is at least 24 × 24 px (WCAG 2.5.8): the kit's grab area
    // reaches past the drawn bracket; probed at the target's edges, not its drawn box
    const probe = async () =>
      (await a.ui(`[...document.querySelectorAll('${TL} [role="slider"][aria-label$="Point"]')].map((h) => {
      const r = h.getBoundingClientRect();
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      const on = (x, y) => { const at = document.elementFromPoint(x, y); return at === h || h.contains(at); };
      let left = 0; while (on(cx - left - 1, cy) && left < 40) left++;
      let right = 0; while (on(cx + right + 1, cy) && right < 40) right++;
      let up = 0; while (on(cx, cy - up - 1) && up < 40) up++;
      let down = 0; while (on(cx, cy + down + 1) && down < 40) down++;
      return { w: left + right + 1, h: up + down + 1 };
    })`)) as { w: number; h: number }[];
    const expectRoom = (hits: { w: number; h: number }[]) => {
      expect(hits).toHaveLength(2);
      for (const hit of hits) {
        expect(hit.w).toBeGreaterThanOrEqual(24);
        expect(hit.h).toBeGreaterThanOrEqual(24);
      }
    };
    expectRoom(await probe());
    await a.whenSettled();
    expect(JSON.parse(readFileSync(join(dir, ".kinetic", "prefs.json"), "utf8")).values).toEqual({
      [RANGE]: { in: 20, out: 50, fps: 30 },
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
    // the same with the in point at frame 0, the ruler's very edge (O with no range puts it there)
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(RANGE)}, { in: 0, out: 50 }).then(() => 0)`,
    );
    await a.waitFor(
      `document.querySelector('${TL} [aria-label="In Point"]')?.ariaValueNow === "0"`,
    );
    await a.settle();
    expectRoom(await probe());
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

  it("stays on its clip when the frame rate changes: here, by Undo and by an outside save", async () => {
    const dir = project(PROJECT);
    const a = await openTimeline(dir);
    // on clip b: frames 30 to 59
    await frame(a, 30);
    press(a, "I");
    await frame(a, 59);
    press(a, "O");
    const point = (name: string) =>
      `document.querySelector('${TL} [aria-label="${name} Point"]')?.ariaValueNow`;
    const at = (fps: number, first: number, last: number) =>
      a.waitFor(
        `${STORE}.project.fps === ${fps} && ${point("In")} === "${first}" && ${point("Out")} === "${last}"`,
        { label: `the range at ${fps} fps` },
      );
    await at(30, 30, 59);
    await a.whenSettled();
    const text = readFileSync(join(dir, "project.json"), "utf8");

    await a.ui(
      `window.__kineticTest.history.applyBatch([{ type: "updateSettings", payload: { fps: 24 } }], { by: "you" }).then(() => 0)`,
    );
    await at(24, 24, 47);
    // the playhead, on the out point, kept its time too (59 / 30 s)
    expect(await a.ui(`${STORE}.playback.frame`)).toBe(47);
    await undo(a);
    await at(30, 30, 59);
    expect(await a.ui(`${STORE}.playback.frame`)).toBe(59);
    await a.whenSettled();

    // another program changes the rate as Kinetic does: clip b is on 60 to 119
    const r = rescaleFrames(JSON.parse(text) as ProjectDoc, 30, 60);
    if ("problem" in r) throw new Error(r.problem.message);
    const settings = { ...(r.doc.settings as object), fps: 60 };
    writeFileSync(join(dir, "project.json"), JSON.stringify({ ...r.doc, settings }, null, 2));
    await at(60, 60, 119);
    await a.whenSettled();
    expect(JSON.parse(readFileSync(join(dir, ".kinetic", "prefs.json"), "utf8")).values).toEqual({
      [RANGE]: { in: 60, out: 119, fps: 60 },
    });

    // an agent sets the range beside the open window, then the rate changes: the agent's stays
    const set = await setSetting(
      RANGE,
      { in: 10, out: 40 },
      { userDataDir: dir, projectDir: dir, settings: CORE_SETTINGS },
    );
    expect(set).toMatchObject({ ok: true, written: true });
    await a.ui(
      `window.__kineticTest.history.applyBatch([{ type: "updateSettings", payload: { fps: 30 } }], { by: "you" }).then(() => 0)`,
    );
    await at(30, 10, 40);
    await a.whenSettled();
    expect(JSON.parse(readFileSync(join(dir, ".kinetic", "prefs.json"), "utf8")).values).toEqual({
      [RANGE]: { in: 10, out: 40 },
    });
  });
});

describe("the Timeline's view", () => {
  /** Where clip b, the playhead and the project's end are (px): b is on frames 30 to 60 at 30 fps. */
  const viewOf = async (a: AppHarness) => {
    const [b, line, end] = [
      await rect_(a, `${TL} [data-clip="b"]`),
      await rect_(a, `${TL} [data-playhead]`),
      await rect_(a, `${TL} [data-project-end]`),
    ];
    return [b.x, b.width, line.x, end.x];
  };
  const settings = async (a: AppHarness, payload: { fps?: number; durationFrames?: number }) => {
    await a.ui(
      `window.__kineticTest.history.applyBatch([{ type: "updateSettings", payload: ${JSON.stringify(payload)} }], { by: "you" }).then(() => 0)`,
    );
    if (payload.fps) await a.waitFor(`${STORE}.project.fps === ${payload.fps}`);
    await a.settle();
  };

  it("shows the same stretch at the same place when the frame rate changes, at Fit and zoomed in", async () => {
    const a = await openTimeline(project(PROJECT));
    await frame(a, 40);
    const run = (id: string) =>
      a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
    const places = () => viewOf(a);
    const stays = async (view: string) => {
      const before = await places();
      // each of these rates has a frame at every edge, so only the view could move them
      for (const fps of [60, 15, 30]) {
        await settings(a, { fps });
        const now = await places();
        for (const [i, x] of before.entries())
          expect(
            Math.abs((now[i] ?? 0) - x),
            `${view}, ${fps} fps: ${now} was ${before}`,
          ).toBeLessThan(1);
      }
    };
    await stays("at Fit");
    // the whole length is in view still: zooming out goes no further
    const fitted = await places();
    await run("timeline.zoomOut");
    await a.settle();
    expect(await places()).toEqual(fitted);
    for (let i = 0; i < 3; i++) await run("timeline.zoomIn");
    await a.settle();
    expect((await places())[1]).toBeGreaterThan((fitted[1] ?? 0) * 1.5);
    await stays("zoomed in");
    // an hour: every rate shows it whole, however few pixels a frame that is
    await settings(a, { durationFrames: 108_000 });
    await run("timeline.zoomFit");
    await a.settle();
    const lanes = await rect_(a, `${TL} .k-tl-lanes`);
    expect((await places())[3]).toBeLessThan(lanes.x + lanes.width);
    await stays("an hour at Fit");
  });

  it("holds still when the frame rate changes during a pan or while the Add menu is open", async () => {
    const a = await openTimeline(project(PROJECT));
    for (let i = 0; i < 4; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.zoomIn').then(() => 0)");
    await a.settle();
    const lanes = await rect_(a, `${TL} .k-tl-lanes`);
    const x = Math.round(lanes.x + lanes.width / 2);
    const y = Math.round(lanes.y + lanes.height - 6);
    const near = (now: number[], was: number[]) => {
      for (const [i, n] of was.entries())
        expect(Math.abs((now[i] ?? 0) - n), `${now} was ${was}`).toBeLessThan(1);
    };
    const start = await viewOf(a);
    a.input({ type: "mouseMove", x, y });
    // raw-click: a middle-button press on the lanes, held while the rate changes
    a.input({ type: "mouseDown", x, y, button: "middle", clickCount: 1 });
    const pan = async (dx: number) => {
      a.input({ type: "mouseMove", x: x + dx, y, modifiers: ["middlebuttondown"] });
      await a.settle();
    };
    await pan(-20);
    const panned = await viewOf(a);
    // the project's end: clip b is cut at the lanes' left edge
    expect(panned[3]).toBeCloseTo((start[3] ?? 0) - 20, 0);
    await settings(a, { fps: 60 });
    near(await viewOf(a), panned);
    await pan(-40);
    near(await viewOf(a), panned);
    a.input({ type: "mouseUp", x: x - 40, y, button: "middle", clickCount: 1 });
    await a.settle();
    near(await viewOf(a), panned);

    // the Add menu's outline below the lanes, where nothing pushes it aside
    // raw-click: empty room, which is no element's centre
    a.input({ type: "mouseDown", x, y, button: "right", clickCount: 1 });
    a.input({ type: "mouseUp", x, y, button: "right", clickCount: 1 });
    const ghost = `${TL} .k-tl-ghost`;
    await a.waitFor(`!!document.querySelector('${ghost}')`);
    const asked = await rect_(a, ghost);
    await settings(a, { fps: 30 });
    near([(await rect_(a, ghost)).x], [asked.x]);
  });

  it("comes back at Fit, or at the zoom you chose, when the project grew behind another tab", async () => {
    const a = await openTimeline(project(PROJECT));
    const run = async (id: string) => {
      await a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
      await a.settle();
    };
    const show = async (panel: string, lanes: boolean) => {
      await a.ui(`window.__kineticLayout.showPanel(${JSON.stringify(panel)}), 0`);
      await a.waitFor(`!!document.querySelector('${TL} .k-tl-lanes')?.clientWidth === ${lanes}`);
      await a.settle();
    };
    const growHidden = async (id: string, from: number) => {
      await show("output", false);
      const clip = { type: "addClip", payload: { track: "over", clip: rect(id, from, 60) } };
      await a.ui(
        `window.__kineticTest.history.applyBatch([${JSON.stringify(clip)}], { by: "you" }).then(() => 0)`,
      );
      await a.waitFor(`${STORE}.project.length === ${from + 60}`);
      await a.settle();
      await show("timeline", true);
    };
    for (let i = 0; i < 3; i++) await run("timeline.zoomIn");
    const [x, width] = await viewOf(a);
    await growHidden("far", 300);
    expect((await viewOf(a)).slice(0, 2)).toEqual([x, width]);

    await run("timeline.zoomFit");
    await growHidden("farther", 900);
    const shown = await viewOf(a);
    await run("timeline.zoomFit");
    expect(shown).toEqual(await viewOf(a));
  });
});
