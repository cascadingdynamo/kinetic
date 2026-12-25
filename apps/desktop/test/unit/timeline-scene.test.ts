/**
 * What the Timeline panel draws (plan Task 27, `ui/panels/timeline/scene.ts`): every clip's box
 * and diamonds in pixels for a view, only the clips and lanes on screen (windowing), the
 * selection. The playhead is not part of it: playing redraws only the playhead's own parts
 * (the ruler, its line and the diamonds it is on). The components only place what this gives.
 */
import { describe, expect, it } from "vitest";
import type { View } from "../../src/ui/look/kit/viewport-math.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import {
  KEY_HALF_PX,
  matesOf,
  OVERSCAN_PX,
  type Scene,
  TIMELINE_DIMS,
  timelineScene,
} from "../../src/ui/panels/timeline/scene.js";
import { bigProject, timelineDoc } from "./helpers/timeline-doc.js";

const view = (scale: number, x = 0): View => ({ scale, offset: { x, y: 0 } });
const NONE: ReadonlySet<string> = new Set();

function sceneOf(
  doc: unknown,
  o: { view: View; width: number; height: number; scrollTop?: number; before?: Scene },
  selected = NONE,
) {
  const model = buildTimeline(doc);
  return timelineScene({
    model,
    layout: layoutLanes(model, TIMELINE_DIMS),
    view: o.view,
    width: o.width,
    scrollTop: o.scrollTop ?? 0,
    viewHeight: o.height,
    selected,
    before: o.before,
  });
}

