/** Preview transforms with real input, measured from the handles drawn over the frame. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { type AppHarness, clickOn, press } from "./app-harness.js";
import { editingSizes } from "./editing-sizes.js";
import { startDriver } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { clearShot, STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();
const SHOTS = process.env.KINETIC_SHOTS_DIR;
const handles = ".k-preview-stage [data-preview-handles]";
const handle = (kind: string) => `${handles} [data-handle="${kind}"]`;
const clip = `${STORE}.project.load.project.tracks[0].clips[0]`;
const entries = "window.__kineticTest.history.entries().length";
const rect = {
  id: "card",
  component: "Rect",
  from: 0,
  duration: 90,
  props: { w: 760, h: 520, fill: "#eda968" },
};
const track = { id: "main", name: "Card", kind: "visual", clips: [rect] };

async function select(a: AppHarness, id: string) {
  await clickOn(a, `${TL} [data-clip="${id}"]`);
  await a.waitFor(`${STORE}.selection.clips.join() === "${id}"`);
  await a.settle();
}

async function shot(a: AppHarness, name: string) {
  if (!SHOTS) return;
  await clearShot(a);
  writeFileSync(join(SHOTS, `preview-handles-${name}.png`), await a.capture());
}

type Point = [number, number];
const transform = `${clip}.transform`;
const drawn = `!!document.querySelector('${handle("anchor")}')`;

async function openCard(doc = timelineProject([track]), size?: [number, number]) {
  const dir = project(doc);
  const a = await openTimeline(dir, true, size);
  await select(a, "card");
  await a.waitFor(drawn);
  return { a, dir };
}

/** The handles are pointer-transparent. Send input to the viewport in window pixels. */
async function center(a: AppHarness, kind: string): Promise<Point> {
  await a.waitFor(`!!document.querySelector('${handle(kind)}')`);
  const z = await a.zoom();
  return a.ui(`(() => {
    const b = document.querySelector('${handle(kind)}').getBoundingClientRect();
    return [Math.round((b.x + b.width / 2) * ${z}), Math.round((b.y + b.height / 2) * ${z})];
  })()`) as Promise<Point>;
}

async function heldMove() {
  const { a, dir } = await openCard();
  const [x, y] = await center(a, "anchor");
  const to: Point = [x + 25, y + 15];
  a.press([x, y]);
  a.moveHeld(to, { steps: 5 });
  await a.waitFor(`${transform}?.x > 0 && ${transform}?.y > 0`);
  return { a, file: join(dir, "project.json"), to };
}

async function oneEdit(a: AppHarness) {
  await a.waitFor(`${entries} === 1`);
  await a.whenSettled();
  expect(await a.ui(entries)).toBe(1);
  await a.waitFor(drawn);
}

async function undo(a: AppHarness) {
  await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
  await a.whenSettled();
  await a.waitFor(drawn);
}

