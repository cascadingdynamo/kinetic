/**
 * The clips that dropped files become (`model/import-clips.ts`): pictures in a row on one track,
 * each sound on a track of its own, by the Add menu's landing rule; and which lanes refuse a drag.
 */
import { applyBatchToText, createOperationContext } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import type { ImportedAsset } from "../../src/shared/imports.js";
import { newTrack } from "../../src/ui/panels/timeline/add-clip.js";
import {
  askedOutline,
  clipsOf,
  type Dragged,
  dropPlace,
  pictureSize,
  refusesAll,
} from "../../src/ui/panels/timeline/model/import-clips.js";
import type { PointerPlace } from "../../src/ui/panels/timeline/model/landing.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { updateTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

type Part = Record<string, unknown>;
const track = (id: string, kind: "visual" | "audio", clips: Part[] = [], extra: Part = {}) => ({
  id,
  name: id,
  kind,
  clips,
  ...extra,
});
const rect = (id: string, from: number, duration: number) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
});
const base = (index: number, asset: string) => ({ index, asset, name: asset, already: false });
const picture = (asset: string, width = 400, height = 200): ImportedAsset => ({
  ...base(0, asset),
  kind: "image",
  width,
  height,
  moving: false,
});
const sound = (asset: string, seconds: number): ImportedAsset => ({
  ...base(0, asset),
  kind: "audio",
  seconds,
});
const font: ImportedAsset = { ...base(0, "f"), kind: "font" };

/** Runs the calls through the real operations; gives each track's clips as `asset@from+length`. */
function placed(tracks: Part[], files: ImportedAsset[], place: PointerPlace) {
  const assets = files.map((f) => ({ id: f.asset, type: f.kind, path: `assets/${f.asset}` }));
  const doc = { ...timelineDoc(), tracks, assets };
  const model = updateTimeline(null, undefined, doc);
  const ctx = createOperationContext();
  const { calls, clips } = clipsOf(files, {
    model,
    place,
    fps: 30,
    video: { width: 1080, height: 1920 },
    length: 150,
    newId: ctx.newId,
    newTrack: (id, kind, made) => newTrack(model, id, kind, made),
  });
  if (calls.length === 0) return { lanes: {}, clips };
  const r = applyBatchToText(JSON.stringify(doc), calls, ctx);
  if (!("text" in r)) throw new Error(JSON.stringify(r));
  const after = JSON.parse(r.text) as { tracks: { name: string; clips: Part[] }[] };
  const say = (c: Part) =>
    `${(c.props as Part | undefined)?.asset ?? c.asset ?? c.id}@${c.from}+${c.duration}`;
  return { lanes: Object.fromEntries(after.tracks.map((t) => [t.name, t.clips.map(say)])), clips };
}

describe("clipsOf", () => {
  it("puts pictures in a row on the lane pointed at, from the pointer", () => {
    const { lanes, clips } = placed([track("v", "visual")], [picture("a"), picture("b")], {
      track: "v",
      frame: 12,
      fps: 30,
    });
    expect(lanes).toEqual({ v: ["a@12+150", "b@162+150"] });
    expect(clips).toHaveLength(2);
  });

  it("keeps the row together where it fits, and moves nothing", () => {
    const { lanes } = placed(
      [track("v", "visual", [rect("r", 200, 50)])],
      [picture("a"), picture("b")],
      { track: "v", frame: 100, fps: 30 },
    );
    expect(lanes).toEqual({ v: ["r@200+50", "a@250+150", "b@400+150"] });
  });

  it("makes one new track below the lanes, or for a lane that got locked meanwhile", () => {
    for (const place of [null, "v"]) {
      const { lanes } = placed(
        [track("v", "visual", [], { locked: true })],
        [picture("a"), picture("b")],
        { track: place, frame: 0, fps: 30 },
      );
      expect(lanes).toEqual({ v: [], "Track 2": ["a@0+150", "b@150+150"] });
    }
  });

  it("makes no clip longer than a day of a sound that says it is", () => {
    const { lanes } = placed([track("s", "audio")], [sound("a", 9e6)], {
      track: "s",
      frame: 0,
      fps: 30,
    });
    expect(lanes).toEqual({ s: [`a@0+${86_400 * 30}`] });
  });

  it("gives each sound a track of its own, its length rounded up to a whole frame", () => {
    const { lanes } = placed(
      [track("s1", "audio"), track("s2", "audio")],
      [sound("a", 1.01), sound("b", 2), sound("c", 0.001)],
      { track: "s2", frame: 30, fps: 30 },
    );
    expect(lanes).toEqual({ s1: ["b@30+60"], s2: ["a@30+31"], "Track 3": ["c@30+1"] });
  });

  it("sends the sounds dropped on a lane for pictures to audio tracks, named apart", () => {
    const { lanes } = placed(
      [track("v", "visual")],
      [sound("a", 1), picture("p"), font, sound("b", 1)],
      { track: "v", frame: 5, fps: 30 },
    );
    expect(lanes).toEqual({ v: ["p@5+150"], "Track 2": ["a@5+30"], "Track 3": ["b@5+30"] });
  });

  it("puts pictures dropped on a lane for sounds on the top track for what is seen, if free", () => {
    const at = { track: "s", frame: 5, fps: 30 };
    const lanes = (clips: Part[]) =>
      placed([track("v", "visual", clips), track("s", "audio")], [picture("a")], at).lanes;
    expect(lanes([])).toEqual({ v: ["a@5+150"], s: [] });
    expect(lanes([rect("r", 100, 50)])).toEqual({ v: ["r@100+50"], s: [], "Track 3": ["a@5+150"] });
  });

  it("makes a new track for each sound dropped below the lanes, as the outline there says", () => {
    const { lanes } = placed([track("s", "audio")], [sound("a", 1), sound("b", 1)], {
      track: null,
      frame: 5,
      fps: 30,
    });
    expect(lanes).toEqual({ s: [], "Track 2": ["a@5+30"], "Track 3": ["b@5+30"] });
  });

  it("makes no clip of a font", () => {
    expect(placed([track("v", "visual")], [font], { track: "v", frame: 0, fps: 30 }).clips).toEqual(
      [],
    );
  });
});

