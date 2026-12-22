/**
 * The Assets panel in the real window (design 2026-12-21, "Assets panel", first version): its
 * rows and their states, an asset put on the Timeline by the keyboard, a double-click and a drag,
 * a lane that refuses it, Remove Asset, the empty panel, and a list of hundreds.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import { type AppHarness, clickOn, INPUT_WAIT_MS, press, typeText } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const slow = Number(process.env.KINETIC_SLOW_IO || 0);
/** For a test that makes `writes` project writes. */
const room = (writes: number) => INTEGRATION_TIMEOUT_MS + slowWritesMs(writes, slow);
const wait = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(1, slow) };

const { project, openTimeline } = timelineWindows();
const PANEL = '[data-panel-body="assets"]';
const DOC = `${STORE}.project.load.project`;
const CLIPS = `${DOC}.tracks.flatMap((x) => x.clips)`;
const row = (id: string) => `document.querySelector('${PANEL} [data-asset="${id}"]')`;
const button = (id: string) => `${row(id)}.querySelector("button")`;
const FOCUSED = `document.activeElement?.closest("[data-asset]")?.dataset.asset`;
const GHOST = `!!document.querySelector('${TL} .k-tl-ghost')`;
const REFUSED = `!!document.querySelector('${TL} .k-tllane--refused')`;

const picture = (id: string, asset: string, from: number) => ({
  id,
  component: "Image",
  from,
  duration: 30,
  props: { asset, w: 30, h: 20 },
});
const FILES = [
  { id: "photo", type: "image", path: "assets/images/photo.png" },
  { id: "voice", type: "audio", path: "assets/audio/voice.wav" },
  { id: "gone", type: "image", path: "assets/images/gone.png" },
  { id: "broken", type: "image", path: "assets/images/broken.png" },
];

/** The app on a project with these assets, their files written but for gone.png, and the panel
    in front. */
