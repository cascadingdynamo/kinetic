/**
 * The Timeline's edits in the real window (plan Task 28; look pick T3 A): a clip dragged along
 * its lane or onto another, an edge trimmed, and the keyboard twins (S splits at the playhead,
 * Delete deletes, Alt+Arrow nudges), and the magnet's button in the corner. Each gesture is one
 * history entry: one Undo puts it back. A
 * drag over a taken spot shows an outline under the pointer while the clip waits at the nearest
 * legal spot, and lands there.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, clickOn, launchApp, OPEN_WAIT_MS, press } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit().catch(() => {});
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
const TL = '[data-panel-body="timeline"]';
const DOC = `${STORE}.project.load.project`;

const rect = (id: string, from: number, duration: number) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
});

/** main: a 0–30, b 60–90; over: d 40–50. 300 frames at 30 fps. */
const EDITS = {
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: 300, background: "#0b0820" },
  assets: [],
  tracks: [
    { id: "main", name: "Main", kind: "visual", clips: [rect("a", 0, 30), rect("b", 60, 30)] },
    { id: "over", name: "Over", kind: "visual", clips: [rect("d", 40, 10)] },
  ],
};

async function open(): Promise<AppHarness> {
  const dir = copyExample();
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
