/**
 * The Timeline model's snapping and edit geometry (plan Task 27A): where a drag snaps, the
 * nearest legal spot it shows instead of an overlap (the operations' own rule, so a drag never
 * lets go into a refusal), the keyboard twins' maths, and what a click selects. Every edit comes
 * out as the operation call the store would apply; nothing here writes.
 */

import {
  applyBatch,
  applyOperation,
  createOperationContext,
  lockedTrackOfRefusal,
  type OperationCall,
  type ProjectDoc,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION, replaceSelection } from "../../src/shared/selection.js";
import { rulerMarks } from "../../src/ui/look/kit/scrubber-math.js";
import {
  moveDrag,
  moveToTrackCall,
  nudgeCall,
  splitCall,
  stepTrack,
  trimDrag,
  trimToCall,
  trimToCalls,
} from "../../src/ui/panels/timeline/model/edits.js";
import { frameAtX, frameUnderX } from "../../src/ui/panels/timeline/model/frames.js";
import { hitTest } from "../../src/ui/panels/timeline/model/hit-test.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import {
  buildTimeline,
  type TimelineModel,
  updateTimeline,
} from "../../src/ui/panels/timeline/model/model.js";
import { selectionAfterClick } from "../../src/ui/panels/timeline/model/select.js";
import {
  rulerGrid,
  type SnapContext,
  snapFrame,
  snapSpan,
} from "../../src/ui/panels/timeline/model/snap.js";
import { deepFreeze } from "./helpers/deep-freeze.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

const m = buildTimeline(timelineDoc());
/** 4 px a frame, 8 px threshold: 2 frames. */
const on: SnapContext = { magnet: true, thresholdPx: 8, scale: 4 };
const off: SnapContext = { ...on, magnet: false };
const dims = { laneHeight: 40, rowHeight: 20 };
const ctx = () => createOperationContext(null);

/** The track whose lock refuses `calls` on the test document (the operations' one lock rule). */
function lockRefuses(calls: readonly (OperationCall | null)[]): string | undefined {
  const real = calls.filter((c): c is OperationCall => c !== null);
  if (real.length === 0) throw new Error("no call");
  const r = applyBatch(timelineDoc(), real, ctx());
  return "refusal" in r ? lockedTrackOfRefusal(r.refusal) : undefined;
}

function applied(doc: ProjectDoc, call: OperationCall | null): ProjectDoc {
  if (!call) throw new Error("no call");
  const r = applyOperation(doc, call, ctx());
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
}

function refusalOf(call: OperationCall): unknown {
  const r = applyOperation(timelineDoc(), call, ctx());
  if (!("refusal" in r)) throw new Error("not refused");
  return r.refusal.accepted;
}

const clipIn = (doc: ProjectDoc, id: string) =>
  (doc.tracks as { clips: Record<string, unknown>[] }[])
    .flatMap((t) => t.clips)
    .find((c) => c.id === id);

