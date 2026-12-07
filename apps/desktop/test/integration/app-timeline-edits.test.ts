/**
 * The Timeline's edits in the real window (plan Task 28; look pick T3 A): a clip dragged along
 * its lane or onto another, an edge trimmed, and the keyboard twins (S splits at the playhead,
 * Delete deletes, Alt+Arrow nudges), and the magnet's button in the corner. Each gesture is one
 * history entry: one Undo puts it back. A
 * drag over a taken spot shows an outline under the pointer while the clip waits at the nearest
 * legal spot, and lands there. The length fits the final clip (the default): a drag of the last
 * clip changes it while it lasts, and the lanes hold still (release fix C1); so do keys, an outside
 * save and Delete that change it, until Zoom to Fit (re-review I1). Set KINETIC_SHOTS_DIR
 * to save timeline-tail.png, timeline-drag-past-end.png, timeline-dropped-past-end.png and
 * timeline-frame0-zoomed.png there.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
  press,
  slowWritesMs,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit().catch(() => {});
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
/** Set it to also save the drag past the end (before, during, after) there, for a look pass. */
const SHOTS = process.env.KINETIC_SHOTS_DIR;
const ENTRIES = "window.__kineticTest.history.entries().length";
/** The bad toasts' text (a write that failed): the layout hint's toast may show beside them. */
const BAD_TOASTS = `${STORE}.toasts.filter((t) => t.tone === "bad").map((t) => t.text)`;
const TL = '[data-panel-body="timeline"]';
const DOC = `${STORE}.project.load.project`;

const rect = (id: string, from: number, duration: number) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
});

/** main: a 0–30, b 60–90; over: d 40–50; held (locked): empty. 30 fps; the length fits the
    final clip (b's end, 90), the default, so a drag of b changes it while it lasts. */
const EDITS = timelineProject([
  { id: "main", name: "Main", kind: "visual", clips: [rect("a", 0, 30), rect("b", 60, 30)] },
  { id: "over", name: "Over", kind: "visual", clips: [rect("d", 40, 10)] },
  { id: "held", name: "Held", kind: "visual", locked: true, clips: [] },
]);

/** The project folder the last open() made (for an outside save). */
let projectDir = "";

async function open(): Promise<AppHarness> {
  const dir = copyExample();
  projectDir = dir;
  dirs.push(dirname(dir));
  writeFileSync(join(dir, "project.json"), JSON.stringify(EDITS, null, 2));
  const a = await launchApp({ size: [1280, 800], folder: dir });
  apps.push(a);
  await vi.waitFor(async () => expect(await a.ui(`!!${STORE}.project`)).toBe(true), {
    timeout: OPEN_WAIT_MS,
  });
  await a.ui("window.__kineticTest.api.runCommand('window.show.timeline').then(() => 0)");
  await a.waitFor(`!!document.querySelector('${TL} [data-clip="d"]')`);
  // the magnet off: the drags below land where the pointer asks, not on a neighbour's edge
  await a.ui("window.__kineticTest.api.runCommand('timeline.magnet').then(() => 0)");
  await a.settle();
  return a;
}

