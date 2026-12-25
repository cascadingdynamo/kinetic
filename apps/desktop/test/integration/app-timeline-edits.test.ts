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
 * timeline-frame0-zoomed.png there, track-toggles-off.png and track-toggles-on.png (the
 * track headers before and after Hide, Lock and Solo, #55), solo-headers.png and
 * solo-status-bar.png (a soloed track: the others' plain eyes and dim names, the status bar's badge) and
 * timeline-frame0-end.png (the playhead's line at frame 0 and the project's end, #301).
 * Task 34 also captures timeline-keys-{before,during,after,menu,more,reopened}.png.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  editKey,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
  press,
  slowWritesMs,
  typeText,
} from "./app-harness.js";
import { editingSizes, verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { expectNudgeSaves } from "./timeline-saves.js";
import { clearShot, STORE, TL } from "./timeline-window.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup").catch(() => {});
  for (const d of dirs.splice(0)) removeTestDir(d);
});

/** Set it to also save the drag past the end (before, during, after) there, for a look pass. */
const SHOTS = process.env.KINETIC_SHOTS_DIR;
const ENTRIES = "window.__kineticTest.history.entries().length";
/** The bad toasts' text (a write that failed): the layout hint's toast may show beside them. */
const BAD_TOASTS = `${STORE}.toasts.filter((t) => t.tone === "bad").map((t) => t.text)`;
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