describe("snapping", () => {
  it("snaps to a clip edge on any track", () => {
    expect(snapFrame(m, 29.2, on)).toEqual({
      frame: 30,
      to: { kind: "edge", frame: 30, clip: "a" },
    });
    expect(snapFrame(m, 41.5, on).to).toMatchObject({ kind: "edge", frame: 40 });
  });
  it("snaps to a key a clip draws", () => {
    expect(snapFrame(m, 74, on)).toEqual({
      frame: 75,
      to: { kind: "keyframe", frame: 75, clip: "b", key: "k2" },
    });
    // k3 is past its clip's end: not drawn, not a target
    expect(snapFrame(m, 121, on)).toEqual({ frame: 121, to: null });
  });
  it("snaps to the playhead, the in point and the out point", () => {
    const c = { ...on, playhead: 150, inPoint: 160, outPoint: 170 };
    expect(snapFrame(m, 151.5, c).to).toEqual({ kind: "playhead", frame: 150 });
    expect(snapFrame(m, 161, c).to).toEqual({ kind: "in", frame: 160 });
    expect(snapFrame(m, 169, c).to).toEqual({ kind: "out", frame: 170 });
  });
  it("snaps to the frame grid when nothing else is near", () => {
    expect(snapFrame(m, 179, { ...on, grid: 30 })).toEqual({
      frame: 180,
      to: { kind: "grid", frame: 180 },
    });
    expect(snapFrame(m, 29.2, { ...on, grid: 30 }).to?.kind).toBe("edge");
  });
  it("snaps to the whole frame of a playhead, in or out point given between frames", () => {
    const c = { ...on, playhead: 150.4, inPoint: 160.6 };
    expect(snapFrame(m, 151, c)).toEqual({ frame: 150, to: { kind: "playhead", frame: 150 } });
    expect(snapFrame(m, 161.5, c)).toEqual({ frame: 161, to: { kind: "in", frame: 161 } });
    // a span snapped by its end to a playhead between frames starts on a whole frame
    expect(snapSpan(m, 140, 10, { ...on, playhead: 150.5 }, new Set(["c"])).frame).toBe(141);
  });
  it("takes its grid from the ruler's minor ticks at the zoom", () => {
    // 30 fps: at 4 px a frame ticks every 2 frames, at 0.1 px every 2 seconds
    expect(rulerGrid(4, 30, 300)).toBe(2);
    expect(rulerGrid(0.1, 30, 3000)).toBe(60);
    // the very step the ruler draws its minor ticks by
    for (const width of [120, 600, 1500, 9000]) {
      const marks = rulerMarks({ last: 300, fps: 30, width, labelPx: 40 });
      expect(rulerGrid(width / 300, 30, 300)).toBe((marks.minor[1] ?? 0) - (marks.minor[0] ?? 0));
    }
    expect(snapFrame(m, 176.6, { ...on, grid: rulerGrid(4, 30, 300) }).to).toEqual({
      kind: "grid",
      frame: 176,
    });
  });
  it("prefers the playhead at the same distance", () => {
    expect(snapFrame(m, 30.4, { ...on, playhead: 30 }).to?.kind).toBe("playhead");
  });
  it("only rounds to a whole frame beyond the threshold, with the magnet off, or past excluded clips", () => {
    expect(snapFrame(m, 45, on)).toEqual({ frame: 45, to: null });
    expect(snapFrame(m, 29.2, off)).toEqual({ frame: 29, to: null });
    expect(snapFrame(m, 29.2, on, new Set(["a"]))).toEqual({ frame: 29, to: null });
    expect(snapFrame(m, -3, on)).toEqual({ frame: 0, to: null });
  });
  it("snaps a span by whichever edge is nearer a target", () => {
    expect(snapSpan(m, 88.7, 10, on, new Set(["c"]))).toMatchObject({ frame: 90, edge: "start" });
    expect(snapSpan(m, 71, 30, on, new Set(["a"]))).toMatchObject({
      frame: 70,
      edge: "end",
      to: { kind: "edge", frame: 100, clip: "c" },
    });
  });
});

describe("move", () => {
  it("shows the nearest legal spot instead of an overlap: the refusal's own", () => {
    const d = moveDrag(m, { clip: "c", from: 55, lane: 0 }, off);
    expect(d).toMatchObject({ track: "main", wanted: 55, from: 50 });
    expect(d?.from).toBe(refusalOf({ type: "moveClip", payload: { clip: "c", from: 55 } }));
    expect(d?.call).toEqual({ type: "moveClip", payload: { clip: "c", from: 50 } });
  });
  it("moves across tracks of the same kind, with the same rule", () => {
    const d = moveDrag(m, { clip: "d", from: 25, lane: 0 }, off);
    expect(d).toMatchObject({ track: "main", wanted: 25, from: 30 });
    expect(d?.from).toBe(
      refusalOf({ type: "moveClip", payload: { clip: "d", from: 25, track: "main" } }),
    );
    const after = applied(timelineDoc(), d?.call ?? null);
    expect(clipIn(after, "d")?.from).toBe(30);
  });
  it("stays on its own track over a track of another kind or a locked one", () => {
    expect(moveDrag(m, { clip: "d", from: 60, lane: 2 }, off)).toMatchObject({ track: "over" });
    expect(moveDrag(m, { clip: "d", from: 60, lane: 3 }, off)?.call).toEqual({
      type: "moveClip",
      payload: { clip: "d", from: 60 },
    });
  });
  it("snaps, then finds the legal spot", () => {
    expect(moveDrag(m, { clip: "c", from: 88.7, lane: 0 }, on)).toMatchObject({
      from: 90,
      to: { kind: "edge", frame: 90 },
    });
  });
  it("names no snap target when the snapped spot was taken and the clip landed elsewhere", () => {
    // the playhead at 20 pulls b's start there, but a holds 0–30: b lands at 30, not on it
    const d = moveDrag(m, { clip: "b", from: 21, lane: 0 }, { ...on, playhead: 20 });
    expect(d).toMatchObject({ wanted: 20, from: 30, to: null });
  });
  it("lets a key before the clip's start go before frame 0, as the operations do", () => {
    // d (40–50) with a key at 35, left there by a trim: d still goes to frame 0 (the key to -5)
    const doc = timelineDoc();
    const over = (doc.tracks as { clips: Record<string, unknown>[] }[])[1];
    const d0 = over?.clips[0] as Record<string, unknown>;
    d0.transform = { x: { keyframes: [{ id: "kd", frame: 35, value: 0 }] } };
    const mm = buildTimeline(doc);
    const d = moveDrag(mm, { clip: "d", from: 0, lane: 1 }, off);
    expect(d?.from).toBe(0);
    expect(nudgeCall(mm, "d", -45)?.payload).toMatchObject({ from: 0 });
    expect(applied(doc, d?.call ?? null)).toBeTruthy();
  });
  it("keeps clear of the frames an unreadable clip takes up, as the refusal does", () => {
    const doc = timelineDoc();
    const over = (doc.tracks as { clips: Record<string, unknown>[] }[])[1];
    over?.clips.push({ id: "half", component: "Rect", from: 60.5, duration: 10, props: {} });
    const d = moveDrag(buildTimeline(doc), { clip: "d", from: 62, lane: 1 }, off);
    // half takes 60.5–70.5, so whole frames 60–71: d (10 frames) fits at 50 or at 71, the nearer
    expect(d?.from).toBe(71);
  });
  it("gives no call when nothing changes, and nothing for an unknown one", () => {
    expect(moveDrag(m, { clip: "a", from: 0.3, lane: 0 }, off)?.call).toBeNull();
    expect(moveDrag(m, { clip: "zz", from: 1, lane: 0 }, off)).toBeNull();
  });
  it("gives a locked clip its call: the operations' lock rule refuses it, naming the track (#55)", () => {
    const d = moveDrag(m, { clip: "e", from: 150, lane: 3 }, off);
    expect(d).toMatchObject({ refused: null, call: { type: "moveClip", payload: { clip: "e" } } });
    expect(lockRefuses([d?.call ?? null])).toBe("held");
  });
});