type Box = { x: number; y: number; w: number; h: number };
const box = (a: AppHarness, sel: string) =>
  a.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`) as Promise<Box>;

/** Pixels a frame in the lanes (the clips are drawn at the view's scale). */
async function ppf(a: AppHarness): Promise<number> {
  return (await box(a, `${TL} [data-clip="a"]`)).w / 30;
}

/** A drag with the left button from page point `from` to `to`, in `n` moves, then release. */
async function drag(
  a: AppHarness,
  from: [number, number],
  to: [number, number],
  hold?: () => Promise<void>,
) {
  const z = await a.zoom();
  const at = (p: [number, number]) => ({ x: Math.round(p[0] * z), y: Math.round(p[1] * z) });
  const p0 = at(from);
  // raw-click: the press that starts a Timeline drag
  a.input({ type: "mouseDown", ...p0, button: "left", clickCount: 1 });
  for (let i = 1; i <= 8; i++) {
    const p = at([from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8]);
    a.input({ type: "mouseMove", ...p, modifiers: ["leftbuttondown"] });
  }
  await a.settle();
  if (hold) await hold();
  a.input({ type: "mouseUp", ...at(to), button: "left", clickCount: 1 });
  await a.settle();
}

const clipOf = (a: AppHarness, track: number, i: number) =>
  a.ui(`${DOC}.tracks[${track}].clips[${i}]`) as Promise<{
    id: string;
    from: number;
    duration: number;
  }>;
/** Undo, once the change is on disk (Undo waits for the write in flight: `canUndo`, history.ts). */
async function undo(a: AppHarness): Promise<void> {
  await a.whenSettled();
  await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
}

describe("Timeline edits", () => {
  it("drags a clip along its lane as one entry: one Undo puts it back", async () => {
    const a = await open();
    const d = await box(a, `${TL} [data-clip="d"]`);
    const k = await ppf(a);
    const c: [number, number] = [d.x + d.w / 2, d.y + d.h / 2];
    await drag(a, c, [c[0] + 20 * k, c[1]]);
    await a.waitFor(`${DOC}.tracks[1].clips[0].from !== 40`);
    expect(Math.abs((await clipOf(a, 1, 0)).from - 60)).toBeLessThanOrEqual(1);
    await undo(a);
    await a.waitFor(`${DOC}.tracks[1].clips[0].from === 40`);
  });

  it("shows an outline under the pointer over a taken spot, and lands at the nearest free one", async () => {
    const a = await open();
    const d = await box(a, `${TL} [data-clip="d"]`);
    const main = await box(a, `${TL} [data-clip="a"]`);
    const k = await ppf(a);
    // d's middle to frame 15 on Main, over a (0–30): it lands at 30, a's end
    const from: [number, number] = [d.x + d.w / 2, d.y + d.h / 2];
    let ghost = false;
    await drag(a, from, [main.x + 20 * k, main.y + main.h / 2], async () => {
      ghost = (await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)) as boolean;
    });
    expect(ghost).toBe(true);
    await a.waitFor(`${DOC}.tracks[0].clips.some((c) => c.id === "d")`);
    const moved = (await a.ui(`${DOC}.tracks[0].clips.find((c) => c.id === "d")`)) as {
      from: number;
    };
    expect(moved.from).toBe(30);
    expect(await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)).toBe(false);
  });

  it("draws no outline while the clip lands where the pointer asks", async () => {
    const a = await open();
    const d = await box(a, `${TL} [data-clip="d"]`);
    const k = await ppf(a);
    const c: [number, number] = [d.x + d.w / 2, d.y + d.h / 2];
    let ghost = true;
    await drag(a, c, [c[0] + 20 * k, c[1]], async () => {
      ghost = (await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)) as boolean;
    });
    expect(ghost).toBe(false);
  });

  it("Esc mid-drag cancels it: nothing written, the clip back, the release does nothing", async () => {
    const a = await open();
    const d = await box(a, `${TL} [data-clip="d"]`);
    const main = await box(a, `${TL} [data-clip="a"]`);
    const k = await ppf(a);
    await drag(
      a,
      [d.x + d.w / 2, d.y + d.h / 2],
      [main.x + 20 * k, main.y + main.h / 2],
      async () => {
        press(a, "Escape");
        await a.waitFor(`${DOC}.tracks[1].clips[0]?.from === 40`);
        expect(await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)).toBe(false);
      },
    );
    await a.whenSettled();
    expect(await clipOf(a, 1, 0)).toMatchObject({ id: "d", from: 40 });
    expect(await a.ui(ENTRIES)).toBe(0);
    expect(await a.ui(BAD_TOASTS)).toEqual([]);
  });

  it("a lost pointer (pointercancel) mid-drag writes nothing", async () => {
    const a = await open();
    const d = await box(a, `${TL} [data-clip="d"]`);
    const k = await ppf(a);
    const c: [number, number] = [d.x + d.w / 2, d.y + d.h / 2];
    await drag(a, c, [c[0] + 20 * k, c[1]], async () => {
      await a.ui(
        `(document.querySelector('${TL} .k-tl-lanes').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })), 0)`,
      );
      await a.waitFor(`${DOC}.tracks[1].clips[0]?.from === 40`);
    });
    await a.whenSettled();
    expect(await clipOf(a, 1, 0)).toMatchObject({ id: "d", from: 40 });
    expect(await a.ui(ENTRIES)).toBe(0);
  });

  it("Delete mid-drag ends the drag: the clip deleted as one entry, no toast", async () => {
    const a = await open();
    await clickOn(a, `${TL} [data-clip="d"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "d"`);
    const d = await box(a, `${TL} [data-clip="d"]`);
    const k = await ppf(a);
    const c: [number, number] = [d.x + d.w / 2, d.y + d.h / 2];
    await drag(a, c, [c[0] + 20 * k, c[1]], async () => {
      press(a, "Delete");
      await a.waitFor(`${DOC}.tracks[1].clips.length === 0`);
    });
    await a.whenSettled();
    expect(await a.ui(`${DOC}.tracks[1].clips.length`)).toBe(0);
    expect(await a.ui(ENTRIES)).toBe(1);
    expect(await a.ui(BAD_TOASTS)).toEqual([]);
    await undo(a);
    await a.waitFor(`${DOC}.tracks[1].clips[0]?.from === 40`);
  });

  it("drags at the zoom-in maximum (64 px a frame)", async () => {
    const a = await open();
    const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
    // in as far as it goes (each step stops at the maximum); the zoom keeps the middle (150)
    for (let i = 0; i < 60; i++) await run("timeline.zoomIn");
    await a.settle();
    // pan back to d (40–50), with room after its start for the drag; it is drawn once near
    const ROOM = 6 * 64;
    const lanes = await box(a, `${TL} .k-tl-lanes`);
    const dAt = () =>
      a.ui(`(() => { const e = document.querySelector('${TL} [data-clip="d"]');
        if (!e) return null; const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`) as Promise<Box | null>;
    for (let i = 0; i < 120; i++) {
      const d = await dAt();
      if (d && d.x >= lanes.x && d.x + ROOM <= lanes.x + lanes.w) break;
      // panLeft shows earlier frames: the clips move right
      await run(!d || d.x < lanes.x ? "timeline.panLeft" : "timeline.panRight");
      await a.settle();
    }
    const d = await dAt();
    expect(d).not.toBeNull();
    if (!d) return;
    expect(d.w / 10).toBeCloseTo(64, 3);
    expect(d.x).toBeGreaterThanOrEqual(lanes.x);
    expect(d.x + ROOM).toBeLessThanOrEqual(lanes.x + lanes.w);
    // grabbed a frame and a half in from its start, moved 3 frames later
    const from: [number, number] = [d.x + 64 * 1.5, d.y + d.h / 2];
    await drag(a, from, [from[0] + 3 * 64, from[1]]);
    await a.waitFor(`${DOC}.tracks[1].clips[0].from !== 40`);
    expect(await clipOf(a, 1, 0)).toMatchObject({ id: "d", from: 43 });
  });

  it("drags the last clip right past the end at Fit: it follows the pointer, nothing rescales", async () => {
    const a = await open();
    expect(await a.ui(`${STORE}.project.length`)).toBe(90);
    const a0 = await box(a, `${TL} [data-clip="a"]`);
    const b = await box(a, `${TL} [data-clip="b"]`);
    const lanes = await box(a, `${TL} .k-tl-lanes`);
    const k = a0.w / 30;
    // room after the end at Fit: b's end plus 40 frames is still in the box
    expect(b.x + b.w + 40 * k).toBeLessThan(lanes.x + lanes.w);
    const c: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    const shot = async (name: string) => {
      if (!SHOTS) return;
      const r = await box(a, TL);
      const png = await a.capture({ x: r.x, y: r.y, width: r.w, height: r.h });
      writeFileSync(join(SHOTS, name), png);
    };
    await shot("timeline-tail.png");
    let during: { a: Box; b: Box; length: number } | null = null;
    await drag(a, c, [c[0] + 40 * k, c[1]], async () => {
      await shot("timeline-drag-past-end.png");
      during = {
        a: await box(a, `${TL} [data-clip="a"]`),
        b: await box(a, `${TL} [data-clip="b"]`),
        length: (await a.ui(`${STORE}.project.length`)) as number,
      };
    });
    if (!during) throw new Error("no hold");
    const d = during as { a: Box; b: Box; length: number };
    // the length followed the preview, the lanes did not: a is where and as wide as it was
    expect(d.length).toBe(130);
    expect(d.a.x).toBeCloseTo(a0.x, 0);
    expect(d.a.w).toBeCloseTo(a0.w, 0);
    expect(Math.abs(d.b.x - (b.x + 40 * k))).toBeLessThanOrEqual(1);
    await a.waitFor(`${DOC}.tracks[0].clips[1].from !== 60`);
    expect(await clipOf(a, 0, 1)).toMatchObject({ id: "b", from: 100 });
    await a.whenSettled();
    await a.settle();
    // the drop past the old end grew the lanes without moving what was under the pointer
    const after = await box(a, `${TL} [data-clip="b"]`);
    expect(Math.abs(after.x - d.b.x)).toBeLessThanOrEqual(1);
    await shot("timeline-dropped-past-end.png");
    expect((await box(a, `${TL} [data-clip="a"]`)).w).toBeCloseTo(a0.w, 0);
  });

  it("drags the last clip left at Fit: it follows the pointer and the lanes keep their scale", async () => {
    const a = await open();
    const a0 = await box(a, `${TL} [data-clip="a"]`);
    const b = await box(a, `${TL} [data-clip="b"]`);
    const k = a0.w / 30;
    const c: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    let during: Box | null = null;
    await drag(a, c, [c[0] - 20 * k, c[1]], async () => {
      during = await box(a, `${TL} [data-clip="a"]`);
    });
    expect((during as Box | null)?.w).toBeCloseTo(a0.w, 0);
    await a.waitFor(`${DOC}.tracks[0].clips[1].from !== 60`);
    expect(await clipOf(a, 0, 1)).toMatchObject({ id: "b", from: 40 });
    await a.whenSettled();
    await a.settle();
    // the shorter project does not rescale the lanes under the pointer that let go
    expect((await box(a, `${TL} [data-clip="a"]`)).w).toBeCloseTo(a0.w, 0);
    const after = await box(a, `${TL} [data-clip="b"]`);
    expect(Math.abs(after.x - (b.x - 20 * k))).toBeLessThanOrEqual(1);
  });

  it("drags the last clip past the end zoomed in: the scale holds and the drop lands", async () => {
    const a = await open();
    const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
    for (let i = 0; i < 3; i++) await run("timeline.zoomIn");
    await a.settle();
    // pan right until b is in the box with room after it
    const lanes = await box(a, `${TL} .k-tl-lanes`);
    const bAt = () =>
      a.ui(`(() => { const e = document.querySelector('${TL} [data-clip="b"]');
        if (!e) return null; const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`) as Promise<Box | null>;
    for (let i = 0; i < 40; i++) {
      const b = await bAt();
      if (b && b.x >= lanes.x && b.x + b.w * 2 <= lanes.x + lanes.w) break;
      await run(!b || b.x < lanes.x ? "timeline.panLeft" : "timeline.panRight");
      await a.settle();
    }
    const b = await bAt();
    if (!b) throw new Error("b not shown");
    const k = b.w / 30;
    const c: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    let during: Box | null = null;
    await drag(a, c, [c[0] + 20 * k, c[1]], async () => {
      during = await bAt();
    });
    const d = during as Box | null;
    expect(d?.w).toBeCloseTo(b.w, 0);
    expect(Math.abs((d?.x ?? 0) - (b.x + 20 * k))).toBeLessThanOrEqual(1);
    await a.waitFor(`${DOC}.tracks[0].clips[1].from !== 60`);
    expect(await clipOf(a, 0, 1)).toMatchObject({ id: "b", from: 80 });
  });

  /**
   * Twenty nudges and a Delete are 21 project writes: in the slow-disk mode each takes
   * PROJECT_WRITE_STEPS slowed steps, so the test's bound and the wait for the twenty queued
   * nudges grow with them (0 extra on a normal disk).
   */
  it("at Fit, nudges, an outside save and Delete of the last clip move nothing else; Zoom to Fit then fits", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(21, Number(process.env.KINETIC_SLOW_IO || 0)),
  }, async () => {
    const a = await open();
    const shownBoxes = async () => ({
      a: await box(a, `${TL} [data-clip="a"]`),
      d: await box(a, `${TL} [data-clip="d"]`),
    });
    const same = (x: Box, y: Box) => {
      expect(x.x).toBeCloseTo(y.x, 0);
      expect(x.w).toBeCloseTo(y.w, 0);
    };
    const first = await shownBoxes();
    const b0 = await box(a, `${TL} [data-clip="b"]`);
    const k = first.a.w / 30;
    await clickOn(a, `${TL} [data-clip="b"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "b"`);
    // ten nudges right, each one longer project (the length fits b): a and d stay put
    for (let i = 1; i <= 10; i++) {
      press(a, "ArrowRight", ["alt"]);
      await a.waitFor(`${DOC}.tracks[0].clips[1].from === ${60 + i}`);
      await a.settle();
      const now = await shownBoxes();
      same(now.a, first.a);
      same(now.d, first.d);
    }
    expect(await a.ui(`${STORE}.project.length`)).toBe(100);
    expect(
      Math.abs((await box(a, `${TL} [data-clip="b"]`)).x - (b0.x + 10 * k)),
    ).toBeLessThanOrEqual(1);
    // and back left: the project shortens, the lanes keep their room and scale
    for (let i = 9; i >= 0; i--) {
      press(a, "ArrowLeft", ["alt"]);
      await a.waitFor(`${DOC}.tracks[0].clips[1].from === ${60 + i}`);
    }
    // the right nudges' writes may still be queued in main (that loop waits only for the page):
    // all twenty are behind this wait on a slow disk
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(20, await a.slowIoMs()));
    await a.settle();
    same((await shownBoxes()).a, first.a);
    // another program saves b far past the end: the lanes grow without moving
    const doc = JSON.parse(JSON.stringify(EDITS));
    doc.tracks[0].clips[1].from = 200;
    writeFileSync(join(projectDir, "project.json"), JSON.stringify(doc, null, 2));
    await a.waitFor(`${DOC}.tracks[0].clips[1].from === 200`);
    await a.settle();
    same((await shownBoxes()).a, first.a);
    same((await shownBoxes()).d, first.d);
    await a.ui(`window.__kineticTest.api.runCommand('timeline.zoomFit').then(() => 0)`);
    await a.settle();
    const fitted = await shownBoxes();
    // Zoom to Fit fitted the grown project once: b (200–230) is in view, a is narrower
    expect(fitted.a.w).toBeLessThan(first.a.w - 1);
    const lanes = await box(a, `${TL} .k-tl-lanes`);
    const b = await box(a, `${TL} [data-clip="b"]`);
    expect(b.x + b.w).toBeLessThanOrEqual(lanes.x + lanes.w);
    // Delete b, the last clip: the project ends at d's end now; nothing moves
    await clickOn(a, `${TL} [data-clip="b"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "b"`);
    press(a, "Delete");
    await a.waitFor(`${DOC}.tracks[0].clips.length === 1`);
    await a.whenSettled();
    await a.settle();
    same((await shownBoxes()).a, fitted.a);
    same((await shownBoxes()).d, fitted.d);
  });

  it("shows a locked track's padlock whole, inside its header", async () => {
    const a = await open();
    const head = await box(a, `${TL} .k-tl-head[data-track="held"]`);
    const lock = await box(a, `${TL} .k-tl-head[data-track="held"] .k-badge`);
    expect(lock.w).toBeGreaterThan(0);
    expect(lock.x + lock.w).toBeLessThanOrEqual(head.x + head.w);
  });

  it("trims an edge by dragging it", async () => {
    const a = await open();
    const b = await box(a, `${TL} [data-clip="b"]`);
    const k = await ppf(a);
    const edge: [number, number] = [b.x + b.w - 2, b.y + b.h / 2];
    await drag(a, edge, [edge[0] + 10 * k, edge[1]]);
    await a.waitFor(`${DOC}.tracks[0].clips[1].duration !== 30`);
    expect(Math.abs((await clipOf(a, 0, 1)).duration - 40)).toBeLessThanOrEqual(1);
    expect((await clipOf(a, 0, 1)).from).toBe(60);
  });

  it("trims the start of a clip at frame 0 from the lanes' left edge, zoomed in", async () => {
    const a = await open();
    const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
    for (let i = 0; i < 3; i++) await run("timeline.zoomIn");
    for (let i = 0; i < 20; i++) await run("timeline.panLeft");
    await a.settle();
    const lanes = await box(a, `${TL} .k-tl-lanes`);
    const clip = await box(a, `${TL} [data-clip="a"]`);
    // frame 0 is the lanes' left edge: a starts there, whole
    expect(clip.x).toBeCloseTo(lanes.x, 0);
    if (SHOTS) {
      const r = await box(a, TL);
      writeFileSync(
        join(SHOTS, "timeline-frame0-zoomed.png"),
        await a.capture({ x: r.x, y: r.y, width: r.w, height: r.h }),
      );
    }
    const k = clip.w / 30;
    const edge: [number, number] = [clip.x + 2, clip.y + clip.h / 2];
    await drag(a, edge, [edge[0] + 5 * k, edge[1]]);
    await a.waitFor(`${DOC}.tracks[0].clips[0].from !== 0`);
    expect(await clipOf(a, 0, 0)).toMatchObject({ id: "a", from: 5, duration: 25 });
  });

  it("splits with S, nudges with Alt+Arrow and deletes with Delete, each one Undo", async () => {
    const a = await open();
    await clickOn(a, `${TL} [data-clip="b"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "b"`);
    await a.ui(`(${STORE}.setFrame(70), 0)`);
    press(a, "S");
    await a.waitFor(`${DOC}.tracks[0].clips.length === 3`);
    await undo(a);
    await a.waitFor(`${DOC}.tracks[0].clips.length === 2`);
    press(a, "ArrowRight", ["alt"]);
    await a.waitFor(`${DOC}.tracks[0].clips[1].from === 61`);
    await undo(a);
    await a.waitFor(`${DOC}.tracks[0].clips[1].from === 60`);
    press(a, "Delete");
    await a.waitFor(`${DOC}.tracks[0].clips.length === 1`);
    await undo(a);
    await a.waitFor(`${DOC}.tracks[0].clips.length === 2`);
  });

  it("shows the magnet's state in the corner; a click toggles it and Space still plays", async () => {
    const a = await open(); // the magnet off
    const magnet = `${TL} [data-command="timeline.magnet"]`;
    expect(await a.ui(`document.querySelector('${magnet}')?.getAttribute('aria-pressed')`)).toBe(
      "false",
    );
    await clickOn(a, magnet);
    await a.waitFor(`document.querySelector('${magnet}').getAttribute('aria-pressed') === 'true'`);
    press(a, "N");
    await a.waitFor(`document.querySelector('${magnet}').getAttribute('aria-pressed') === 'false'`);
    await clickOn(a, magnet);
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`);
  });
});
