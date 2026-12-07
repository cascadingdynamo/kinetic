/**
 * The Timeline model's geometry (plan Task 27A, `ui/panels/timeline/model/`): frame ↔ x on the
 * kit Viewport's view, lanes, windowing and hit-testing. No DOM: plain data in, plain data out.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { View } from "../../src/ui/look/kit/viewport-math.js";
import {
  frameAtX,
  framesPx,
  frameUnderX,
  frameX,
  lineX,
  visibleFrames,
} from "../../src/ui/panels/timeline/model/frames.js";
import { type Hit, hitTest } from "../../src/ui/panels/timeline/model/hit-test.js";
import { keyY, laneAtY, lanesInY, layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import {
  buildTimeline,
  clipAtFrame,
  visibleClips,
} from "../../src/ui/panels/timeline/model/model.js";
import { EDGE_PX } from "../../src/ui/panels/timeline/use-lanes-pointer.js";
import { bigProject, timelineDoc } from "./helpers/timeline-doc.js";

const view = (scale: number, x = 0): View => ({ scale, offset: { x, y: 0 } });
const dims = { laneHeight: 40, rowHeight: 20 };

describe("a line through the lanes (#301)", () => {
  it("at the lanes' left edge sits whole inside them: its middle at least half its width in", () => {
    // the playhead's line is 2 px: at frame 0 with the view at the start its middle is at 1
    expect(lineX(0, 2)).toBe(1);
    expect(lineX(0.4, 2)).toBe(1);
    expect(lineX(1, 2)).toBe(1);
    expect(lineX(1.5, 2)).toBe(1.5);
    expect(lineX(300, 2)).toBe(300);
  });
  it("stays out of sight when its frame is scrolled off to the left", () => {
    expect(lineX(-1, 2)).toBe(-1);
    expect(lineX(-400, 2)).toBe(-400);
  });
});

describe("frame ↔ x on the Viewport's view", () => {
  it("puts a frame at offset + frame × scale, and a span at frames × scale", () => {
    expect(frameX(view(4, 10), 25)).toBe(110);
    expect(framesPx(view(4), 30)).toBe(120);
    expect(frameX(view(0.5, -100), 400)).toBe(100);
  });
  it("gives the nearest frame boundary under x, a whole frame ≥ 0", () => {
    expect(frameAtX(view(4, 10), 110)).toBe(25);
    expect(frameAtX(view(4, 10), 111.9)).toBe(25);
    expect(frameAtX(view(4, 10), 112.1)).toBe(26);
    expect(frameAtX(view(4, 10), -50)).toBe(0);
  });
  it("gives the frame whose cell holds x", () => {
    expect(frameUnderX(view(4, 10), 113.9)).toBe(25);
    expect(frameUnderX(view(4, 10), 114)).toBe(26);
    expect(frameUnderX(view(4, 10), 0)).toBe(0);
  });
  it("gives the frames a width shows, whole and from 0", () => {
    expect(visibleFrames(view(2, 0), 100)).toEqual({ from: 0, to: 50 });
    expect(visibleFrames(view(2, -41), 100)).toEqual({ from: 20, to: 71 });
    expect(visibleFrames(view(3, 30), 100)).toEqual({ from: 0, to: 24 });
  });
});

describe("the model", () => {
  const m = buildTimeline(timelineDoc());
  it("holds the tracks in order, their clips by start", () => {
    expect(m.tracks.map((t) => [t.id, t.kind, t.locked])).toEqual([
      ["main", "visual", false],
      ["over", "visual", false],
      ["sound", "audio", false],
      ["held", "visual", true],
    ]);
    expect(m.tracks[0]?.clips.map((c) => [c.id, c.from, c.end])).toEqual([
      ["a", 0, 30],
      ["b", 60, 90],
      ["c", 100, 110],
    ]);
  });
  it("names each track and clip as the Timeline shows it, with a clip's colour label and on/off", () => {
    expect(m.tracks.map((t) => t.name)).toEqual(["Main", "Over", "Sound", "Held"]);
    const doc = timelineDoc();
    const main = (doc.tracks as unknown[])[0] as { clips: Record<string, unknown>[] };
    Object.assign(main.clips[0] as object, { name: "Title card", label: "teal", enabled: false });
    Object.assign(main.clips[1] as object, { label: "mauve" });
    const n = buildTimeline(doc);
    // its own name first, then what it shows: the component, or the audio clip's asset
    expect(["a", "b", "s"].map((id) => n.clips.get(id)?.name)).toEqual([
      "Title card",
      "Rect",
      "snd",
    ]);
    // a label outside the list is no label (Live Checks names it), absent enabled is on
    expect(["a", "b", "c"].map((id) => n.clips.get(id)?.label)).toEqual([
      "teal",
      undefined,
      undefined,
    ]);
    expect(["a", "b"].map((id) => n.clips.get(id)?.enabled)).toEqual([false, true]);
    // a track with no usable name shows its id
    const bare = timelineDoc();
    ((bare.tracks as unknown[])[1] as Record<string, unknown>).name = "";
    expect(buildTimeline(bare).tracks[1]?.name).toBe("over");
  });
  it("gives a clip its keys inside it, by frame, each on its value's row", () => {
    const b = m.clips.get("b");
    expect(b?.rows).toEqual([
      ["transform", "x"],
      ["props", "w"],
      ["modifiers", "m1", "props", "x"],
    ]);
    expect(b?.keys.map((k) => [k.id, k.frame, k.row])).toEqual([
      ["k1", 60, 0],
      ["k2", 75, 0],
      ["k4", 75, 1],
      ["k5", 80, 2],
    ]);
  });
  it("finds the clip at a frame on a track", () => {
    const main = m.tracks[0];
    if (!main) throw new Error("track");
    expect(clipAtFrame(main, 59.9)).toBeUndefined();
    expect(clipAtFrame(main, 60)?.id).toBe("b");
    expect(clipAtFrame(main, 89.9)?.id).toBe("b");
    expect(clipAtFrame(main, 90)).toBeUndefined();
  });
  it("skips what it can't read instead of throwing", () => {
    const odd = buildTimeline({ tracks: [null, { id: "x", kind: "visual", clips: [1, {}] }] });
    expect(odd.tracks.map((t) => t.clips.length)).toEqual([0]);
    expect(odd.unread).toBe(2);
    expect(buildTimeline(null).tracks).toEqual([]);
  });
  it("keeps the frames an unreadable clip takes up, as the operations count them", () => {
    const doc = timelineDoc();
    const main = (doc.tracks as { clips: Record<string, unknown>[] }[])[0];
    main?.clips.push({ id: "half", component: "Rect", from: 40.5, duration: 10, props: {} });
    main?.clips.push({ id: "a", component: "Rect", from: 120, duration: 5, props: {} });
    const mm = buildTimeline(doc);
    expect(mm.unread).toBe(2);
    expect(mm.clips.has("half")).toBe(false);
    expect(mm.tracks[0]?.hidden).toEqual([
      { id: "half", from: 40, end: 51 },
      { id: "a", from: 120, end: 125 },
    ]);
  });
});

describe("lanes", () => {
  const m = buildTimeline(timelineDoc());
  it("stacks the tracks in order at the lane height", () => {
    const l = layoutLanes(m, dims);
    expect(l.lanes.map((x) => [x.track, x.y, x.height])).toEqual([
      ["main", 0, 40],
      ["over", 40, 40],
      ["sound", 80, 40],
      ["held", 120, 40],
    ]);
    expect(l.height).toBe(160);
  });
  it("grows a lane by a row per animated value of an expanded clip", () => {
    const l = layoutLanes(m, dims, new Set(["b"]));
    expect(l.lanes.map((x) => [x.y, x.height, x.rows])).toEqual([
      [0, 100, 3],
      [100, 40, 0],
      [140, 40, 0],
      [180, 40, 0],
    ]);
    const main = l.lanes[0];
    if (!main) throw new Error("lane");
    expect(keyY(main, dims)).toBe(20);
    expect(keyY(main, dims, 0)).toBe(50);
    expect(keyY(main, dims, 2)).toBe(90);
  });
  it("puts the clip row's diamonds where the density draws them (under the name)", () => {
    const l = layoutLanes(m, { ...dims, keyRow: 30 });
    const over = l.lanes[1];
    if (!over) throw new Error("lane");
    expect(keyY(over, { ...dims, keyRow: 30 })).toBe(70);
    // a value row is unchanged by it
    expect(keyY(over, { ...dims, keyRow: 30 }, 0)).toBe(90);
  });
  it("finds the lane at y and the lanes a band of y shows", () => {
    const l = layoutLanes(m, dims);
    expect(laneAtY(l, 0)).toBe(0);
    expect(laneAtY(l, 79.9)).toBe(1);
    expect(laneAtY(l, 160)).toBeUndefined();
    expect(laneAtY(l, -1)).toBeUndefined();
    expect(lanesInY(l, 50, 130)).toEqual({ first: 1, last: 3 });
    expect(lanesInY(l, 500, 600)).toBeNull();
  });
});

describe("windowing", () => {
  it("gives the clips in a frame range on a range of lanes", () => {
    const m = buildTimeline(timelineDoc());
    const ids = (r: { id: string }[]) => r.map((c) => c.id).sort();
    expect(ids(visibleClips(m, { from: 25, to: 61 }, { first: 0, last: 3 }))).toEqual([
      "a",
      "b",
      "d",
      "s",
    ]);
    expect(ids(visibleClips(m, { from: 30, to: 60 }, { first: 0, last: 0 }))).toEqual([]);
    expect(ids(visibleClips(m, { from: 0, to: 1000 }, { first: 3, last: 3 }))).toEqual(["e"]);
  });
  for (const n of [500, 5000]) {
    it(`matches a plain scan on ${n} clips, looking at few more than it gives`, () => {
      const m = buildTimeline(bigProject(5, n / 5));
      for (const [from, to] of [
        [0, 50],
        [1003, 1400],
        [(n / 5) * 20 - 30, (n / 5) * 20 + 100],
      ] as const) {
        const stats = { visited: 0 };
        const got = visibleClips(m, { from, to }, { first: 1, last: 3 }, stats);
        const want = m.tracks
          .slice(1, 4)
          .flatMap((t) => t.clips.filter((c) => c.end > from && c.from < to));
        expect(got.map((c) => c.id)).toEqual(want.map((c) => c.id));
        // a binary search per lane, then each clip it gives and the one that stops it
        const perLane = Math.ceil(Math.log2(n / 5)) + 3;
        expect(stats.visited).toBeLessThanOrEqual(got.length + 3 * perLane);
      }
    });
  }
});

describe("windowing a broken file", () => {
  // x lies under y and z (a file the operations would refuse to write, opened anyway)
  const broken = buildTimeline({
    tracks: [
      {
        id: "t",
        kind: "visual",
        clips: [
          { id: "x", from: 0, duration: 1000 },
          { id: "y", from: 100, duration: 10 },
          { id: "z", from: 500, duration: 10 },
        ],
      },
    ],
  });
  const ids = (r: { id: string }[]) => r.map((c) => c.id);
  it("finds a clip that starts before the window and ends after it", () => {
    expect(ids(visibleClips(broken, { from: 200, to: 300 }, { first: 0, last: 0 }))).toEqual(["x"]);
  });
  it("finds overlapping clips together", () => {
    expect(ids(visibleClips(broken, { from: 105, to: 120 }, { first: 0, last: 0 }))).toEqual([
      "x",
      "y",
    ]);
    expect(ids(visibleClips(broken, { from: 0, to: 1000 }, { first: 0, last: 0 }))).toEqual([
      "x",
      "y",
      "z",
    ]);
  });
  it("gives the frames two clips share to the one that starts first", () => {
    const t = broken.tracks[0];
    if (!t) throw new Error("track");
    expect(clipAtFrame(t, 105)?.id).toBe("x");
  });
});

describe("hit-testing", () => {
  const m = buildTimeline(timelineDoc());
  const lanes = layoutLanes(m, dims);
  const v = view(4, 0);
  const o = { edgePx: 8, keyPx: 6 };
  const at = (x: number, y: number, ls = lanes, opts: object = o): Hit =>
    hitTest(m, ls, dims, v, { x, y }, { ...o, ...opts });
  it("finds a clip's body", () => {
    expect(at(300, 10)).toEqual({ kind: "clip", clip: "b", track: "main", frame: 75 });
  });
  it("finds an edge inside the grab zone, the nearer one in a short clip", () => {
    expect(at(241, 5)).toEqual({ kind: "edge", clip: "b", edge: "start", track: "main" });
    expect(at(359, 5)).toEqual({ kind: "edge", clip: "b", edge: "end", track: "main" });
    // c is 40 px wide: a 20 px zone shrinks to a third of it, so its middle stays a body
    const wide = { edgePx: 20 };
    expect(at(412, 5, lanes, wide)).toMatchObject({ kind: "edge", clip: "c", edge: "start" });
    expect(at(420, 5, lanes, wide)).toMatchObject({ kind: "clip", clip: "c" });
    expect(at(430, 5, lanes, wide)).toMatchObject({ kind: "edge", clip: "c", edge: "end" });
    expect(at(412, 5)).toMatchObject({ kind: "clip", clip: "c" });
  });
  it("finds a key on its diamond before the body or an edge", () => {
    expect(at(300, 20)).toEqual({
      kind: "keyframe",
      clip: "b",
      key: "k2",
      track: "main",
      path: ["transform", "x"],
    });
    expect(at(242, 20)).toMatchObject({ kind: "keyframe", clip: "b", key: "k1" });
    expect(at(242, 5)).toMatchObject({ kind: "edge", edge: "start" });
    // k3 is past b's end: no diamond, no hit
    expect(at(480, 20)).toEqual({ kind: "lane", track: "main", frame: 120 });
  });
  it("where two clips touch, takes the nearer of their diamonds", () => {
    const rect = (id: string, from: number, key: number) => ({
      id,
      component: "Rect",
      from,
      duration: 10,
      props: {},
      transform: { x: { keyframes: [{ id: `k${id}`, frame: key, value: 0 }] } },
    });
    // x 0–10 with a key on its last frame (9), y 10–20 with one on its first (10)
    const touching = buildTimeline({
      tracks: [{ id: "t", kind: "visual", clips: [rect("x", 0, 9), rect("y", 10, 10)] }],
    });
    const l = layoutLanes(touching, dims);
    const hitAt = (x: number) =>
      hitTest(touching, l, dims, v, { x, y: 20 }, { edgePx: 8, keyPx: 6 });
    // 4 px a frame: k9 at 36, k10 at 40; x 39 is in x's last frame, 1 px from k10
    expect(hitAt(39)).toMatchObject({ kind: "keyframe", clip: "y", key: "ky" });
    expect(hitAt(37)).toMatchObject({ kind: "keyframe", clip: "x", key: "kx" });
  });
  it("finds a key on a clip's first frame by the half of its diamond outside the clip", () => {
    // k1 is on b's first frame (x 240): its left half lies over the gap before b
    expect(at(237, 20)).toMatchObject({ kind: "keyframe", clip: "b", key: "k1" });
    expect(at(237, 5)).toEqual({ kind: "lane", track: "main", frame: 59 });
    expect(at(233, 20)).toEqual({ kind: "lane", track: "main", frame: 58 });
  });
  it("finds a key on its own row in an expanded clip", () => {
    const ex = new Set(["b"]);
    const l = layoutLanes(m, dims, ex);
    expect(at(300, 70, l, { expanded: ex })).toEqual({
      kind: "keyframe",
      clip: "b",
      key: "k4",
      track: "main",
      path: ["props", "w"],
    });
    expect(at(320, 90, l, { expanded: ex })).toMatchObject({ kind: "keyframe", key: "k5" });
    expect(at(330, 90, l, { expanded: ex })).toMatchObject({ kind: "clip", clip: "b" });
    // below a clip that is not expanded, the rows are empty lane
    expect(at(10, 70, l, { expanded: ex })).toEqual({ kind: "lane", track: "main", frame: 2 });
  });
  it("finds an empty lane, and nothing below the last", () => {
    expect(at(200, 50)).toEqual({ kind: "lane", track: "over", frame: 50 });
    expect(at(200, 500)).toEqual({ kind: "none" });
  });
});

describe("a clip edge's cursor zone", () => {
  // the resize cursor shows where a press trims: the hit-test's zone, min(EDGE_PX, a third)
  const css = (f: string) =>
    readFileSync(new URL(`../../src/ui/look/${f}`, import.meta.url), "utf8");
  it("is EDGE_PX wide, at most a third of a narrow clip, as the hit-test's", () => {
    expect(css("tokens.css")).toContain(`--k-tlclip-edge: ${EDGE_PX}px;`);
    const edges = css("kit.css").match(/\.k-tlclip-body::after \{[^}]*\}/)?.[0] ?? "";
    expect(edges).toContain("width: min(var(--k-tlclip-edge), calc(100% / 3));");
  });
});