describe("moving a selection", () => {
  it("moves the selected clips as one: a fellow is no obstacle", () => {
    // b alone, to 75, would run into c (100): it stops at 70; with c it moves the whole 15
    expect(moveDrag(m, { clip: "b", from: 75, lane: 0 }, off)?.from).toBe(70);
    const d = moveDrag(m, { clip: "b", from: 75, lane: 0, with: ["c", "b"] }, off);
    expect(d).toMatchObject({ from: 75, by: 15, tracks: 0, refused: null });
    expect(d?.call).toEqual({ type: "moveClips", payload: { clips: ["b", "c"], by: 15 } });
    const after = applied(timelineDoc(), d?.call ?? null);
    expect([clipIn(after, "b")?.from, clipIn(after, "c")?.from]).toEqual([75, 115]);
  });
  it("shows the nearest move that fits them all: the refusal's own", () => {
    // a and b by 25 would put b over c (100–110): by 10 fits, or by 50
    const d = moveDrag(m, { clip: "b", from: 85, lane: 0, with: ["a"] }, off);
    expect(d).toMatchObject({ wanted: 85, from: 70, by: 10 });
    expect(d?.by).toBe(refusalOf({ type: "moveClips", payload: { clips: ["b", "a"], by: 25 } }));
  });
  it("moves them across tracks together", () => {
    const d = moveDrag(m, { clip: "b", from: 60, lane: 1, with: ["a"] }, off);
    expect(d).toMatchObject({ track: "over", by: 0, tracks: 1, refused: null });
    const after = applied(timelineDoc(), d?.call ?? null);
    const over = (after.tracks as { id: string; clips: { id: string }[] }[])[1];
    expect(over?.clips.map((c) => c.id)).toEqual(["a", "d", "b"]);
  });
  it("gives no call when no clip moves, and nothing for an unknown clip", () => {
    expect(moveDrag(m, { clip: "b", from: 60.2, lane: 0, with: ["a"] }, off)?.call).toBeNull();
    expect(moveDrag(m, { clip: "b", from: 70, lane: 0, with: ["zz"] }, off)).toBeNull();
  });
  it("gives a selection with a locked clip its call, which the lock refuses (#55)", () => {
    const d = moveDrag(m, { clip: "b", from: 70, lane: 0, with: ["e"] }, off);
    expect(d?.call).toMatchObject({ type: "moveClips", payload: { clips: ["b", "e"] } });
    expect(lockRefuses([d?.call ?? null])).toBe("held");
  });
});

describe("a lane that refuses the clips", () => {
  it("says why, and the clips stay on their own tracks", () => {
    expect(moveDrag(m, { clip: "d", from: 60, lane: 2 }, off)).toMatchObject({
      track: "over",
      tracks: 0,
      refused: { track: "sound", why: "kind" },
    });
    expect(moveDrag(m, { clip: "d", from: 60, lane: 3 }, off)?.refused).toEqual({
      track: "held",
      why: "locked",
    });
    expect(moveDrag(m, { clip: "d", from: 60, lane: 1 }, off)?.refused).toBeNull();
  });
  it("names the lane under the pointer when a fellow's track would refuse", () => {
    // b to over (allowed), so d (on over) would go to sound: another kind
    expect(moveDrag(m, { clip: "b", from: 60, lane: 1, with: ["d"] }, off)).toMatchObject({
      track: "main",
      refused: { track: "over", why: "kind" },
    });
    // d up to main is fine, but b, already on main, would go above the first track
    expect(moveDrag(m, { clip: "d", from: 40, lane: 0, with: ["b"] }, off)?.refused).toEqual({
      track: "main",
      why: "none",
    });
  });
});

