/** The strip's pure parts: where the cells go, which frames a change shows on, where a clip is. */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { BUILTIN_APPS, BUILTIN_SETS, type Project, validateProject } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import {
  changesIn,
  clipsAt,
  coveredBy,
  followed,
  layoutOf,
  MAX_CELLS,
  STRIP,
  stripOf,
} from "../../src/main/frame-strip.js";

const clip = (id: string, from: number, duration: number, more: object = {}) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
  ...more,
});
const track = (id: string, clips: object[], more: object = {}) => ({
  id,
  name: id,
  kind: "visual",
  clips,
  ...more,
});
function projectOf(...tracks: object[]): Project {
  const settings = { width: 200, height: 100, fps: 30, durationFrames: 100, background: "#000000" };
  const { project, problems } = validateProject(
    { schemaVersion: 3, settings, assets: [], tracks },
    BUILTIN_COMPONENTS,
    BUILTIN_MODIFIERS,
  );
  if (!project) throw new Error(JSON.stringify(problems));
  return project;
}
const key = (id: string, frame: number, value: number) => ({ id, frame, value });

describe("layoutOf", () => {
  const FRAMES = [
    { width: 1080, height: 1920 },
    { width: 1920, height: 1080 },
    { width: 3840, height: 2160 },
    { width: 640, height: 640 },
    { width: 64, height: 64 },
    { width: 4000, height: 40 },
  ];

  it("keeps every picture within its limits, its cells apart and in shape", () => {
    for (const shown of FRAMES)
      for (let count = 1; count <= MAX_CELLS; count++) {
        const p = layoutOf(count, shown);
        const name = JSON.stringify({ shown, count, p });
        expect(Math.max(p.width, p.height), name).toBeLessThanOrEqual(STRIP.edge);
        const patches = Math.ceil(p.width / 28) * Math.ceil(p.height / 28);
        expect(patches, name).toBeLessThanOrEqual(STRIP.patches);
        expect(p.cells, name).toHaveLength(count);
        for (const [i, c] of p.cells.entries()) {
          expect(c.x >= 0 && c.y >= 20, name).toBe(true);
          expect(c.x + c.width <= p.width && c.y + c.height <= p.height, name).toBe(true);
          expect(Math.abs(c.width - shown.width * p.scale), name).toBeLessThanOrEqual(1);
          expect(Math.abs(c.height - shown.height * p.scale), name).toBeLessThanOrEqual(1);
          const next = p.cells[i + 1];
          // left to right, then down, with room for the label above
          if (next)
            expect(
              next.x > c.x ? next.x >= c.x + c.width : next.y >= c.y + c.height + 20,
              name,
            ).toBe(true);
        }
      }
  });

  it("never shows a frame larger than it is", () => {
    const { cells, scale } = layoutOf(3, { width: 320, height: 180 });
    expect(scale).toBe(1);
    expect(cells.map((c) => [c.width, c.height])).toEqual(Array(3).fill([320, 180]));
    expect(new Set(cells.map((c) => c.y)).size).toBe(1);
  });

  it("gives a narrow cell the room its label needs", () => {
    const { cells, width } = layoutOf(4, { width: 40, height: 40 });
    expect(cells.map((c) => c.x)).toEqual([8, 166, 324, 482]);
    expect(width).toBe(640);
  });
});

it("stripOf pairs each frame with its own cell", () => {
  const crop = { x: 10, y: 20, width: 100, height: 50 };
  const png = (n: number) => new Uint8Array([n]);
  const strip = stripOf(
    [1, 2].map((n) => ({ png: png(n), label: `L${n}` })),
    crop,
  );
  expect(strip.crop).toEqual(crop);
  expect(strip.cells).toMatchObject([
    { png: png(1), label: "L1", width: 100, height: 50 },
    { png: png(2), label: "L2", width: 100, height: 50 },
  ]);
});

describe("stripOf with more than a frame's own part", () => {
  const png = new Uint8Array();

  it("keeps before and after of each frame side by side, as large as each other", () => {
    for (const shown of [
      { width: 1080, height: 1920 },
      { width: 1920, height: 1080 },
    ])
      for (let count = 2; count <= MAX_CELLS; count += 2) {
        const { cells } = layoutOf(count, shown, 2);
        for (let i = 0; i < count; i += 2) {
          const [before, after] = cells.slice(i, i + 2);
          const name = JSON.stringify({ shown, count, i });
          expect(after?.y, name).toBe(before?.y);
          expect(after?.x, name).toBeGreaterThan(before?.x ?? 0);
          expect([after?.width, after?.height], name).toEqual([before?.width, before?.height]);
        }
      }
  });

  it("puts the whole frame in the corner of a cell that shows its own part", () => {
    const crop = { x: 10, y: 20, width: 100, height: 50 };
    const whole = { width: 200, height: 100 };
    const own = { ...crop, x: 30 };
    const { cells } = stripOf([{ png, label: "L", crop: own }], crop, { whole });
    const [cell] = cells;
    expect(cell).toMatchObject({ crop: own, width: 100, height: 50 });
    // a quarter of the cell, in its lower right corner
    expect(cell?.inset).toEqual({ x: 83, y: 73, width: 25, height: 13 });
    // or in the one farthest from what must be seen
    const insetBeside = (x: number, y: number) => {
      const beside = { x, y, width: 20, height: 10 };
      return stripOf([{ png, label: "L", crop: own, beside }], crop, { whole }).cells[0]?.inset;
    };
    expect(insetBeside(110, 60)).toMatchObject({ x: 8, y: 36 });
    expect(insetBeside(110, 20)).toMatchObject({ x: 8, y: 73 });
    expect(insetBeside(30, 60)).toMatchObject({ x: 83, y: 36 });
    expect(insetBeside(30, 20)).toMatchObject({ x: 83, y: 73 });
    // a cell that shows the whole frame needs none
    const all = { x: 0, y: 0, ...whole };
    expect(stripOf([{ png, label: "L", crop: all }], all, { whole }).cells[0]).not.toHaveProperty(
      "inset",
    );
    expect(stripOf([{ png, label: "L" }], crop).cells[0]).not.toHaveProperty("inset");
  });
});

