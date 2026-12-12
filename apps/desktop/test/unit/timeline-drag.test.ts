/**
 * A Timeline drag's step (panels/timeline/drag.ts, plan Task 28, look pick T3 A): from where the
 * pointer is, the one call the drag would write and what the panel shows: the clip jumps to the
 * nearest legal spot (the call), an outline stays where the pointer asked when that differs
 * (`ghost`), and a snap is an
 * accent line through the tracks (`snapX`); a lane that refuses the clips is marked (`refused`).
 */
import { describe, expect, it } from "vitest";
import { type Drag, dragStep, startDrag } from "../../src/ui/panels/timeline/drag.js";
import type { Hit } from "../../src/ui/panels/timeline/model/hit-test.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { TIMELINE_DIMS } from "../../src/ui/panels/timeline/scene.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

const m = buildTimeline(timelineDoc());
const layout = layoutLanes(m, TIMELINE_DIMS);
// 2 px a frame, frame 0 at x 0
const view = { scale: 2, offset: { x: 0, y: 0 } };
const H = TIMELINE_DIMS.laneHeight;
const snap = { magnet: false, thresholdPx: 8, scale: 2 };

/** A drag from `hit`, with the other selected clips `with_`, the pointer at frame `at`. */
function drag(hit: Hit, with_: string[] = [], at = "frame" in hit ? hit.frame : 0): Drag {
  const d = startDrag(m, layout, hit, with_, at);
  if (!d) throw new Error("no drag");
  return d;
}

describe("a Timeline drag", () => {
  it("moves a clip: the call, and no outline where it lands as asked", () => {
    // d (over, 40–50) grabbed at frame 45, dragged to frame 70 on the same lane
    const d = drag({ kind: "clip", clip: "d", track: "over", frame: 45 });
    const s = dragStep(d, { x: 140, y: H + 5 }, view, snap);
    expect(s.calls[0]).toEqual({ type: "moveClip", payload: { clip: "d", from: 65 } });
    expect(s.ghost).toBeNull();
    // between frames: the rounding is no reason for an outline either
    expect(dragStep(d, { x: 140.6, y: H + 5 }, view, snap).ghost).toBeNull();
    expect(s.snapX).toBeNull();
    expect(s.refused).toBeNull();
  });

  it("keeps where in the clip the pointer grabbed it, to the fraction of a frame", () => {
    // d (40–50) grabbed six tenths into frame 45: the pointer 10 frames on puts it at 50
    const d = drag({ kind: "clip", clip: "d", track: "over", frame: 45 }, [], 45.6);
    const s = dragStep(d, { x: 2 * 55.6, y: H + 5 }, view, snap);
    expect(s.calls[0]).toEqual({ type: "moveClip", payload: { clip: "d", from: 50 } });
    expect(dragStep(d, { x: 2 * 25.6, y: H + 5 }, view, snap).calls[0]).toEqual({
      type: "moveClip",
      payload: { clip: "d", from: 20 },
    });
  });

  it("jumps to the nearest legal spot while the outline stays where the pointer asks", () => {
    // d over to main at frame 15 (a holds 0–30): it lands at 30, the outline at 15
    const d = drag({ kind: "clip", clip: "d", track: "over", frame: 40 });
    const s = dragStep(d, { x: 30, y: 5 }, view, snap);
    expect(s.calls[0]).toEqual({
      type: "moveClip",
      payload: { clip: "d", from: 30, track: "main" },
    });
    expect(s.ghost).toEqual({ x: 30, w: 20, y: 0 });
  });

  it("shows a snap as a line at the frame it snapped to", () => {
    const d = drag({ kind: "clip", clip: "d", track: "over", frame: 40 });
    const s = dragStep(d, { x: 2 * 62, y: H + 5 }, view, { ...snap, magnet: true, playhead: 60 });
    expect(s.calls[0]).toMatchObject({ payload: { from: 60 } });
    expect(s.snapX).toBe(120);
    // it landed on what it snapped to: no outline beside it
    expect(s.ghost).toBeNull();
  });

  it("marks a lane that refuses the clip and keeps it on its own track", () => {
    // d onto the audio lane: refused (another kind)
    const d = drag({ kind: "clip", clip: "d", track: "over", frame: 40 });
    const s = dragStep(d, { x: 2 * 44, y: 2 * H + 5 }, view, snap);
    expect(s.refused).toEqual({ track: "sound", why: "kind" });
    expect(s.calls[0]).toEqual({ type: "moveClip", payload: { clip: "d", from: 44 } });
    // the outline on the lane the pointer asked for, where it asked
    expect(s.ghost).toEqual({ x: 88, w: 20, y: 2 * H });
  });

  it("moves the other selected clips along, as one moveClips", () => {
    const d = drag({ kind: "clip", clip: "a", track: "main", frame: 0 }, ["c"]);
    const s = dragStep(d, { x: 2 * 5, y: 5 }, view, snap);
    expect(s.calls[0]).toEqual({ type: "moveClips", payload: { clips: ["a", "c"], by: 5 } });
  });

  it("trims an edge, with no outline", () => {
    const d = drag({ kind: "edge", clip: "b", edge: "end", track: "main" });
    const s = dragStep(d, { x: 2 * 80, y: 5 }, view, snap);
    expect(s.calls[0]).toEqual({
      type: "trimClip",
      payload: { clip: "b", edge: "end", frame: 80 },
    });
    expect(s.ghost).toBeNull();
  });
});