describe("trim", () => {
  it("stops an edge at the neighbour, as the refusal says", () => {
    const end = trimDrag(m, { clip: "b", edge: "end", frame: 105 }, off);
    expect(end).toMatchObject({ wanted: 105, frame: 100 });
    expect(end?.frame).toBe(
      refusalOf({ type: "trimClip", payload: { clip: "b", edge: "end", frame: 105 } }),
    );
    const start = trimDrag(m, { clip: "b", edge: "start", frame: 20 }, off);
    expect(start).toMatchObject({ wanted: 20, frame: 30 });
    expect(start?.frame).toBe(
      refusalOf({ type: "trimClip", payload: { clip: "b", edge: "start", frame: 20 } }),
    );
  });
  it("keeps a clip at least 1 frame long", () => {
    expect(trimDrag(m, { clip: "b", edge: "end", frame: 40 }, off)?.frame).toBe(61);
    expect(trimDrag(m, { clip: "b", edge: "start", frame: 95 }, off)?.frame).toBe(89);
  });
  it("snaps an edge to a target", () => {
    expect(trimDrag(m, { clip: "b", edge: "end", frame: 99 }, on)).toMatchObject({
      frame: 100,
      to: { kind: "edge", clip: "c" },
    });
  });
  it("names no snap target when the edge couldn't reach it", () => {
    // the playhead at 102 wins the tie with c's start (100), but c stops b's end at 100
    const d = trimDrag(m, { clip: "b", edge: "end", frame: 101 }, { ...on, playhead: 102 });
    expect(d).toMatchObject({ wanted: 102, frame: 100, to: null });
  });
  it("lengthening at the start makes the animation start earlier (ADR 0014)", () => {
    const doc = timelineDoc();
    const b = clipIn(doc, "b") as Record<string, unknown>;
    b.offset = 10;
    const mm = buildTimeline(doc);
    const contentStart = (d: ProjectDoc) => {
      const c = clipIn(d, "b") as { from: number; offset?: number };
      return c.from - (c.offset ?? 0);
    };
    expect(contentStart(doc)).toBe(50);
    // into the hidden content first: the content stays where it is
    const shown = applied(
      doc,
      trimDrag(mm, { clip: "b", edge: "start", frame: 52 }, off)?.call ?? null,
    );
    expect(clipIn(shown, "b")).toMatchObject({ from: 52, offset: 2 });
    expect(contentStart(shown)).toBe(50);
    // past the content's first frame: the animation moves with the edge
    const grown = applied(
      doc,
      trimDrag(mm, { clip: "b", edge: "start", frame: 40 }, off)?.call ?? null,
    );
    expect(clipIn(grown, "b")).toMatchObject({ from: 40 });
    expect(clipIn(grown, "b")).not.toHaveProperty("offset");
    expect(contentStart(grown)).toBe(40);
  });
  it("gives nothing when another clip already lies over it (a broken file)", () => {
    const broken = buildTimeline({
      tracks: [
        {
          id: "t",
          kind: "visual",
          clips: [
            { id: "x", from: 0, duration: 1000 },
            { id: "y", from: 100, duration: 10 },
          ],
        },
      ],
    });
    expect(trimDrag(broken, { clip: "y", edge: "end", frame: 120 }, off)).toBeNull();
    expect(trimToCall(broken, "y", "start", 90)).toBeNull();
  });
  it("gives a locked track's clip its trim, which the lock refuses (#55)", () => {
    const t = trimDrag(m, { clip: "e", edge: "end", frame: 220 }, off);
    expect(lockRefuses([t?.call ?? null])).toBe("held");
  });
});

describe("split", () => {
  it("splits inside the clip, never at its first frame or past its last", () => {
    expect(splitCall(m, "b", 75)).toEqual({ type: "splitClip", payload: { clip: "b", at: 75 } });
    expect(splitCall(m, "b", 60)).toBeNull();
    expect(splitCall(m, "b", 90)).toBeNull();
    // a frame between frames splits at the nearest whole one
    expect(splitCall(m, "b", 75.5)).toEqual({ type: "splitClip", payload: { clip: "b", at: 76 } });
    expect(splitCall(m, "b", 60.4)).toBeNull();
    const after = applied(timelineDoc(), splitCall(m, "b", 89));
    expect(clipIn(after, "b")).toMatchObject({ from: 60, duration: 29 });
  });
});