it("shows a picture whole and in its proportions, smaller to fit but never larger", () => {
  const video = { width: 1080, height: 1920 };
  expect(pictureSize({ width: 400, height: 200 }, video)).toEqual({ w: 400, h: 200 });
  expect(pictureSize({ width: 8064, height: 6048 }, video)).toEqual({ w: 1080, h: 810 });
  expect(pictureSize({ width: 20_000, height: 1 }, video)).toEqual({ w: 1080, h: 1 });
});

describe("refusesAll", () => {
  const drag = (o: Partial<Dragged>): Dragged => ({ pictures: 0, sounds: 0, unknown: 0, ...o });
  const lane = (kind: "visual" | "audio", locked = false) => {
    const doc = { ...timelineDoc(), tracks: [track("x", kind, [], locked ? { locked } : {})] };
    const [box] = updateTimeline(null, undefined, doc).tracks;
    if (!box) throw new Error("no track");
    return box;
  };
  it("is for a locked lane, and one that can hold none of the files", () => {
    expect(refusesAll(lane("visual", true), drag({ pictures: 1 }))).toBe(true);
    expect(refusesAll(lane("visual"), drag({ sounds: 1 }))).toBe(true);
    expect(refusesAll(lane("audio"), drag({ pictures: 2 }))).toBe(true);
    expect(refusesAll(lane("audio"), drag({ pictures: 2, sounds: 1 }))).toBe(false);
    expect(refusesAll(lane("audio"), drag({ unknown: 1 }))).toBe(false);
  });
});

const DIMS = { laneHeight: 40, rowHeight: 20 };
const drawn = (tracks: Part[]) => {
  const model = updateTimeline(null, undefined, { ...timelineDoc(), tracks });
  return { model, layout: layoutLanes(model, DIMS) };
};
const dragged = (o: Partial<Dragged>): Dragged => ({ pictures: 0, sounds: 0, unknown: 0, ...o });

it("puts the clips at the time asked for when the frame rate has changed since", () => {
  const at = { track: "v", frame: 60, fps: 60 };
  expect(placed([track("v", "visual")], [picture("a")], at).lanes).toEqual({ v: ["a@30+150"] });
});

describe("dropPlace", () => {
  // five lanes, 200 px in all, of which the panel shows the 100 from the second lane's middle on
  const ids = ["a", "b", "c", "d", "e"];
  const { layout } = drawn(ids.map((id) => track(id, "visual")));
  const lanes = { left: 200, right: 1000, top: 440, bottom: 640 };
  const shown = { left: 0, right: 1010, top: 500, bottom: 600 };
  const view = { scale: 2, offset: { x: 0, y: 0 } };
  const at = (x: number, y: number) => dropPlace({ x, y }, lanes, shown, layout, view, 30);

  it("is the lane and frame under the pointer", () => {
    expect(at(300, 505)).toEqual({ track: "b", frame: 50, fps: 30 });
    expect(at(300, 599)).toEqual({ track: "d", frame: 50, fps: 30 });
  });

  it("is nowhere over the part of the lanes that is scrolled out of the panel", () => {
    expect(at(300, 499)).toBeNull(); // the ruler
    expect(at(300, 600)).toBeNull(); // the status bar
    expect(at(199, 550)).toBeNull(); // the track headers
    expect(at(1000, 550)).toBeNull(); // the scrollbar
  });

  it("is a new track below the last lane", () => {
    const tall = { ...lanes, top: 340 };
    expect(dropPlace({ x: 300, y: 590 }, tall, shown, layout, view, 30)).toEqual({
      track: null,
      frame: 50,
      fps: 30,
    });
  });
});

describe("askedOutline", () => {
  const { model, layout } = drawn([
    track("v", "visual", [rect("r", 0, 100)]),
    track("s", "audio"),
    track("no", "visual", [], { locked: true }),
  ]);
  const outline = (place: PointerPlace, what?: Dragged) =>
    askedOutline({ model, layout, place, what, length: 150 });

  it("is on the lane, at its free start, as long as the row of pictures", () => {
    expect(outline({ track: "v", frame: 90, fps: 30 }, dragged({ pictures: 2 }))).toEqual({
      from: 100,
      length: 300,
      y: 0,
    });
    expect(outline({ track: "s", frame: 9, fps: 30 }, dragged({ sounds: 3 }))).toEqual({
      from: 9,
      length: 150,
      y: 40,
    });
  });

  it("is under the last lane where a new track would come, for files and for the Add menu", () => {
    const place = { track: null, frame: 9, fps: 30 };
    const under = { from: 9, length: 150, y: 120 };
    expect(outline(place)).toEqual(under);
    expect(outline(place, dragged({ sounds: 2 }))).toEqual(under);
    expect(outline(place, dragged({ pictures: 2 }))).toEqual({ ...under, length: 300 });
  });

  it("names the lane that refuses", () => {
    expect(outline({ track: "no", frame: 0, fps: 30 })).toEqual({ refused: "no" });
    expect(outline({ track: "s", frame: 0, fps: 30 })).toEqual({ refused: "s" });
    expect(outline({ track: "v", frame: 0, fps: 30 }, dragged({ sounds: 1 }))).toEqual({
      refused: "v",
    });
  });
});