async function open(assets: object[] = FILES, clips: object[] = []): Promise<AppHarness> {
  const tracks = [
    { id: "main", name: "Main", kind: "visual", clips },
    { id: "sound", name: "Sound", kind: "audio", clips: [] },
  ];
  const dir = project({ ...timelineProject(tracks, { durationFrames: 300 }), assets });
  const files: Record<string, Buffer> = {
    "images/photo.png": pngFile(30, 20),
    "images/broken.png": Buffer.from("no picture"),
    "audio/voice.wav": wavFile(1),
  };
  for (const [name, bytes] of Object.entries(files)) {
    const at = join(dir, "assets", name);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, bytes);
  }
  const a = await openTimeline(dir, clips.length > 0);
  await a.ui("window.__kineticTest.api.runCommand('window.show.assets').then(() => 0)");
  await a.waitFor(`!!document.querySelector('${PANEL}')`);
  await a.waitFor(`${STORE}.checksSettled`, { label: "the preview's worker has read the files" });
  await a.settle();
  return a;
}
type Point = [number, number];
const centre = async (a: AppHarness, js: string): Promise<Point> =>
  (await a.ui(`(() => { const r = ${js}.getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as Point;
/** The middle of the lane of `track`. */
const onLane = async (a: AppHarness, track: string): Promise<Point> =>
  (await a.ui(`(() => {
    const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
    const h = document.querySelector('${TL} .k-tl-head[data-track="${track}"]').getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(h.top + h.height / 2)]; })()`)) as Point;

describe("the Assets panel", () => {
  it("lists each file with its name, kind, uses and whether it can be read", {
    timeout: room(0),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0), picture("b", "photo", 40)]);
    await a.waitFor(`!!${row("broken")}.querySelector('[data-badge="asset-unreadable"]')`);
    const rows = (await a.ui(`[...document.querySelectorAll('${PANEL} [data-asset]')].map((li) => {
      const b = li.querySelector("button");
      return [b.textContent, b.getAttribute("aria-label"), b.getAttribute("aria-disabled"),
        [...li.querySelectorAll("[data-badge]")].map((x) => x.dataset.badge).join()]; })`)) as [];
    expect(rows).toEqual([
      ["photo.png2", "photo.png, Picture, Used by 2 Clips", null, "asset-uses"],
      ["voice.wav", "voice.wav, Sound, Not Used", null, ""],
      ["gone.png", "gone.png, Picture, Not Used, File Missing", "true", "asset-missing"],
      ["broken.png", "broken.png, Picture, Not Used, File Unreadable", "true", "asset-unreadable"],
    ]);
    // every column at one place, whatever a row holds
    const lefts = (await a.ui(`["[data-asset-pic]", "[data-badge-slot]"].map((s) =>
      new Set([...document.querySelectorAll('${PANEL} [data-asset]')].map((li) =>
        li.querySelector(s).getBoundingClientRect().left)).size)`)) as number[];
    expect(lefts).toEqual([1, 1]);
  });

  it("by keyboard: one tab stop, arrows, Enter adds at the playhead, Delete removes, Undo", {
    timeout: room(4),
  }, async () => {
    const a = await open();
    const stops = `[...document.querySelectorAll('${PANEL} [data-asset] button')]
      .filter((b) => b.tabIndex === 0).length`;
    expect(await a.ui(stops)).toBe(1);
    await a.ui(`(${STORE}.setFrame(12), ${button("photo")}.focus(), 0)`);
    press(a, "End");
    await a.waitFor(`${FOCUSED} === "broken"`);
    press(a, "Enter"); // it can't be read, so nothing is added
    press(a, "Home");
    await a.waitFor(`${FOCUSED} === "photo"`);
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "voice"`);
    expect(await a.ui(stops)).toBe(1);
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
    press(a, "Up");
    await a.waitFor(`${FOCUSED} === "photo"`);
    press(a, "Enter");
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    expect(await a.ui(`${CLIPS}[0].from`)).toBe(12);
    expect(await a.ui(`${CLIPS}[0].props.asset`)).toBe("photo");
    await a.waitFor(`!!${row("photo")}.querySelector('[data-badge="asset-uses"]')`);
    // the new clip has the keyboard
    await a.waitFor("!!document.activeElement?.closest('[data-clip]')");
    await a.whenSettled();

    // in use, so Delete leaves it; the next one is unused, and the row after it takes the keyboard
    await a.ui(`(${button("photo")}.focus(), 0)`);
    press(a, "Delete");
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "voice"`);
    press(a, "Delete");
    await a.waitFor(`!${row("voice")}`, wait);
    await a.waitFor(`${FOCUSED} === "gone"`);
    expect(await a.ui(`${DOC}.assets.map((x) => x.id)`)).toEqual(["photo", "gone", "broken"]);
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
    await a.whenSettled();
    await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
    await a.waitFor(`!!${row("voice")}`, wait);
    await a.whenSettled();
  });

  it("one click chooses a row and adds nothing; a double-click adds a clip", {
    timeout: room(1),
  }, async () => {
    const a = await open();
    await clickOn(a, { js: button("voice") });
    await a.waitFor(`${FOCUSED} === "voice"`);
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
    await clickOn(a, { js: button("photo") }, { clickCount: 2 });
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
  });

  it("dragged onto a lane it lands where the outline shows; a lane of another kind refuses it", {
    timeout: room(1),
  }, async () => {
    const a = await open();
    const boxes = `JSON.stringify([...document.querySelectorAll('${PANEL} [data-asset], ${TL} .k-tl-head')]
      .map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))`;
    const before = await a.ui(boxes);

    // over the audio lane: refused, and letting go adds nothing
    a.press(await centre(a, button("photo")));
    a.moveHeld(await onLane(a, "sound"), { steps: 5 });
    await a.waitFor(REFUSED);
    expect(await a.ui(GHOST)).toBe(false);
    expect(await a.ui(boxes)).toBe(before);
    a.release(await onLane(a, "sound"));
    await a.waitFor(`!${REFUSED}`);
    await a.settle();
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);

    // Esc over the right lane: nothing either
    const to = await onLane(a, "main");
    a.press(await centre(a, button("photo")));
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(GHOST);
    press(a, "Escape");
    await a.waitFor(`!(${GHOST})`);
    a.release(to);
    await a.settle();
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);

    a.press(await centre(a, button("photo")));
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(GHOST);
    const left = `document.querySelector('${TL} .k-tl-ghost').getBoundingClientRect().left`;
    const shown = (await a.ui(left)) as number;
    a.release(to);
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    await a.waitFor(`!!document.querySelector('${TL} [data-clip]')`);
    expect(await a.ui(GHOST)).toBe(false);
    expect(await a.ui(`${DOC}.tracks.find((x) => x.id === "main").clips.length`)).toBe(1);
    const landed = (await a.ui(
      `document.querySelector('${TL} [data-clip]').getBoundingClientRect().left`,
    )) as number;
    expect(Math.abs(landed - shown)).toBeLessThanOrEqual(2);
    await a.whenSettled();
  });

  it("with no assets offers Import Files…", {
    timeout: room(0),
  }, async () => {
    const a = await open([]);
    const label = `document.querySelector('${PANEL} .k-empty-actions button')?.textContent`;
    expect(await a.ui(label)).toBe("Import Files…");
  });

  it("draws only the rows in view of hundreds, keeps the keyboard's, and finds by name", {
    timeout: room(0),
  }, async () => {
    const many = Array.from({ length: 400 }, (_, n) => ({
      id: `p${n}`,
      type: "image",
      path: `assets/images/photo-${n}.png`,
    }));
    const a = await open(many);
    const drawn = `document.querySelectorAll('${PANEL} [data-asset]').length`;
    expect(await a.ui(drawn)).toBeLessThan(60);
    await a.ui(`(${button("p0")}.focus(), 0)`);
    press(a, "End");
    await a.waitFor(`${FOCUSED} === "p399"`);
    expect(await a.ui(drawn)).toBeLessThan(60);
    // scrolled away with the wheel or the bar, the row with the keyboard stays
    await a.ui(`(document.querySelector('${PANEL} .k-assets-scroll').scrollTop = 0, 0)`);
    await a.waitFor(`!!${row("p0")}`);
    expect(await a.ui(FOCUSED)).toBe("p399");
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    typeText(a, "photo-39.");
    await a.waitFor(`${drawn} === 1`);
    expect(await a.ui(`!!${row("p39")}`)).toBe(true);
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "p39"`);
  });
});