describe("keyboard twins", () => {
  it("nudges by a number of frames to the nearest legal spot", () => {
    expect(nudgeCall(m, "c", 1)).toEqual({ type: "moveClip", payload: { clip: "c", from: 101 } });
    expect(nudgeCall(m, "b", 10)).toEqual({ type: "moveClip", payload: { clip: "b", from: 70 } });
    expect(nudgeCall(m, "b", 15)).toEqual({ type: "moveClip", payload: { clip: "b", from: 70 } });
    expect(nudgeCall(m, "a", -1)).toBeNull();
  });
  it("trims an edge to a frame (the playhead), as far as it fits", () => {
    const t = (edge: "start" | "end", frame: number) => trimToCall(m, "b", edge, frame);
    expect(t("end", 80)).toEqual({
      type: "trimClip",
      payload: { clip: "b", edge: "end", frame: 80 },
    });
    expect(t("end", 120)?.payload).toMatchObject({ frame: 100 });
    expect(t("start", 70)?.payload).toMatchObject({ frame: 70 });
    expect(t("start", 60)).toBeNull();
  });
  it("does nothing when the frame is past the clip's other edge, never squashing it to 1 frame", () => {
    const t = (edge: "start" | "end", frame: number) => trimToCall(m, "b", edge, frame);
    // b is 60–90: a start at or after its end, an end at or before its start
    expect(t("start", 95)).toBeNull();
    expect(t("start", 90)).toBeNull();
    expect(t("start", 89)?.payload).toMatchObject({ frame: 89 });
    expect(t("end", 40)).toBeNull();
    expect(t("end", 60)).toBeNull();
    expect(t("end", 61)?.payload).toMatchObject({ frame: 61 });
  });
  it("steps to the next or previous track, of a kind when given", () => {
    expect(stepTrack(m, 0, 1)).toBe(1);
    expect(stepTrack(m, 1, 1, "visual")).toBe(3);
    expect(stepTrack(m, 3, 1)).toBeUndefined();
    expect(stepTrack(m, 0, -1)).toBeUndefined();
  });
  it("moves a clip to the next track of its kind it may go on, at the nearest legal spot", () => {
    expect(moveToTrackCall(m, "d", -1)).toEqual({
      type: "moveClip",
      payload: { clip: "d", from: 40, track: "main" },
    });
    // below: the audio track is another kind and the last one is locked
    expect(moveToTrackCall(m, "d", 1)).toBeNull();
    expect(moveToTrackCall(m, "b", 1)).toEqual({
      type: "moveClip",
      payload: { clip: "b", from: 60, track: "over" },
    });
  });
});

describe("keyboard twins for a selection", () => {
  it("nudges the selection as one, by the move that fits them all: moveClips's own", () => {
    // b alone can't go 15 later (c at 100); b with c can
    expect(nudgeCall(m, "b", 15)?.payload).toMatchObject({ from: 70 });
    expect(nudgeCall(m, "b", 15, ["c"])).toEqual({
      type: "moveClips",
      payload: { clips: ["b", "c"], by: 15 },
    });
    // a and b 25 later would put b over c: 10 fits, the refusal names the same
    const call = nudgeCall(m, "b", 25, ["a"]);
    expect(call?.payload).toMatchObject({ clips: ["b", "a"], by: 10 });
    expect(refusalOf({ type: "moveClips", payload: { clips: ["b", "a"], by: 25 } })).toBe(10);
    expect(applied(timelineDoc(), call ?? null)).toBeTruthy();
  });
  it("nudges nothing when the move that fits is none; a locked clip's nudge the lock refuses", () => {
    // a is at 0 and touches nothing earlier: no move fits
    expect(nudgeCall(m, "a", -1, ["b"])).toBeNull();
    expect(lockRefuses([nudgeCall(m, "b", 5, ["e"])])).toBe("held");
    expect(lockRefuses([nudgeCall(m, "e", 5)])).toBe("held");
    expect(lockRefuses([splitCall(m, "e", 205)])).toBe("held");
  });
  it("trims the selection's edges to a frame, one trimClip each in one batch", () => {
    // ends to 70: a (0–30) grows until b (60), b (60–90) shrinks to 70, c (100–110) can't: 70 is before it
    const calls = trimToCalls(m, ["a", "b", "c"], "end", 70);
    expect(calls).toEqual([
      { type: "trimClip", payload: { clip: "a", edge: "end", frame: 60 } },
      { type: "trimClip", payload: { clip: "b", edge: "end", frame: 70 } },
    ]);
    const r = applyBatch(timelineDoc(), calls, ctx());
    expect("problem" in r).toBe(false);
  });
  it("moves the selection to the nearest tracks they may all go on, as one clip skips", () => {
    // top, mid (visual), sound (audio), p's, q's (visual): one up, p would land on sound; two up,
    // q would; three up, both fit (top and mid)
    const v = (id: string, clips: unknown[] = []) => ({ id, name: id, kind: "visual", clips });
    const r = (id: string, from: number) => ({
      id,
      component: "Rect",
      from,
      duration: 10,
      props: {},
    });
    const doc = {
      ...timelineDoc(),
      tracks: [
        v("top"),
        v("mid", [r("x", 5)]),
        { id: "sound", name: "sound", kind: "audio", clips: [] },
        v("pt", [r("p", 0)]),
        v("qt", [r("q", 20)]),
      ],
    } as unknown as ProjectDoc;
    const mm = buildTimeline(doc);
    // q lands on mid where x (5–15) sits beside it, not over it: no move in time is needed
    const call = moveToTrackCall(mm, "p", -1, ["q"]);
    expect(call).toEqual({ type: "moveClips", payload: { clips: ["p", "q"], tracks: -3 } });
    expect(applied(doc, call)).toBeTruthy();
    // down: q has no track below, so nothing
    expect(moveToTrackCall(mm, "p", 1, ["q"])).toBeNull();
    // a locked clip moved off its track: the call is made, and the lock refuses it
    expect(lockRefuses([moveToTrackCall(m, "e", -1)])).toBe("held");
  });
  it("trims a selection with a locked clip in one batch, which the lock refuses (#55)", () => {
    const calls = trimToCalls(m, ["b", "e"], "end", 205);
    expect(calls.map((c) => (c.payload as { clip: string }).clip)).toEqual(["b", "e"]);
    expect(lockRefuses(calls)).toBe("held");
  });
});