describe("the Timeline's scene", () => {
  it("puts each clip at its frames' x and width for the scale, on its lane", () => {
    const s = sceneOf(timelineDoc(), { view: view(4, 10), width: 2000, height: 600 });
    const b = s.clips.find((c) => c.id === "b");
    expect(b).toMatchObject({ x: 250, w: 120, top: 0, name: "Rectangle", selected: false });
    const d = s.clips.find((c) => c.id === "d");
    expect(d).toMatchObject({ x: 170, w: 40, top: TIMELINE_DIMS.laneHeight });
    // a lane per track, stacked at the lane height
    expect(s.lanes.map((l) => [l.id, l.y, l.name])).toEqual([
      ["main", 0, "Main"],
      ["over", 34, "Over"],
      ["sound", 68, "Sound"],
      ["held", 102, "Held"],
    ]);
    expect(s.lanes[3]?.locked).toBe(true);
    expect(s.height).toBe(4 * 34);
  });

  it("carries each clip's colour label, whether it is off, and whether it is grouped (Task 37)", () => {
    const doc = timelineDoc() as unknown as { tracks: { clips: Record<string, unknown>[] }[] };
    Object.assign(doc.tracks[0]?.clips[0] ?? {}, { label: "teal", enabled: false, group: "g" });
    Object.assign(doc.tracks[1]?.clips[0] ?? {}, { group: "g" });
    // a group of one (its other members deleted) is not called grouped
    Object.assign(doc.tracks[0]?.clips[1] ?? {}, { group: "lone" });
    const s = sceneOf(doc, { view: view(4, 10), width: 2000, height: 600 });
    expect(s.clips.find((c) => c.id === "a")).toMatchObject({
      label: "teal",
      enabled: false,
      grouped: true,
    });
    const b = s.clips.find((c) => c.id === "b");
    expect(b?.id).toBe(doc.tracks[0]?.clips[1]?.id);
    expect(b).toMatchObject({ enabled: true, grouped: false });
    expect(b?.label).toBeUndefined();
    // the group's id, for pointing at one clip to ring the others: only a real group's
    expect(s.clips.find((c) => c.id === "a")?.group).toBe("g");
    expect(b?.group).toBeUndefined();
  });

  it("gives an audio clip its sound: the asset and the content frames its drawn box shows (Task 39)", () => {
    const doc = timelineDoc() as unknown as { tracks: { clips: Record<string, unknown>[] }[] };
    const whole = sceneOf(doc, { view: view(4), width: 2000, height: 600 });
    expect(whole.clips.find((c) => c.id === "s")?.sound).toEqual({ asset: "snd", from: 0, to: 40 });
    // a visual clip has none
    expect(whole.clips.find((c) => c.id === "a")?.sound).toBeUndefined();
    // offset 15: its content starts 15 frames into the file (a new document: models are cached)
    const offsetDoc = () => {
      const d = timelineDoc() as unknown as typeof doc;
      for (const t of d.tracks) for (const c of t.clips) if (c.id === "s") c.offset = 15;
      return d;
    };
    const off = sceneOf(offsetDoc(), { view: view(4), width: 2000, height: 600 });
    expect(off.clips.find((c) => c.id === "s")?.sound).toEqual({ asset: "snd", from: 15, to: 55 });
    // scrolled so the clip's start is cut off: the drawn box shows from that frame on
    const cut = sceneOf(offsetDoc(), { view: view(4, -200), width: 2000, height: 600 });
    const from = (200 - OVERSCAN_PX) / 4;
    expect(cut.clips.find((c) => c.id === "s")?.sound).toEqual({
      asset: "snd",
      from: 15 + from,
      to: 55,
    });
  });

  it("keeps audio columns on the same content across one-pixel pans", () => {
    const audio = (x: number) =>
      sceneOf(timelineDoc(), { view: view(4, x), width: 80, height: 600 }).clips.find(
        (c) => c.id === "s",
      );
    const first = audio(-100);
    const pan = audio(-101);
    expect(first?.sound?.from).toBe(9);
    expect(pan?.sound?.from).toBe(first?.sound?.from);
    expect(pan?.x).toBe((first?.x ?? 0) - 1);
    expect(audio(-102)?.sound?.from).toBe(9.5);
  });

  it("pointing at a grouped clip rings its group's other clips, not itself or other groups", () => {
    const clips = [
      { id: "a", group: "g" },
      { id: "b", group: "g" },
      { id: "c", group: "g" },
      { id: "d", group: "h" },
      { id: "e" },
    ];
    expect([...matesOf(clips, "a")].sort()).toEqual(["b", "c"]);
    expect(matesOf(clips, "e").size).toBe(0);
    expect(matesOf(clips, null).size).toBe(0);
    expect(matesOf(clips, "gone").size).toBe(0);
  });

  it("draws a clip's diamonds from its own left", () => {
    const s = sceneOf(timelineDoc(), { view: view(4, 10), width: 2000, height: 600 });
    const b = s.clips.find((c) => c.id === "b");
    // keys at 60 and 75 on x, 75 on w, the Shadow's at 80: one diamond per frame in the clip row
    expect(b?.keys).toMatchObject([
      { frame: 60, x: KEY_HALF_PX },
      { frame: 75, x: 60 },
      { frame: 80, x: 80 },
    ]);
  });

  it("keeps a clip's diamonds inside it, so touching clips' first and last ones don't meet", () => {
    // 4 px a frame: c0_1 (20–35) at x = 80, 60 wide; keys on its first frame (20) and last (34)
    const s = sceneOf(bigProject(1, 3), { view: view(4, 0), width: 400, height: 100 });
    const c = s.clips.find((x) => x.id === "c0_1");
    expect(c?.keys).toMatchObject([
      { frame: 20, x: KEY_HALF_PX },
      { frame: 34, x: 60 - KEY_HALF_PX },
    ]);
  });

  it("keeps a clip's name in view when the clip starts left of it", () => {
    // 4 px a frame from x = -100: b (60–90) starts at x = 140, in view; a (0–30) at -100
    const s = sceneOf(timelineDoc(), { view: view(4, -100), width: 2000, height: 600 });
    const a = s.clips.find((c) => c.id === "a");
    expect(a?.nameX).toBe(-(a?.x ?? 0));
    expect((a?.x ?? 0) + (a?.nameX ?? 0)).toBe(0);
    expect(s.clips.find((c) => c.id === "b")?.nameX).toBe(0);
  });

  it("marks the selected clips", () => {
    const s = sceneOf(
      timelineDoc(),
      { view: view(4), width: 2000, height: 600 },
      new Set(["a", "d"]),
    );
    expect(s.clips.filter((c) => c.selected).map((c) => c.id)).toEqual(["a", "d"]);
  });

  it("windows a 500-clip project: only the clips and lanes on screen, every one of them", () => {
    const doc = bigProject(10, 50); // 10 tracks of 50 clips, 15 frames every 20
    // 2 px a frame, scrolled to frame 300; 4 lanes high, scrolled down 3 lanes
    const v = view(2, -600);
    const s = sceneOf(doc, { view: v, width: 400, height: 4 * 34, scrollTop: 3 * 34 });
    const model = buildTimeline(doc);
    // what a brute force over all 500 says is on screen, with the overscan around it
    const want = [...model.clips.values()]
      .filter((c) => {
        const x0 = -600 + c.from * 2;
        const x1 = -600 + c.end * 2;
        const y0 = c.track * 34;
        return (
          x1 > -OVERSCAN_PX &&
          x0 < 400 + OVERSCAN_PX &&
          y0 + 34 > 3 * 34 - OVERSCAN_PX &&
          y0 < 7 * 34 + OVERSCAN_PX
        );
      })
      .map((c) => c.id)
      .sort();
    expect(s.clips.map((c) => c.id).sort()).toEqual(want);
    // 8 lanes of 14: under a quarter of the project
    expect(s.clips.length).toBeLessThan(125);
    expect(s.lanes.length).toBeLessThan(10);
    expect(s.height).toBe(10 * 34);
  });

  it("cuts a clip far wider than the box to the box and a margin, its diamonds with it", () => {
    const doc = bigProject(1, 3);
    // 100 px a frame: clip 1 (20..35) runs from x = -100 to 1400 in a 400 px box
    const cut = sceneOf(doc, { view: view(100, -2100), width: 400, height: 100 });
    const c = cut.clips.find((x) => x.id === "c0_1");
    expect(c?.x).toBe(-OVERSCAN_PX);
    expect((c?.x ?? 0) + (c?.w ?? 0)).toBe(400 + OVERSCAN_PX);
    // its keys (20 and 34) are both off what is drawn
    expect(c?.keys).toMatchObject([]);
    // from x = 50: its key at 20 is at its left, the one at 34 (x = 1450) is cut off
    const right = sceneOf(doc, { view: view(100, -1950), width: 400, height: 100 });
    expect(right.clips.find((x) => x.id === "c0_1")?.keys).toMatchObject([
      { frame: 20, x: KEY_HALF_PX },
    ]);
  });

  it("keeps every clip and lane that is drawn the same, so a step of a drag draws one clip", () => {
    const box = { view: view(2), width: 2000, height: 600 };
    /** The project with a clip changed, every part of it a new object. */
    const changed = (clip: object, track: object = {}) => {
      const doc = structuredClone(bigProject(10, 50)) as unknown as {
        tracks: { clips: object[] }[];
      };
      Object.assign(doc.tracks[4] ?? {}, track);
      Object.assign(doc.tracks[4]?.clips[7] ?? {}, clip);
      return doc;
    };
    const moved = (s: Scene, before: Scene) => [
      ...s.clips.filter((c) => !before.clips.includes(c)).map((c) => c.id),
      ...s.lanes.filter((l) => !before.lanes.includes(l)).map((l) => l.id),
    ];
    const first = sceneOf(changed({}), box);
    expect(first.clips.length).toBeGreaterThan(400);
    let before = first;
    for (const from of [141, 142, 143]) {
      const s = sceneOf(changed({ from }), { ...box, before });
      expect(moved(s, before)).toEqual(["c4_7"]);
      expect(s.clips.find((c) => c.id === "c4_7")?.from).toBe(from);
      before = s;
    }
    // what is kept is what would be drawn: nothing old stays
    for (const [clip, track] of [
      [{ name: "New" }],
      [{ enabled: false }],
      [{ duration: 9 }],
      [{ label: "teal" }],
      [{}, { locked: true, name: "Other" }],
    ] as [object, object?][]) {
      const doc = changed(clip, track);
      expect(sceneOf(doc, { ...box, before })).toEqual(sceneOf(doc, box));
    }
    const selected = new Set(["c4_7"]);
    expect(moved(sceneOf(changed({}), { ...box, before: first }, selected), first)).toEqual([
      "c4_7",
    ]);
    const zoomed = { ...box, view: view(3) };
    expect(sceneOf(changed({}), { ...zoomed, before: first })).toEqual(
      sceneOf(changed({}), zoomed),
    );
  });

  it("gives a clip under a pixel wide room to be seen and hit", () => {
    const s = sceneOf(bigProject(1, 3), { view: view(0.01), width: 400, height: 100 });
    for (const c of s.clips) expect(c.w).toBeGreaterThanOrEqual(2);
  });
});