async function open(doc = EDITS, size?: [number, number]): Promise<AppHarness> {
  const dir = copyExample();
  projectDir = dir;
  dirs.push(dirname(dir));
  writeFileSync(join(dir, "project.json"), JSON.stringify(doc, null, 2));
  const a = await launchApp({ size: size ?? [1280, 800], folder: dir });
  apps.push(a);
  if (size) await verifyEditingSize(a, size);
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

/** A header toggle's aria-pressed ("true" or "false"). */
const pressed = (track: string, toggle: string) =>
  `document.querySelector('${TL} .k-tl-head[data-track="${track}"] [data-toggle="${toggle}"]').getAttribute("aria-pressed")`;

/** Saves the element's picture to KINETIC_SHOTS_DIR as `name`, when it is set. */
async function shotOf(a: AppHarness, sel: string, name: string) {
  if (!SHOTS) return;
  const r = await box(a, sel);
  writeFileSync(join(SHOTS, name), await a.capture({ x: r.x, y: r.y, width: r.w, height: r.h }));
}

const clipOf = (a: AppHarness, track: number, i: number) =>
  a.ui(`${DOC}.tracks[${track}].clips[${i}]`) as Promise<{
    id: string;
    from: number;
    duration: number;
  }>;
/** Undo, once the change is on disk (Undo waits for the write in flight: `canUndo`, history.ts).
    `boundMs` is the wait's bound when more than one write may still be queued (whenSettled's). */
async function undo(a: AppHarness, boundMs?: number): Promise<void> {
  await a.whenSettled(boundMs);
  await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
}

describe("Timeline edits", () => {
  it.each(editingSizes)(
    "M3 acceptance $title drags a clip along its lane as one entry and Undo restores the file bytes",
    async ({ size }) => {
      const a = await open(EDITS, size);
      const file = join(projectDir, "project.json");
      await a.whenSettled();
      const before = readFileSync(file);
      const count = Number(await a.ui(ENTRIES));
      const d = await box(a, `${TL} [data-clip="d"]`);
      const k = await ppf(a);
      const c: [number, number] = [d.x + d.w / 2, d.y + d.h / 2];
      await drag(a, c, [c[0] + 20 * k, c[1]]);
      await a.waitFor(`${DOC}.tracks[1].clips[0].from !== 40`);
      const moved = (await clipOf(a, 1, 0)).from;
      expect(Math.abs(moved - 60)).toBeLessThanOrEqual(1);
      await a.whenSettled();
      expect(await a.ui(ENTRIES)).toBe(count + 1);
      expect(JSON.parse(readFileSync(file, "utf8")).tracks[1].clips[0].from).toBe(moved);
      await undo(a);
      await a.waitFor(`${DOC}.tracks[1].clips[0].from === 40`);
      await a.whenSettled();
      expect(readFileSync(file).equals(before)).toBe(true);
    },
  );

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

  it("a step of a drag draws the dragged clip again and no other", async () => {
    const a = await open();
    const d = await box(a, `${TL} [data-clip="d"]`);
    const k = await ppf(a);
    const y = d.y + d.h / 2;
    const to = d.x + d.w / 2 + 10 * k;
    // React gives an element it draws again a new props object
    const props = `[...document.querySelectorAll('${TL} [data-clip]')].map((el) =>
      [el.dataset.clip, el[Object.keys(el).find((key) => key.startsWith("__reactProps"))]])`;
    await drag(a, [d.x + d.w / 2, y], [to, y], async () => {
      await a.ui(`(window.__drawnProps = new Map(${props}), 0)`);
      const from = (await clipOf(a, 1, 0)).from;
      a.moveHeld([to + 5 * k, y]);
      await a.waitFor(`${DOC}.tracks[1].clips[0].from !== ${from}`);
      await a.settle();
      expect(
        await a.ui(`${props}.map(([id, p]) => [id, !!p && p === window.__drawnProps.get(id)])`),
      ).toEqual([
        ["a", true],
        ["b", true],
        ["d", false],
      ]);
    });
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

  const NUDGES_EACH_WAY = 10;
  /**
   * Twenty nudges and a Delete are 21 project writes. In slow-disk mode the outer bound
   * allows for all of them, and the wait for progress allows for one at a time.
   */
  it("at Fit, nudges, an outside save and Delete of the last clip move nothing else; Zoom to Fit then fits", {
    timeout:
      INTEGRATION_TIMEOUT_MS +
      slowWritesMs(2 * NUDGES_EACH_WAY + 1, Number(process.env.KINETIC_SLOW_IO || 0)),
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
    const nudgesSaved = await expectNudgeSaves(a, "b", 2 * NUDGES_EACH_WAY);
    // ten nudges right, each one longer project (the length fits b): a and d stay put
    for (let i = 1; i <= NUDGES_EACH_WAY; i++) {
      press(a, "ArrowRight", ["alt"]);
      await a.waitFor(`${DOC}.tracks[0].clips[1].from === ${60 + i}`);
      await a.settle();
      const now = await shownBoxes();
      same(now.a, first.a);
      same(now.d, first.d);
    }
    expect(await a.ui(`${STORE}.project.length`)).toBe(100);
    expect(
      Math.abs((await box(a, `${TL} [data-clip="b"]`)).x - (b0.x + NUDGES_EACH_WAY * k)),
    ).toBeLessThanOrEqual(1);
    // and back left: the project shortens, the lanes keep their room and scale
    for (let i = NUDGES_EACH_WAY - 1; i >= 0; i--) {
      press(a, "ArrowLeft", ["alt"]);
      await a.waitFor(`${DOC}.tracks[0].clips[1].from === ${60 + i}`);
    }
    // The loops wait only for the page. Drain the queued writes before the outside save.
    const start = Date.now();
    const observations = await nudgesSaved();
    const saved = Date.now();
    await a.whenSettled();
    if (process.platform === "win32" && process.env.CI) {
      console.info(
        `Timeline nudges: ${observations} History updates observed in ${saved - start}ms, settled in ${Date.now() - saved}ms more`,
      );
    }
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

  it("shows a locked track's lock toggle whole, inside its header, pressed", async () => {
    const a = await open();
    const head = await box(a, `${TL} .k-tl-head[data-track="held"]`);
    const lock = await box(a, `${TL} .k-tl-head[data-track="held"] [data-toggle="lock"]`);
    expect(lock.w).toBeGreaterThan(0);
    expect(lock.x + lock.w).toBeLessThanOrEqual(head.x + head.w);
    expect(await a.ui(`${pressed("held", "lock")}`)).toBe("true");
  });

  /**
   * Drain startup separately so loading settings and saving the magnet preference don't
   * consume the first edit's wait. Hide and Lock each write project.json, Solo writes
   * .kinetic/prefs.json, and each Undo writes project.json again.
   */
  it("hide and lock are one entry each, saved in project.json; Undo takes each back; nothing moves (#55)", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(8, Number(process.env.KINETIC_SLOW_IO || 0)),
  }, async () => {
    const a = await open();
    const slow = await a.slowIoMs();
    const oneWrite = INPUT_WAIT_MS + slowWritesMs(1, slow);
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(2, slow));
    const heads = () =>
      a.ui(`[...document.querySelectorAll('${TL} .k-tl-head .k-tl-name, ${TL} .k-tl-head [data-toggle]')]
        .map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); })`);
    const before = await heads();
    await shotOf(a, `${TL} .k-tl-heads`, "track-toggles-off.png");
    const n0 = (await a.ui(ENTRIES)) as number;
    async function toggle(track: string, action: string) {
      await clickOn(a, `${TL} .k-tl-head[data-track="${track}"] [data-toggle="${action}"]`);
      await a.waitFor(`${pressed(track, action)} === "true"`);
    }
    await toggle("over", "hide");
    // A pressed toggle can precede its saved change in History.
    await a.whenSettled(oneWrite);
    expect(await a.ui(ENTRIES)).toBe(n0 + 1);
    await toggle("main", "lock");
    await a.whenSettled(oneWrite);
    expect(await a.ui(ENTRIES)).toBe(n0 + 2);
    await toggle("main", "solo");
    await a.whenSettled(oneWrite);
    const on = JSON.parse(readFileSync(join(projectDir, "project.json"), "utf8"));
    expect(on.tracks[1].hidden).toBe(true);
    expect(on.tracks[0].locked).toBe(true);
    await shotOf(a, `${TL} .k-tl-heads`, "track-toggles-on.png");
    expect(await heads()).toEqual(before);
    expect(await a.ui(ENTRIES)).toBe(n0 + 2);
    // the hidden track's name dims: the Preview doesn't draw it
    expect(
      await a.ui(`document.querySelector('${TL} .k-tl-head[data-track="over"]').dataset.shown`),
    ).toBe("off");
    await undo(a);
    await a.waitFor(`${pressed("main", "lock")} === "false"`);
    await undo(a, oneWrite); // after the first undo's write
    await a.waitFor(`${pressed("over", "hide")} === "false"`);
    await a.whenSettled(oneWrite); // the second undo's write is done
    const off = JSON.parse(readFileSync(join(projectDir, "project.json"), "utf8"));
    expect(off.tracks[1].hidden).toBeUndefined();
    expect(off.tracks[0].locked).toBeUndefined();
    expect(await heads()).toEqual(before);
  });

  it("solo is this computer's view: in .kinetic/prefs.json, never project.json or the history (#55)", async () => {
    const a = await open();
    const disk = () => readFileSync(join(projectDir, "project.json"), "utf8");
    await a.whenSettled(); // nothing of the open is still writing
    const was = disk();
    const n0 = (await a.ui(ENTRIES)) as number;
    await clickOn(a, `${TL} .k-tl-head[data-track="main"] [data-toggle="solo"]`);
    await a.waitFor(`${pressed("main", "solo")} === "true"`);
    await a.whenSettled(); // the setting's write is done
    const prefs = readFileSync(join(projectDir, ".kinetic", "prefs.json"), "utf8");
    expect(JSON.parse(prefs)).toMatchObject({ values: { "kinetic.timeline.solo": ["main"] } });
    expect(disk()).toBe(was);
    expect(await a.ui(ENTRIES)).toBe(n0);
    // the other visual tracks dim: the Preview draws only the soloed one
    expect(
      await a.ui(`document.querySelector('${TL} .k-tl-head[data-track="over"]').dataset.shown`),
    ).toBe("off");
    expect(
      await a.ui(`document.querySelector('${TL} .k-tl-head[data-track="main"]').dataset.shown`),
    ).toBeUndefined();
    await clickOn(a, `${TL} .k-tl-head[data-track="main"] [data-toggle="solo"]`);
    await a.waitFor(`${pressed("main", "solo")} === "false"`);
    await a.whenSettled();
    expect(disk()).toBe(was);
  });

  it("solo shows in the status bar with the Timeline closed and after a relaunch; its click turns solo off (#55)", async () => {
    const a = await open();
    const SOLO = '.k-statusbar [data-status="solo"]';
    // its slot is there with nothing soloed: the badge coming moves nothing
    expect(await a.ui(`!!document.querySelector('${SOLO}')`)).toBe(true);
    expect(await a.ui(`!!document.querySelector('${SOLO} [data-badge="solo"]')`)).toBe(false);
    const slot = await box(a, SOLO);
    await clickOn(a, `${TL} .k-tl-head[data-track="main"] [data-toggle="solo"]`);
    await a.waitFor(`!!document.querySelector('${SOLO} [data-badge="solo"]')`);
    await a.whenSettled();
    expect(await box(a, SOLO)).toEqual(slot);
    const said = `document.querySelector('${SOLO} button').getAttribute("aria-label")`;
    // its words: the per-kind rule, and what the click does (solo has no undo)
    expect(await a.ui(said)).toBe(
      "Solo changes the Preview only; exports include every track. Click to end solo",
    );
    expect(await a.ui(`document.querySelector('${SOLO} .k-badge-count').textContent`)).toBe("1");
    // the other visual tracks: a dim name and the header's description say why; their Hide
    // Track shows only their own flag, a plain eye, unpressed (review R-I1: a struck eye
    // invited a click that hides the track in the export too)
    const over = `${TL} .k-tl-head[data-track="over"]`;
    const overIcon = `document.querySelector('${over} [data-toggle="hide"]').dataset.icon`;
    expect(await a.ui(overIcon)).toBe("on");
    expect(await a.ui(pressed("over", "hide"))).toBe("false");
    expect(await a.ui(`document.querySelector('${over}').dataset.shown`)).toBe("off");
    expect(
      await a.ui(`document.getElementById(document.querySelector('${over}')
        .getAttribute("aria-describedby")).textContent`),
    ).toBe("Not drawn in the Preview: Main is soloed");
    await shotOf(a, `${TL}`, "solo-headers.png");
    await shotOf(a, ".k-statusbar", "solo-status-bar.png");
    // its click does what it says: hides Over, in project.json, and only then strikes the eye
    await clickOn(a, `${over} [data-toggle="hide"]`);
    await a.waitFor(`${pressed("over", "hide")} === "true"`);
    expect(await a.ui(overIcon)).toBe("off");
    await a.whenSettled(); // the hide's write is done
    expect(
      JSON.parse(readFileSync(join(projectDir, "project.json"), "utf8")).tracks[1].hidden,
    ).toBe(true);
    // the Timeline closed: the badge stays (the Preview still shows only Main)
    await a.ui(`window.__kineticLayout.closePanel("timeline"); 0`);
    await a.waitFor(`!document.querySelector('${TL}')`);
    expect(await a.ui(`!!document.querySelector('${SOLO} [data-badge="solo"]')`)).toBe(true);
    // a relaunch: solo is kept in .kinetic/prefs.json, and so is the badge
    await a.whenSettled();
    await a.quit();
    apps.splice(apps.indexOf(a), 1);
    const b = await launchApp({ size: [1280, 800], folder: projectDir });
    apps.push(b);
    await vi.waitFor(async () => expect(await b.ui(`!!${STORE}.project`)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    await b.waitFor(`!!document.querySelector('${SOLO} [data-badge="solo"]')`);
    // its click runs Turn Off Solo: the badge goes, prefs.json keeps no solo
    await clickOn(b, `${SOLO} button`);
    await b.waitFor(`!document.querySelector('${SOLO} [data-badge="solo"]')`);
    await b.whenSettled();
    const prefs = join(projectDir, ".kinetic", "prefs.json");
    const values = existsSync(prefs)
      ? (JSON.parse(readFileSync(prefs, "utf8")) as { values?: Record<string, unknown> }).values
      : undefined;
    expect(values?.["kinetic.timeline.solo"]).toBeUndefined();
  });

  it("hide and mute show a plain eye or speaker while off, struck through only while on (#55)", async () => {
    const a = await open();
    const icon = (track: string) =>
      a.ui(
        `document.querySelector('${TL} .k-tl-head[data-track="${track}"] [data-toggle="hide"]').dataset.icon`,
      );
    expect(await icon("over")).toBe("on");
    await clickOn(a, `${TL} .k-tl-head[data-track="over"] [data-toggle="hide"]`);
    await a.waitFor(`${pressed("over", "hide")} === "true"`);
    expect(await icon("over")).toBe("off");
  });

  it("at frame 0 the playhead's line is whole inside the lanes; a faint line marks the project's end (#301)", async () => {
    const a = await open();
    await a.ui("window.__kineticTest.api.runCommand('playback.start').then(() => 0)");
    await a.waitFor(`${STORE}.playback.frame === 0`);
    await a.settle();
    const lanes = await box(a, `${TL} .k-tl-lanes`);
    const line = await box(a, `${TL} [data-playhead]`);
    // the whole line in the lanes, its middle 1 px in (it is 2 px wide)
    expect(line.x).toBeGreaterThanOrEqual(lanes.x);
    expect(line.x + line.w / 2 - lanes.x).toBeCloseTo(1, 1);
    // the end: at the project's length (90, b's end), where b's right edge is
    const end = await box(a, `${TL} [data-project-end]`);
    expect(
      await a.ui(`document.querySelector('${TL} [data-project-end]').dataset.projectEnd`),
    ).toBe("90");
    const b = await box(a, `${TL} [data-clip="b"]`);
    expect(Math.abs(end.x + end.w / 2 - (b.x + b.w))).toBeLessThanOrEqual(1);
    // faint: not the playhead's accent
    expect(
      await a.ui(`getComputedStyle(document.querySelector('${TL} [data-project-end]')).backgroundColor !==
        getComputedStyle(document.querySelector('${TL} [data-playhead]')).backgroundColor`),
    ).toBe(true);
    await shotOf(a, `${TL}`, "timeline-frame0-end.png");
  });

  it("a locked track's clip refuses Delete and a nudge: the toast names the track and the lock, the lock flashes (#55)", async () => {
    const a = await open();
    const before = (await a.ui(ENTRIES)) as number;
    await clickOn(a, `${TL} .k-tl-head[data-track="main"] [data-toggle="lock"]`);
    // the lock's own entry lands with main's answer, after the toggle shows pressed
    await a.waitFor(`${ENTRIES} === ${before + 1}`);
    expect(await a.ui(pressed("main", "lock"))).toBe("true");
    const n0 = before + 1;
    await clickOn(a, `${TL} [data-clip="b"]`);
    press(a, "Delete");
    await a.waitFor(`${BAD_TOASTS}.length > 0`);
    const toasts = (await a.ui(BAD_TOASTS)) as string[];
    expect(toasts.at(-1)).toMatch(/track “Main” is locked/);
    expect(toasts.at(-1)).toMatch(/Turn off “Lock Track” on “Main”, then try again/);
    expect(
      await a.ui(`!!document.querySelector('${TL} .k-tl-head[data-track="main"] [data-cue-lock]')`),
    ).toBe(true);
    expect(await a.ui(`${DOC}.tracks[0].clips.map((c) => c.id)`)).toEqual(["a", "b"]);
    expect(await a.ui(ENTRIES)).toBe(n0);
  });

  it("a drag of a locked track's clip moves nothing: outline, tinted lane, the lock flashes, one toast (#55)", async () => {
    const a = await open();
    const before = (await a.ui(ENTRIES)) as number;
    await clickOn(a, `${TL} .k-tl-head[data-track="main"] [data-toggle="lock"]`);
    // the lock's own entry lands with main's answer, after the toggle shows pressed
    await a.waitFor(`${ENTRIES} === ${before + 1}`);
    expect(await a.ui(pressed("main", "lock"))).toBe("true");
    const n0 = before + 1;
    // every cue the header shows (each is a new number), for the one-cue-per-gesture check
    await a.ui(`(() => { window.__lockCues = new Set();
      const seen = () => document.querySelectorAll('${TL} [data-cue-lock]')
        .forEach((e) => window.__lockCues.add(e.dataset.cueLock));
      new MutationObserver(seen).observe(document.querySelector('${TL}'),
        { subtree: true, childList: true, attributes: true }); return 0; })()`);
    const b = await box(a, `${TL} [data-clip="b"]`);
    const c: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    let during = { ghost: false, refused: false, cue: false, from: -1 };
    await drag(a, c, [c[0] + 60, c[1]], async () => {
      during = (await a.ui(`({
        ghost: !!document.querySelector('${TL} .k-tl-ghost'),
        refused: !!document.querySelector('${TL} .k-tllane--refused'),
        cue: !!document.querySelector('${TL} .k-tl-head[data-track="main"] [data-cue-lock]'),
        from: ${DOC}.tracks[0].clips[1].from,
      })`)) as typeof during;
    });
    expect(during).toEqual({ ghost: true, refused: true, cue: true, from: 60 });
    await a.waitFor(`${BAD_TOASTS}.length > 0`);
    expect(((await a.ui(BAD_TOASTS)) as string[]).length).toBe(1);
    await a.whenSettled();
    // one cue for one refused gesture: the release's refusal doesn't show it again
    expect(await a.ui("window.__lockCues.size")).toBe(1);
    expect((await clipOf(a, 0, 1)).from).toBe(60);
    expect(await a.ui(ENTRIES)).toBe(n0);
  });

  it("under reduced motion the lock's outline shows still, without the fade, then goes (#55)", async () => {
    const a = await open();
    await a.reducedMotion(true);
    // Held is locked but empty: a refused change needs Main locked
    const before = (await a.ui(ENTRIES)) as number;
    await clickOn(a, `${TL} .k-tl-head[data-track="main"] [data-toggle="lock"]`);
    await a.waitFor(`${ENTRIES} === ${before + 1}`);
    await clickOn(a, `${TL} [data-clip="b"]`);
    press(a, "Delete");
    const cue = `document.querySelector('${TL} .k-tl-head[data-track="main"] [data-cue-lock]')`;
    await a.waitFor(`!!${cue}`);
    expect(
      await a.ui(`[getComputedStyle(${cue}).animationName, getComputedStyle(${cue}).opacity]`),
    ).toEqual(["none", "1"]);
    // it goes after LOCK_CUE_MS (1 s)
    await a.waitFor(`!${cue}`, { label: "the lock's outline went" });
  });

  it("the toggles work from the keyboard and say their state: a group per track, pressed (#55)", async () => {
    const a = await open();
    const hide = `${TL} .k-tl-head[data-track="over"] [data-toggle="hide"]`;
    expect(
      await a.ui(`(() => { const g = document.querySelector('${TL} .k-tl-head[data-track="over"]');
        return [g.getAttribute("role"), g.getAttribute("aria-label")]; })()`),
    ).toEqual(["group", "Over"]);
    expect(await a.ui(`document.querySelector('${hide}').getAttribute("aria-label")`)).toBe(
      "Hide Track",
    );
    // Tab from the track above's Lock Track reaches it: the keyboard's focus, so Enter and Space
    // press it (after a mouse click Space would play)
    await a.ui(
      `document.querySelector('${TL} .k-tl-head[data-track="main"] [data-toggle="lock"]').focus()`,
    );
    press(a, "Tab");
    await a.waitFor(`document.activeElement === document.querySelector('${hide}')`);
    press(a, "Enter");
    await a.waitFor(`${pressed("over", "hide")} === "true"`);
    press(a, "Space");
    await a.waitFor(`${pressed("over", "hide")} === "false"`);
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

/** Task 34. The first X key starts with a custom curve. Y moves with it only
    when selected. The other X key must stay put, even in the drag preview. */
describe("Timeline keyframes", () => {
  const keyed = timelineProject([
    {
      id: "main",
      name: "Main",
      kind: "visual",
      clips: [
        {
          ...rect("a", 0, 30),
          transform: {
            x: {
              keyframes: [
                {
                  id: "startX",
                  frame: 4,
                  value: 120,
                  easing: { cubicBezier: [0.1, 0.2, 0.3, 0.4] },
                },
                { id: "endX", frame: 21, value: 720 },
              ],
            },
            y: { keyframes: [{ id: "startY", frame: 13, value: 320 }] },
          },
        },
        rect("b", 60, 30),
      ],
    },
    { id: "over", name: "Over", kind: "visual", clips: [rect("d", 40, 10)] },
  ]);
  const body = `${TL} [data-clip="a"] .k-tlclip-body`;
  const mark = (id: string) => `${body} [data-key="${id}"]`;
  const rowMark = (id: string) => `${TL} [data-clip="a"] .k-tlclip-row [data-key="${id}"]`;
  const transform = `${DOC}.tracks[0].clips[0].transform`;
  const frames = `[...${transform}.x.keyframes,...${transform}.y.keyframes].map(k=>k.frame).join()`;
  const selected = `${STORE}.selection.keyframes.join()`;
  const field = ".k-menu input";
  const editing = `document.activeElement?.matches('${field}')`;
  const buttonFocus = `document.activeElement?.matches('${body}')`;
  const more = '[role="menuitem"][aria-haspopup="menu"]';
  const extra = '.k-menu[aria-label="More Easing"]';
  const shot = async (a: AppHarness, stage: string) => {
    if (!SHOTS) return;
    if (stage === "reopened") await clearShot(a);
    if (stage === "menu" || stage === "more")
      await a.waitFor(ANIMATIONS_DONE, { label: "key menu animation finished" });
    await a.settle();
    writeFileSync(join(SHOTS, `timeline-keys-${stage}.png`), await a.capture());
  };
  const ready = async () => {
    const a = await open(keyed);
    if (SHOTS) await clearShot(a);
    await a.waitFor(`!!document.querySelector('${mark("startX")}')`);
    await a.whenSettled();
    return a;
  };
  it("previews just the selected rows, writes once on release and undoes the whole drag", async () => {
    const a = await ready();
    await clickOn(a, mark("startX"));
    await a.waitFor(`${selected}==="startX"`);
    await clickOn(a, `${TL} [aria-label="Show Keyframe Rows"]`);
    await a.waitFor(`!!document.querySelector('${rowMark("startY")}')`);
    await clickOn(a, rowMark("startY"), { modifiers: ["shift"] });
    await a.waitFor(`${selected}==="startX,startY"`);
    const file = join(projectDir, "project.json");
    await a.whenSettled();
    const before = readFileSync(file, "utf8");
    const count = await a.ui(ENTRIES);
    const r = await box(a, rowMark("startX"));
    const x = r.x + r.w / 2;
    const y = r.y + r.h / 2;
    const delta = 3 * (await ppf(a));
    await shot(a, "before");
    await drag(a, [x, y], [x + delta, y], async () => {
      await a.waitFor(`${frames}==="7,21,16"`);
      await a.whenSettled();
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(await a.ui(ENTRIES)).toBe(count);
      expect((await box(a, rowMark("startX"))).x).toBeCloseTo(r.x + delta, 0);
      await shot(a, "during");
    });
    await a.waitFor(`${ENTRIES}===${Number(count) + 1}`);
    await a.whenSettled();
    const moved = JSON.parse(readFileSync(file, "utf8")).tracks[0].clips[0].transform;
    await shot(a, "after");
    expect(await a.ui(frames)).toBe("7,21,16");
    expect(moved.x.keyframes[0]).toEqual({
      id: "startX",
      frame: 7,
      value: 120,
      easing: { cubicBezier: [0.1, 0.2, 0.3, 0.4] },
    });
    expect(moved.y.keyframes[0]).toEqual({ id: "startY", frame: 16, value: 320 });
    await undo(a);
    await a.waitFor(`${frames}==="4,21,13"`);
    await a.whenSettled();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(JSON.parse(before));
  });

  it("names each row in the header as the Inspector does, and lights a chosen key's value (#685)", async () => {
    const key = (id: string, frame: number) => ({ keyframes: [{ id, frame, value: 1 }] });
    const a = await open(
      timelineProject([
        {
          id: "main",
          name: "Main",
          kind: "visual",
          clips: [
            {
              ...rect("a", 0, 30),
              // out of the Inspector's order; no key at frame 15, where a click on the clip lands
              transform: { opacity: key("kO", 5), x: key("kX", 10) },
              modifiers: [
                { id: "m1", type: "Shadow", props: { blur: key("kS", 25) } },
                { id: "m2", type: "Blur", props: { radius: key("kB", 20) } },
              ],
            },
          ],
        },
        { id: "over", name: "Over", kind: "visual", clips: [rect("d", 40, 10)] },
      ]),
    );
    await a.ui("window.__kineticTest.api.runCommand('window.show.inspector').then(() => 0)");
    await clickOn(a, `${TL} [data-clip="a"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "a"`);
    const header = await box(a, `${TL} .k-tl-head[data-track="main"]`);
    await clickOn(a, `${TL} [aria-label="Show Keyframe Rows"]`);
    const NAMES = `${TL} .k-tl-rowname`;
    await a.waitFor(`document.querySelectorAll('${NAMES}').length === 4`);
    await a.settle();
    expect(
      await a.ui(`[...document.querySelectorAll('${NAMES}')].map((n) => n.textContent)`),
    ).toEqual(["X", "Opacity", "Blur of Shadow", "Radius of Blur"]);
    // the header stayed, and each name is beside its own marks
    expect(await box(a, `${TL} .k-tl-head[data-track="main"]`)).toEqual(header);
    const beside = await a.ui(`["kX", "kO", "kS", "kB"].map((id, i) => {
      const m = document.querySelector(\`${TL} .k-tlclip-row [data-key="\${id}"]\`).getBoundingClientRect();
      const n = document.querySelectorAll('${NAMES}')[i].getBoundingClientRect();
      return n.right <= m.left && n.top <= m.top && m.bottom <= n.bottom;
    })`);
    expect(beside).toEqual([true, true, true, true]);
    // said once: the names are a picture, the clip's description holds them
    const said = `document.querySelector('${body}').getAttribute("aria-description")`;
    expect(String(await a.ui(said)).match(/Blur of Shadow/g)).toHaveLength(1);
    expect(await a.ui(`!!document.querySelector('${NAMES}').closest('[aria-hidden="true"]')`)).toBe(
      true,
    );

    const LIT = '[data-panel-body="inspector"] .k-insp-row[data-lit]';
    const place = `JSON.stringify([${STORE}.playback.frame, document.querySelector('${TL} .k-tl-body').scrollTop,
      document.querySelector('${TL} [data-clip="a"]').getBoundingClientRect().x])`;
    const before = await a.ui(place);
    expect(await a.ui(`document.querySelectorAll('${LIT}').length`)).toBe(0);
    for (const [id, row, name] of [
      ["kS", "Blur of Shadow", "Blur"],
      ["kX", "X", "X"],
    ]) {
      await clickOn(a, rowMark(String(id)));
      await a.waitFor(`${selected} === "${id}"`);
      await a.settle();
      expect(
        await a.ui(
          `[...document.querySelectorAll('${NAMES}[data-lit]')].map((n) => n.textContent)`,
        ),
      ).toEqual([row]);
      expect(
        await a.ui(
          `[...document.querySelectorAll('${LIT}')].map((r) => r.querySelector(".k-insp-name, .k-inline-num-name").textContent)`,
        ),
      ).toEqual([name]);
      expect(await a.ui(place)).toBe(before);
    }
    // choosing X does not limit Next Keyframe to X: the clip's first key is Opacity's
    press(a, "K", ["shift"]);
    await a.waitFor(`${STORE}.playback.frame === 5`);
  });

  it("opens the same menu by keyboard and pointer, restores focus and reopens with the Inspector in sync", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(4, Number(process.env.KINETIC_SLOW_IO || 0)),
  }, async () => {
    const a = await ready();
    await a.ui(`document.querySelector('${body}').focus()`);
    press(a, "Down");
    await a.waitFor(`${selected}==="startX"`);
    press(a, "Right", ["alt"]);
    await a.waitFor(`${frames}==="5,21,13"`);
    await a.whenSettled();
    expect(await clipOf(a, 0, 0)).toMatchObject({ from: 0, duration: 30 });
    press(a, "F10", ["shift"]);
    await a.waitFor(editing);
    expect(await a.ui("document.activeElement.value")).toBe("5");
    expect(
      await a.ui(`document.querySelector('.k-menu [aria-checked="true"]')?.textContent.trim()`),
    ).toBe("Custom");
    await shot(a, "menu");
    expect(await a.ui(editing)).toBe(true);
    press(a, "Up");
    await a.waitFor(`document.activeElement?.matches('${more}')`);
    press(a, "Right");
    await a.waitFor(`document.activeElement?.matches('${extra} [role="menuitemradio"]')`);
    expect(await a.ui(`document.querySelectorAll('${extra} [role="menuitemradio"]').length`)).toBe(
      6,
    );
    await shot(a, "more");
    // A preset has no removal action. The window shortcuts must never
    // delete the selected clip, step playback or nudge behind the menu.
    const playhead = await a.ui(`${STORE}.playback.frame`);
    press(a, "Delete");
    press(a, "Right");
    press(a, "Right", ["alt"]);
    await a.settle();
    expect(await a.ui(`${DOC}.tracks[0].clips[0].id`)).toBe("a");
    expect(await a.ui(`${STORE}.playback.frame`)).toBe(playhead);
    expect(await a.ui(frames)).toBe("5,21,13");
    expect(await a.ui(`document.activeElement?.matches('${extra} [role="menuitemradio"]')`)).toBe(
      true,
    );
    press(a, "Left");
    await a.waitFor(`document.activeElement?.matches('${more}')`);
    press(a, "Escape");
    await a.waitFor(buttonFocus);

    press(a, "Down", ["shift"]);
    await a.waitFor(`${selected}==="startX,startY"`);
    press(a, "F10", ["shift"]);
    await a.waitFor(editing);
    expect(await a.ui("document.activeElement.value")).toBe("13");
    // Moving Y to 29 would put the selected X on the other X at 21.
    typeText(a, "29");
    press(a, "Enter");
    await a.waitFor(`document.activeElement?.matches('${field}[aria-invalid="true"]')`);
    expect(await a.ui(frames)).toBe("5,21,13");
    await editKey(a, "selectAll");
    typeText(a, "15");
    press(a, "Enter");
    await a.waitFor(`${frames}==="7,21,15" && ${buttonFocus}`);
    await a.whenSettled();
    await clickOn(a, mark("startX"), { button: "right" });
    await a.waitFor(editing);
    expect(await a.ui("document.activeElement.value")).toBe("7");
    await clickOn(a, more);
    await a.waitFor(`!!document.querySelector('${extra} [role="menuitemradio"]')`);
    await clickOn(a, {
      js: `[...document.querySelectorAll('${extra} [role="menuitemradio"]')].find(b=>b.textContent.trim()==="Quadratic In")`,
    });
    await a.waitFor(`${transform}.x.keyframes[0].easing==="easeInQuad"`);
    await a.whenSettled();
    expect(await a.ui(BAD_TOASTS)).toEqual([]);
    await a.quit();
    apps.splice(apps.indexOf(a), 1);

    const b = await launchApp({ size: [1280, 800], folder: projectDir });
    apps.push(b);
    await b.waitFor(`!!${STORE}.project && !!document.querySelector('${mark("startX")}')`, {
      timeoutMs: OPEN_WAIT_MS,
    });
    expect(await b.ui(frames)).toBe("7,21,15");
    expect(await b.ui(`${transform}.x.keyframes[0]`)).toEqual({
      id: "startX",
      frame: 7,
      value: 120,
      easing: "easeInQuad",
    });
    expect(await b.ui(`${transform}.y.keyframes[0]`)).toEqual({
      id: "startY",
      frame: 15,
      value: 320,
    });
    await clickOn(b, mark("startX"));
    await b.ui(`(${STORE}.setFrame(7),0)`);
    const diamond = `document.querySelector('[data-inspector-section="inspector.transform"] .k-insp-key[aria-label="X"] .k-keybutton-key')`;
    await b.waitFor(`${diamond}?.dataset.state==="on-key"`);
    expect(await b.ui(`${diamond}.getAttribute("aria-description")`)).toBe("Eased");
    expect(
      await b.ui(`document.querySelector('${mark("startX")} svg path').getAttribute("d")`),
    ).toBe(await b.ui(`${diamond}.querySelector("svg path").getAttribute("d")`));
    await shot(b, "reopened");
  });
});