describe("a click's selection (Task 24's helpers)", () => {
  const s = replaceSelection({ clips: ["a"] });
  const plain = { shift: false, ctrl: false };
  it("selects only the clip clicked, Shift adds it, Ctrl toggles it", () => {
    const hit = { kind: "clip", clip: "b", track: "main", frame: 70 } as const;
    expect(selectionAfterClick(s, hit, plain).clips).toEqual(["b"]);
    expect(selectionAfterClick(s, hit, { ...plain, shift: true }).clips).toEqual(["a", "b"]);
    const edge = { kind: "edge", clip: "a", edge: "end", track: "main" } as const;
    expect(selectionAfterClick(s, edge, { ...plain, ctrl: true }).clips).toEqual([]);
  });
  it("selects a key with its clip", () => {
    const hit = {
      kind: "keyframe",
      clip: "b",
      key: "k2",
      track: "main",
      path: ["transform", "x"],
    } as const;
    expect(selectionAfterClick(s, hit, plain)).toMatchObject({ clips: ["b"], keyframes: ["k2"] });
    expect(selectionAfterClick(s, hit, { ...plain, shift: true })).toMatchObject({
      clips: ["a", "b"],
      keyframes: ["k2"],
    });
  });
  it("an empty lane focuses its track; nothing clears; a modifier keeps the selection", () => {
    const lane = { kind: "lane", track: "over", frame: 3 } as const;
    expect(selectionAfterClick(s, lane, plain)).toEqual({
      clips: [],
      keyframes: [],
      track: "over",
    });
    expect(selectionAfterClick(s, { kind: "none" }, plain)).toBe(EMPTY_SELECTION);
    expect(selectionAfterClick(s, lane, { ...plain, shift: true })).toBe(s);
  });
});

/** A seeded generator, so a failure repeats. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A random valid document: a few tracks (some locked, one maybe audio) of clips with keys, some
 * outside their clip (a trim leaves those), so every call the model gives can be applied to it.
 */
function randomDoc(r: () => number): ProjectDoc {
  let n = 0;
  const tracks = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, t) => {
    const audio = t > 0 && r() < 0.2;
    let at = Math.floor(r() * 20);
    const clips = Array.from({ length: Math.floor(r() * 12) }, () => {
      const from = at;
      const duration = 1 + Math.floor(r() * 40);
      at = from + duration + Math.floor(r() * 3) * Math.floor(r() * 20);
      const id = `r${n++}`;
      if (audio) return { id, asset: "snd", from, duration };
      const frames = new Set(
        Array.from({ length: Math.floor(r() * 4) }, () =>
          Math.max(0, from - 5 + Math.floor(r() * (duration + 10))),
        ),
      );
      const keys = [...frames]
        .sort((a, b) => a - b)
        .map((frame, i) => ({ id: `${id}k${i}`, frame, value: i }));
      return {
        id,
        component: "Rect",
        from,
        duration,
        props: {},
        transform: { x: { keyframes: keys } },
      };
    });
    return { id: `t${t}`, kind: audio ? "audio" : "visual", locked: r() < 0.2, clips };
  });
  return {
    schemaVersion: 3,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 300, background: "#000000" },
    assets: [{ id: "snd", type: "audio", path: "a.wav" }],
    tracks,
  } as ProjectDoc;
}

