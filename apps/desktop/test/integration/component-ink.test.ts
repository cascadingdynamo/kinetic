/** Run the actual worker with one clip at a time on a transparent scratch frame. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { ClipBoundsMap } from "../../src/worker/protocol.js";
import { copyExample, removeExampleCopy } from "../helpers/example.js";
import { type Driver, startDriver } from "./electron-harness.js";
import { inkRect } from "./png-measure.js";

interface Rendered {
  png: string;
  problems: unknown[];
  clipErrors: unknown[];
  bounds: ClipBoundsMap;
}

const dir = copyExample();
const file = join(dir, "project.json");
const example = JSON.parse(readFileSync(file, "utf8")) as {
  settings: object;
  assets: object[];
  tracks: { clips: { component: string; props: object }[] }[];
};
function exampleProps(component: string) {
  const clip = example.tracks.flatMap((t) => t.clips).find((c) => c.component === component);
  if (!clip) throw new Error(`Missing example clip for ${component}`);
  return clip.props;
}

// Leave the example clips' transforms and modifiers off: bounds are in local coordinates.
// Frame 45 is past the title's shake, wipe and kicker. The chart finishes growing by 240.
const duration = 270;
const clips = [
  { component: "Rect", props: { w: 207, h: 109, radius: 18 } },
  { component: "Gradient", props: { angle: 40 } },
  { component: "Image", props: { asset: "picture", w: 176, h: 108, fit: "cover" } },
  { component: "Caption", props: { font: "inter", text: "Offset", y: -105, padding: 12 } },
  {
    component: "Text",
    props: { font: "inter", text: "Wrapped words", maxWidth: 320, align: "right" },
  },
  { component: "TitleSlam", props: exampleProps("TitleSlam") },
  { component: "BarChart", props: exampleProps("BarChart") },
].map((c, i) => ({ ...c, id: c.component, from: i * duration, duration }));

let driver: Driver;
beforeAll(async () => {
  const image = new PNG({ width: 12, height: 20 });
  image.data.fill(255);
  const path = "assets/picture.png";
  writeFileSync(join(dir, path), PNG.sync.write(image));
  writeFileSync(
    file,
    JSON.stringify({
      schemaVersion: 2,
      settings: {
        ...example.settings,
        background: "#00000000",
        durationFrames: clips.length * duration,
      },
      assets: [...example.assets, { id: "picture", type: "image", path }],
      tracks: [{ id: "scratch", name: "Scratch", kind: "visual", clips }],
    }),
  );
  driver = await startDriver();
});
afterAll(async () => {
  await driver?.quit();
  removeExampleCopy(dir);
});

it("covers every component registered by the built-ins and the example", async () => {
  const { table } = await driver.call<{ table: Record<string, unknown> }>({
    cmd: "component-table",
    dir,
  });
  expect(clips.map((c) => c.component).sort()).toEqual(Object.keys(table).sort());
});

it.each(clips)(
  "$component draws within its declared bounds or uses the gizmo",
  async ({ component, from }) => {
    const frame = from + (component === "BarChart" ? 240 : 45);
    const r = await driver.call<Rendered>({ cmd: "render", dir, frame });
    expect(r.problems).toEqual([]);
    expect(r.clipErrors).toEqual([]);
    const png = PNG.sync.read(Buffer.from(r.png, "base64"));
    // TitleSlam explicitly excludes its decorative glow. At rest that layer is below 25%
    // opacity, while the kicker, title and subtitle box all exceed it. Elsewhere count all ink.
    const threshold = component === "TitleSlam" ? 255 / 4 : 0;
    const ink = inkRect(png, (_r, _g, _b, alpha) => alpha > threshold);
    expect(ink.width).toBeGreaterThan(0);
    if (component === "BarChart") {
      // The compact gizmo case leaves the key absent. A failed bounds call returns null.
      expect(r.bounds).toEqual({});
      return;
    }
    const box = r.bounds[component];
    if (!box) throw new Error(`No usable bounds for ${component}: ${JSON.stringify(r.bounds)}`);
    // inkRect uses pixel edges: a fractional box edge may color one partially covered pixel.
    const why = `bounds ${JSON.stringify(box)}, ink ${JSON.stringify(ink)}`;
    expect(ink.x, why).toBeGreaterThanOrEqual(box.x - 1);
    expect(ink.y, why).toBeGreaterThanOrEqual(box.y - 1);
    expect(ink.x + ink.width, why).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(ink.y + ink.height, why).toBeLessThanOrEqual(box.y + box.height + 1);
  },
);
