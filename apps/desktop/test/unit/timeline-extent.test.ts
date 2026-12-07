/**
 * The Timeline's extent (panels/timeline/extent.ts; release fix C1): how many frames the lanes
 * hold (the project's end plus empty room after it, so a clip can be dragged, dropped and panned
 * past the end), held still for the whole of a gesture, so a drag's preview that changes the
 * project's length (a length that fits the final clip, the default) never rescales the lanes under
 * the pointer.
 */
import { describe, expect, it } from "vitest";
import { fitView } from "../../src/ui/look/kit/viewport-math.js";
import { type Drag, dragStep, startDrag } from "../../src/ui/panels/timeline/drag.js";
import {
  extentOf,
  type HeldExtent,
  holdExtent,
  lastEndOf,
  tailFrames,
} from "../../src/ui/panels/timeline/extent.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { TIMELINE_DIMS } from "../../src/ui/panels/timeline/scene.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

describe("the Timeline's extent", () => {
  it("is the project's end plus a tail: a quarter of it, at least two seconds", () => {
    expect(tailFrames(400, 30)).toBe(100);
    expect(tailFrames(40, 30)).toBe(60);
    expect(extentOf({ length: 400, lastEnd: 400, fps: 30 })).toBe(500);
    // a set length shorter than the clips: the clips past it are reachable
    expect(extentOf({ length: 100, lastEnd: 400, fps: 30 })).toBe(500);
    // no clips, length 0: still room to drop into
    expect(extentOf({ length: 0, lastEnd: 0, fps: 30 })).toBe(61);
  });

  it("reads the last clip's end from the model", () => {
    expect(lastEndOf(buildTimeline(timelineDoc()))).toBe(210);
  });

  it("holds still while a gesture lasts, whatever the previewed length does", () => {
    let h: HeldExtent = holdExtent(null, 500, false);
    expect(h.extent).toBe(500);
    h = holdExtent(h, 500, true);
    for (const live of [520, 700, 900, 300, 125]) {
      h = holdExtent(h, live, true);
      expect(h.extent).toBe(500);
    }
    expect(h.grew).toBe(0);
  });

  it("grows once when a gesture that lengthened the project ends, and says so", () => {
    let h = holdExtent(holdExtent(null, 500, false), 500, true);
    h = holdExtent(h, 640, true);
    h = holdExtent(h, 640, false);
    expect(h.extent).toBe(640);
    expect(h.grew).toBe(1);
    expect(h.from).toBe(500);
    // the same inputs again (a second render) change nothing
    expect(holdExtent(h, 640, false)).toBe(h);
  });

  it("does not shrink when a gesture that shortened the project ends", () => {
    let h = holdExtent(holdExtent(null, 500, false), 500, true);
    h = holdExtent(h, 300, true);
    h = holdExtent(h, 300, false);
    expect(h.extent).toBe(500);
    expect(h.grew).toBe(0);
    // a later change from elsewhere (a key's edit, an undo) follows the project again
    h = holdExtent(h, 320, false);
    expect(h.extent).toBe(320);
  });

  it("follows the project outside gestures, both ways", () => {
    let h = holdExtent(null, 500, false);
    h = holdExtent(h, 700, false);
    expect(h.extent).toBe(700);
    h = holdExtent(h, 200, false);
    expect(h.extent).toBe(200);
    expect(h.grew).toBe(0);
  });

  it("a cancelled gesture leaves the extent as it was", () => {
    let h = holdExtent(holdExtent(null, 500, false), 500, true);
    h = holdExtent(h, 900, true);
    h = holdExtent(h, 500, false);
    expect(h.extent).toBe(500);
    expect(h.grew).toBe(0);
  });
});

describe("a drag of the last clip with the length fitting it", () => {
  // the project's length is its final clip's end ("fit"): held's e ends at 210
  const doc = timelineDoc();
  const m = buildTimeline(doc);
  const port = { w: 800, h: 100 };
  const H = TIMELINE_DIMS.laneHeight;
  const y = 3 * H + 5;
  const extent = extentOf({ length: 210, lastEnd: lastEndOf(m), fps: 30 });
  const view = fitView(port, { w: extent, h: 1 }, 0, "x");
  const snap = { magnet: false, thresholdPx: 8, scale: view.scale };

  /** The frame the drag asks for with the pointer `dx` pixels right of where e was grabbed. */
  function landed(d: Drag, x0: number, dx: number): number {
    const s = dragStep(d, { x: x0 + dx, y }, view, snap);
    return (s.call?.payload as { from: number } | undefined)?.from ?? Number.NaN;
  }

  it("follows the pointer frame for frame, right into the tail and back left", () => {
    // the held track is locked: unlock it for the drag
    const tracks = (doc.tracks as Record<string, unknown>[]).map((t) => ({ ...t, locked: false }));
    const free = buildTimeline({ ...doc, tracks });
    const d = startDrag(
      free,
      layoutLanes(free, TIMELINE_DIMS),
      {
        kind: "clip",
        clip: "e",
        track: "held",
        frame: 205,
      },
      [],
      205,
    );
    if (!d) throw new Error("no drag");
    const x0 = 205 * view.scale;
    // the extent is held while it lasts, so the view is too: every step maps by the same scale
    for (const frames of [10, 30, 60, -50, -150]) {
      expect(landed(d, x0, frames * view.scale)).toBe(200 + frames);
    }
    // the tail is on screen: the clip can be dropped past the old end without leaving the box
    expect((210 + 40) * view.scale).toBeLessThan(port.w);
  });
});