describe("whole frames everywhere, and never a refusal (property)", () => {
  it("no fractional or negative frame comes out, whatever goes in, and every call applies", () => {
    const r = rng(27);
    const whole = (n: number | undefined) => n === undefined || (Number.isInteger(n) && n >= 0);
    const frameOf = (c: OperationCall | null | undefined) => {
      const p = c?.payload as Record<string, number | undefined> | undefined;
      // moveClips's by and tracks may be negative, but whole
      for (const n of [p?.by, p?.tracks])
        if (n !== undefined && !Number.isInteger(n)) throw new Error(`a fractional move: ${n}`);
      return [p?.from, p?.frame, p?.at];
    };
    // "a drag never lets go into a refusal": every call the model gives applies, except one a
    // lock refuses (the operations' one lock rule names it, #55)
    const applies = (doc: ProjectDoc, call: OperationCall | null | undefined, at: string) => {
      if (!call) return;
      const got = applyOperation(doc, call, ctx());
      if ("problem" in got && got.refusal.code !== "track.locked")
        throw new Error(`${at}: ${JSON.stringify(call)} refused: ${got.problem}`);
    };
    const frac = (max: number) => (r() - 0.1) * max;
    for (let d = 0; d < 20; d++) {
      const doc = d === 0 ? timelineDoc() : randomDoc(r);
      const mm: TimelineModel = d === 0 ? m : buildTimeline(doc);
      const ids = [...mm.clips.keys()];
      if (ids.length === 0) continue;
      const expanded = new Set(ids.filter(() => r() < 0.3));
      const lanes = layoutLanes(mm, dims, expanded);
      for (let i = 0; i < 200; i++) {
        const scale = 0.05 + r() * 80;
        const v = { scale, offset: { x: (r() - 0.5) * 4000, y: 0 } };
        const x = (r() - 0.3) * 3000;
        const raw = (x - v.offset.x) / scale;
        const c: SnapContext = {
          magnet: r() < 0.7,
          thresholdPx: r() * 20,
          scale,
          playhead: frac(300),
          ...(r() < 0.5 ? { inPoint: frac(300), outPoint: frac(300) } : {}),
          ...(r() < 0.5 ? { grid: 1 + Math.floor(r() * 30) } : {}),
        };
        const id = ids[Math.floor(r() * ids.length)] as string;
        const lane = Math.floor(r() * mm.tracks.length);
        const edge = r() < 0.5 ? "start" : "end";
        const span = snapSpan(mm, raw, 1 + Math.floor(r() * 40), c, new Set([id]));
        const hit = hitTest(
          mm,
          lanes,
          dims,
          v,
          { x, y: r() * lanes.height },
          { edgePx: 8, keyPx: 6 },
        );
        const out: (number | undefined)[] = [
          frameAtX(v, x),
          frameUnderX(v, x),
          snapFrame(mm, raw, c).frame,
          snapFrame(mm, raw, c).to?.frame,
          span.frame,
          span.to?.frame,
          "frame" in hit ? hit.frame : undefined,
        ];
        const fellows = r() < 0.3 ? ids.filter(() => r() < 0.3) : [];
        const move = moveDrag(mm, { clip: id, from: raw, lane, with: fellows }, c);
        out.push(move?.from, move?.wanted, move?.to?.frame, ...frameOf(move?.call));
        const trim = trimDrag(mm, { clip: id, edge, frame: raw }, c);
        out.push(trim?.frame, trim?.wanted, trim?.to?.frame, ...frameOf(trim?.call));
        const split = splitCall(mm, id, raw);
        const nudge = nudgeCall(mm, id, (r() - 0.5) * 40);
        const trimTo = trimToCall(mm, id, edge, raw);
        out.push(...frameOf(split), ...frameOf(nudge), ...frameOf(trimTo));
        // applying costs more than the maths: every fourth step
        if (i % 4 === 0) {
          const at = `document ${d}, step ${i}`;
          for (const call of [move?.call, trim?.call, split, nudge, trimTo]) applies(doc, call, at);
        }
        for (const n of out)
          if (!whole(n)) throw new Error(`frame ${n} at document ${d}, step ${i}`);
      }
    }
  });
});