it("followed moves a part of one size with the box, and keeps it in the frame", () => {
  const frame = { width: 1000, height: 800 };
  const box = (x: number, y: number, width = 200, height = 100) => ({ x, y, width, height });
  // half as much again as the largest box, around the middle of each
  expect(followed([box(400, 300), box(500, 300, 240, 200)], frame)).toEqual([
    { x: 320, y: 200, width: 360, height: 300 },
    { x: 440, y: 250, width: 360, height: 300 },
  ]);
  // at least a quarter of the frame, and never past its edge
  expect(followed([box(-50, 790, 10, 10), box(995, 0, 10, 10)], frame)).toEqual([
    { x: 0, y: 600, width: 250, height: 200 },
    { x: 750, y: 0, width: 250, height: 200 },
  ]);
  expect(followed([box(-500, -500, 3000, 3000)], frame)).toEqual([{ x: 0, y: 0, ...frame }]);
});

describe("changesIn", () => {
  const project = projectOf(
    track("a", [
      clip("one", 0, 20, {
        transform: { x: { keyframes: [key("k1", 0, 0), key("k2", 12, 5), key("k3", 60, 9)] } },
      }),
      clip("two", 20, 30, {
        modifiers: [
          {
            id: "m",
            type: "Blur",
            props: { radius: { keyframes: [key("k4", 25, 1), key("k5", 33, 2)] } },
          },
        ],
      }),
      clip("off", 70, 5, { enabled: false }),
    ]),
    track("hidden", [clip("h", 80, 5)], { hidden: true }),
  );

  it("gives starts, ends and keys of what is shown, each once", () => {
    // 60: a key after its clip's end shows nowhere; 0: nothing comes before it
    expect(changesIn(project, 0, 99)).toEqual([12, 20, 25, 33, 50]);
  });

  it("stays in the range, both ends included", () => {
    expect(changesIn(project, 20, 33)).toEqual([20, 25, 33]);
    expect(changesIn(project, 51, 99)).toEqual([]);
  });
});

it("clipsAt gives each clip's box in the frame, moved, scaled and turned with it", () => {
  const project = projectOf(
    track("a", [clip("plain", 0, 50), clip("later", 50, 10)]),
    track("b", [clip("moved", 0, 50, { transform: { x: 10, y: -5, scale: 2 } })]),
    track("c", [clip("turned", 0, 50, { transform: { rotation: 90 } })]),
    track("d", [clip("silent", 0, 50)]),
  );
  // around the middle of the frame, 100,50
  const b = { x: 90, y: 45, width: 20, height: 10 };
  expect(clipsAt(project, 0, { plain: b, moved: b, turned: b, silent: null })).toEqual([
    { id: "plain", box: b },
    { id: "moved", box: { x: 90, y: 35, width: 40, height: 20 } },
    { id: "turned", box: { x: 95, y: 40, width: 10, height: 20 } },
    { id: "silent", box: null },
  ]);
});

it("clipsAt has no box for one too large to say", () => {
  const far = { transform: { x: 1e17 } };
  const large = { transform: { scale: 1e15 } };
  const project = projectOf(
    track("a", [clip("far", 0, 50, far)]),
    track("b", [clip("large", 0, 50, large)]),
    track("c", [clip("wild", 0, 50)]),
  );
  const b = { x: 90, y: 45, width: 20, height: 10 };
  const bounds = { far: b, large: { ...b, width: 900 }, wild: { ...b, x: -1e20 } };
  expect(clipsAt(project, 0, bounds).map((c) => c.box)).toEqual([null, null, null]);
});

describe("coveredBy", () => {
  it("leaves out the parts that only show sometimes, which are all that an app omits", () => {
    const by = coveredBy("reels", { width: 1080, height: 1920 });
    const column = Array.from({ length: 192 }, (_, i) =>
      by?.({ x: 900, y: i * 10, width: 10, height: 10 }),
    ).flat();
    expect(column).toContain("Button column");
    expect(column).not.toContain("Button column, raised");
    for (const app of BUILTIN_APPS)
      for (const set of BUILTIN_SETS.filter((s) => app.viewers.includes(s.id)))
        for (const r of set.regions) if (app.omit?.includes(r.id)) expect(r.sometimes).toBe(true);
  });

  it("names what of the app covers a box, and nothing for one that is clear or fills the frame", () => {
    const by = coveredBy("reels", { width: 1080, height: 1920 });
    expect(by?.({ x: 400, y: 800, width: 200, height: 200 })).toEqual([]);
    expect(by?.({ x: 0, y: 0, width: 1080, height: 1920 })).toEqual([]);
    expect(by?.({ x: 400, y: 1850, width: 200, height: 60 })?.length).toBeGreaterThan(0);
    expect(by?.({ x: -50, y: 800, width: 200, height: 200 })).toContain(
      "Edge that some phones cut off",
    );
  });

  it("has none for another shape of video", () => {
    expect(coveredBy("reels", { width: 1920, height: 1080 })).toBeNull();
  });
});