describe("Preview handles", () => {
  it("draws four corners while the picture underneath matches the clean exported frame", async () => {
    const { a, dir } = await openCard();
    expect(await a.ui(`document.querySelectorAll('${handle("scale")}').length`)).toBe(4);
    await shot(a, "selected");
    const url = (await a.ui(
      'document.querySelector("[data-preview-canvas]").toDataURL()',
    )) as string;
    const picture = PNG.sync.read(Buffer.from(url.split(",")[1] ?? "", "base64"));
    const driver = await startDriver();
    try {
      const result = await driver.call<{ png: string; clipErrors: unknown[] }>({
        cmd: "render",
        dir,
        frame: 0,
      });
      expect(result.clipErrors).toEqual([]);
      const frame = PNG.sync.read(Buffer.from(result.png, "base64"));
      expect(frame.data.equals(picture.data)).toBe(true);
      // No additional ink, even if an overlay were accidentally added to both render paths.
      for (let y = 0; y < frame.height; ++y) {
        for (let x = 0; x < frame.width; ++x) {
          const inside = x >= 160 && x < 920 && y >= 700 && y < 1220;
          if (
            frame.data.readUInt32BE(4 * (y * frame.width + x)) !==
            (inside ? 0xeda968ff : 0x0b0820ff)
          )
            throw new Error(`Unexpected ink at ${x},${y}`);
        }
      }
    } finally {
      await driver.quit();
    }
  });

  it("previews a move inside the box, cancels on Escape, then commits both axes as one undo", async () => {
    const { a } = await openCard();
    const [x, y] = await center(a, "anchor");
    const from: Point = [x + 20, y];
    const to: Point = [x + 36, y + 25];
    a.press(from);
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(`${transform}?.x > 0 && ${transform}?.y > 0`);
    expect(await a.ui(entries)).toBe(0);
    await shot(a, "moving");
    press(a, "Escape");
    a.release(to);
    await a.whenSettled();
    expect(await a.ui(clip)).toEqual(rect);
    expect(await a.ui(entries)).toBe(0);
    await a.waitFor(drawn);
    await a.drag(from, to);
    await oneEdit(a);
    const [mx, my] = await center(a, "anchor");
    expect(Math.abs(mx - x - 16)).toBeLessThanOrEqual(2);
    expect(Math.abs(my - y - 25)).toBeLessThanOrEqual(2);
    await undo(a);
    expect(await a.ui(clip)).toEqual(rect);
  });

  it("keeps a held move through the reload of the same saved bytes", async () => {
    const { a, file, to } = await heldMove();
    const preview = await a.ui(transform);
    // A local preview replaces the document alone. A full watcher reload also
    // replaces the asset array, even when the project has no imported media.
    await a.ui(`(window.previousAssets = ${STORE}.project.load.assets, 0)`);
    await a.whenSettled();
    const saved = readFileSync(file);
    writeFileSync(file, saved);
    await a.waitFor(`${STORE}.project.load.assets !== window.previousAssets`, {
      label: "the saved project reloaded during the drag",
    });
    expect(await a.ui(transform)).toEqual(preview);
    expect(await a.ui(entries)).toBe(0);
    a.release(to);
    await oneEdit(a);
    expect(JSON.parse(readFileSync(file, "utf8")).tracks[0].clips[0].transform).toEqual(preview);
    await undo(a);
    expect(await a.ui(clip)).toEqual(rect);
  });

  it("cancels a held move on an outside edit and preserves that edit on release", async () => {
    const { a, file, to } = await heldMove();
    const outside = { ...rect, transform: { x: -50 } };
    const saved = JSON.stringify(timelineProject([{ ...track, clips: [outside] }]), null, 2);
    writeFileSync(file, saved);
    await a.waitFor(`${transform}?.x === -50`, { label: "the outside move" });
    a.release(to);
    await oneEdit(a);
    expect(await a.ui("window.__kineticTest.history.entries()[0].track")).toBe("others");
    expect(await a.ui(clip)).toEqual(outside);
    expect(readFileSync(file, "utf8")).toBe(saved);
  });

  it.each(editingSizes)(
    "M3 acceptance $title scales uniformly from a corner around the anchor in one edit",
    async ({ size }) => {
      const { a } = await openCard(undefined, size);
      const [x, y] = await center(a, "anchor");
      const [cx, cy] = await center(a, "scale");
      await a.drag([cx, cy], [Math.round((cx + x) / 2), Math.round((cy + y) / 2)]);
      await oneEdit(a);
      expect(await a.ui(`${transform}.scale`)).toBeCloseTo(0.5, 1);
      expect(await center(a, "anchor")).toEqual([x, y]);
      await undo(a);
      expect(await a.ui(clip)).toEqual(rect);
    },
  );

  it("snaps a roughly 34° turn to 30° with Shift and Alt-drags the pivot without moving the picture", async () => {
    const { a } = await openCard();
    const [x, y] = await center(a, "anchor");
    const rotate = await center(a, "rotate");
    a.press(rotate);
    a.moveHeld([x + 40, y - 60], { modifiers: ["shift"], steps: 8 });
    await a.settle();
    a.release([x + 40, y - 60]);
    await oneEdit(a);
    expect(await a.ui(`${transform}.rotation`)).toBe(30);
    // A saved rotation can precede its bitmap. Measure the next drag only
    // once the displayed box has actually reached the snapped angle.
    await a.waitFor(
      `(() => {
      const edge = document.querySelector('${handle("box")}')?.points;
      if (!edge?.length) return false;
      const [left, right] = [edge.getItem(0), edge.getItem(1)];
      return Math.abs(Math.atan2(right.y-left.y, right.x-left.x) - Math.PI/6) < 0.001;
    })()`,
      { label: "the rotated frame is visible" },
    );
    await shot(a, "rotated");
    const corner = await center(a, "scale");
    expect(await center(a, "anchor")).toEqual([x, y]);
    // raw-click: Alt must be down on the initial anchor press, before pointer capture.
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1, modifiers: ["alt"] });
    a.input({ type: "mouseMove", x: x + 23, y: y + 15, modifiers: ["alt", "leftbuttondown"] });
    await a.waitFor(`${transform}?.anchorX !== undefined`, {
      label: "the pivot previews its move",
    });
    expect(await a.ui(entries)).toBe(1);
    a.release([x + 23, y + 15]);
    await a.waitFor(`${entries} === 2`);
    await a.whenSettled();
    await a.waitFor(drawn);
    const [ax, ay] = await center(a, "anchor");
    expect(Math.abs(ax - x - 23)).toBeLessThanOrEqual(2);
    expect(Math.abs(ay - y - 15)).toBeLessThanOrEqual(2);
    const [cx, cy] = await center(a, "scale");
    expect(Math.abs(cx - corner[0])).toBeLessThanOrEqual(1);
    expect(Math.abs(cy - corner[1])).toBeLessThanOrEqual(1);
    await shot(a, "anchor");
    await undo(a);
    expect(await a.ui(transform)).toEqual({ rotation: 30 });
  });

  it("nudges a pixel with Preview focused, steps a frame without Alt and nudges time back in Timeline", async () => {
    const { a } = await openCard();
    await clickOn(a, "[data-panel-body=preview] [data-viewport]");
    await a.waitFor("document.activeElement.matches('[data-panel-body=preview] [data-viewport]')");
    press(a, "Right", ["alt"]);
    await oneEdit(a);
    expect(await a.ui(clip)).toMatchObject({ from: 0, transform: { x: 1 } });
    press(a, "Right");
    await a.waitFor(`${STORE}.playback.frame === 1`);
    await a.waitFor(drawn);
    expect(await a.ui(entries)).toBe(1);
    await select(a, "card");
    await a.waitFor("document.activeElement.matches('[data-panel-body=timeline] [data-viewport]')");
    press(a, "Right", ["alt"]);
    await a.waitFor(`${clip}.from === 1`);
    await a.whenSettled();
    expect(await a.ui(transform)).toEqual({ x: 1 });
  });

  it("adds a single key at the playhead while dragging an animated value", async () => {
    const keys = [
      { id: "first", frame: 0, value: 0 },
      { id: "last", frame: 60, value: 60 },
    ];
    const animated = { ...rect, transform: { x: { keyframes: keys } } };
    const { a } = await openCard(timelineProject([{ ...track, clips: [animated] }]));
    await a.ui(`(${STORE}.setFrame(30),0)`);
    await a.waitFor(drawn);
    const [x, y] = await center(a, "anchor");
    await a.drag([x, y], [x + 20, y]);
    await oneEdit(a);
    expect(await a.ui(`${transform}.x.keyframes`)).toEqual([
      keys[0],
      expect.objectContaining({ frame: 30, value: expect.any(Number) }),
      keys[1],
    ]);
    expect(await a.ui(`${transform}.x.keyframes[1].value`)).toBeGreaterThan(30);
    await undo(a);
    expect(await a.ui(clip)).toEqual(animated);
  });

  it("hides handles on disabled clips and locked tracks, with a compact gizmo for unbounded art", async () => {
    const dir = project(
      timelineProject([
        {
          ...track,
          clips: [rect, { id: "dot", component: "Dot", from: 90, duration: 90, props: {} }],
        },
        { ...track, id: "off", name: "Off", clips: [{ ...rect, id: "disabled", enabled: false }] },
        { ...track, id: "held", name: "Held", locked: true, clips: [{ ...rect, id: "locked" }] },
      ]),
    );
    writeFileSync(
      join(dir, "components", "Dot.ts"),
      `import { defineComponent } from "kinetic";
      export default defineComponent({ name:"Dot", props:{}, draw(ctx,props,time) {
        ctx.fillStyle = "#eda968";
        ctx.fillRect(time.width/2-150, time.height/2-150, 300,300);
      }});`,
    );
    const a = await openTimeline(dir);
    await select(a, "card");
    await a.waitFor(drawn);
    for (const id of ["disabled", "locked"]) {
      await select(a, id);
      expect(await a.ui(`!!document.querySelector('${handles}')`)).toBe(false);
    }
    await a.ui(`(${STORE}.setFrame(100),0)`);
    await select(a, "dot");
    await a.waitFor(drawn);
    expect(await a.ui(`document.querySelectorAll('${handle("scale")}').length`)).toBe(1);
    expect(await a.ui(`!!document.querySelector('${handle("rotate")}')`)).toBe(true);
    expect(await a.ui(`!!document.querySelector('${handle("box")}')`)).toBe(false);
    await shot(a, "compact");
  });
});