describe("incremental rebuild", () => {
  it("keeps the boxes of tracks an edit didn't touch, and rebuilds the one it did", () => {
    const before = deepFreeze(timelineDoc());
    const prev = buildTimeline(before);
    const after = deepFreeze(applied(before, nudgeCall(prev, "d", 5)));
    const next = updateTimeline(prev, before, after);
    expect(next).toEqual(buildTimeline(after));
    expect(next.tracks[0]).toBe(prev.tracks[0]);
    expect(next.tracks[1]).not.toBe(prev.tracks[1]);
    expect(next.clips.get("a")).toBe(prev.clips.get("a"));
  });

  it("names a sound's clip anew when only its asset's file changed", () => {
    const at = (path: string) => ({
      ...timelineDoc(),
      assets: [{ id: "snd", type: "audio", path }],
    });
    const before = at("assets/audio/old.wav");
    const after = { ...before, assets: at("assets/audio/new.wav").assets };
    const prev = buildTimeline(before);
    const next = updateTimeline(prev, before, after);
    expect([prev, next].map((m) => m.clips.get("s")?.name)).toEqual(["old.wav", "new.wav"]);
    expect(next).toEqual(buildTimeline(after));
  });

  it("gives what a full build gives, after any sequence of edits (property)", () => {
    const r = rng(1403);
    type Tracks = Record<string, unknown>[];
    // raw changes the operations never make, but a file or another tool can
    const rawEdits: ((doc: ProjectDoc) => ProjectDoc)[] = [
      // a clip that reuses an earlier track's clip id, on a later track
      (doc) => {
        const ts = [...(doc.tracks as Tracks)];
        const ids = ts.flatMap((t) => (t.clips as { id: string }[]).map((c) => c.id));
        const at = Math.floor(r() * ts.length);
        const t = ts[at];
        if (!t) return doc;
        const id = ids[Math.floor(r() * ids.length)] ?? "x";
        ts[at] = {
          ...t,
          clips: [
            ...(t.clips as unknown[]),
            { id, component: "Rect", from: 900, duration: 5, props: {} },
          ],
        };
        return { ...doc, tracks: ts };
      },
      // a track of a kind the Timeline can't read, put in anywhere
      (doc) => {
        const ts = [...(doc.tracks as Tracks)];
        ts.splice(Math.floor(r() * (ts.length + 1)), 0, {
          id: `odd${r()}`,
          kind: "video",
          clips: [],
        });
        return { ...doc, tracks: ts };
      },
      // a track taken out
      (doc) => ({ ...doc, tracks: (doc.tracks as Tracks).filter(() => r() < 0.8) }),
      // the same track objects in another order (a reorder copies no track)
      (doc) => ({ ...doc, tracks: [...(doc.tracks as Tracks)].sort(() => r() - 0.5) }),
      // an unreadable clip added
      (doc) => {
        const ts = [...(doc.tracks as Tracks)];
        const at = Math.floor(r() * ts.length);
        const t = ts[at];
        if (t)
          ts[at] = {
            ...t,
            clips: [...(t.clips as unknown[]), { id: "bad", from: 1.5, duration: 3 }],
          };
        return { ...doc, tracks: ts };
      },
    ];
    let steps = 0;
    for (let d = 0; d < 30; d++) {
      // frozen: the model reuses boxes by object identity, so a change in place must throw (C3)
      let doc = deepFreeze(randomDoc(r));
      let model = buildTimeline(doc);
      for (let i = 0; i < 30; i++) {
        const ids = [...model.clips.keys()];
        const id = ids[Math.floor(r() * ids.length)];
        let next = doc;
        if (r() < 0.25 || !id)
          next = (rawEdits[Math.floor(r() * rawEdits.length)] as (d: ProjectDoc) => ProjectDoc)(
            doc,
          );
        else {
          const f = Math.floor(r() * 300);
          const pick = Math.floor(r() * 5);
          const fellows = ids.filter(() => r() < 0.2);
          const calls =
            pick === 0
              ? [nudgeCall(model, id, Math.floor((r() - 0.5) * 60), fellows)]
              : pick === 1
                ? [
                    moveDrag(
                      model,
                      {
                        clip: id,
                        from: f,
                        lane: Math.floor(r() * model.tracks.length),
                        with: fellows,
                      },
                      off,
                    )?.call,
                  ]
                : pick === 2
                  ? [splitCall(model, id, f)]
                  : pick === 3
                    ? trimToCalls(model, [id, ...fellows], r() < 0.5 ? "start" : "end", f)
                    : [trimDrag(model, { clip: id, edge: "end", frame: f }, off)?.call];
          const real = calls.filter((c): c is OperationCall => !!c);
          if (real.length === 0) continue;
          const got = applyBatch(doc, real, ctx());
          if (!("doc" in got)) continue;
          next = got.doc;
        }
        deepFreeze(next);
        const updated = updateTimeline(model, doc, next);
        // a cold build: a copy shares no clip object with what the model has seen
        const full = buildTimeline(structuredClone(next));
        if (JSON.stringify(summary(updated)) !== JSON.stringify(summary(full)))
          expect(summary(updated), `document ${d}, step ${i}`).toEqual(summary(full));
        doc = next;
        model = updated;
        steps++;
      }
    }
    expect(steps).toBeGreaterThan(300);
  });
});

/** A model as plain data, Maps in order, for comparing two of them. */
function summary(mm: TimelineModel) {
  return { ...mm, clips: [...mm.clips.entries()] };
}
