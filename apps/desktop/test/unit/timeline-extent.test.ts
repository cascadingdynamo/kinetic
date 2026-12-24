/**
 * The Timeline's extent (panels/timeline/extent.ts; release fix C1): how many frames the lanes
 * hold (the project's end plus empty room after it, so a clip can be dragged, dropped and panned
 * past the end), held still for the whole of a gesture, so a drag's preview that changes the
 * project's length (a length that fits the final clip, the default) never rescales the lanes under
 * the pointer.
 */
import { rescaleFrame } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import {
  centerOf,
  fitView,
  type Point,
  type View,
  viewAt,
} from "../../src/ui/look/kit/viewport-math.js";
import { type Drag, dragStep, startDrag } from "../../src/ui/panels/timeline/drag.js";
import {
  extentAt,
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
    // a later change from elsewhere (a key's edit, an undo) doesn't take the room away either
    h = holdExtent(h, 320, false);
    expect(h.extent).toBe(500);
  });

  it("outside gestures it grows with the project (and says so) but never shrinks", () => {
    let h = holdExtent(null, 500, false);
    h = holdExtent(h, 700, false);
    expect(h).toMatchObject({ extent: 700, grew: 1, from: 500 });
    h = holdExtent(h, 200, false);
    expect(h).toMatchObject({ extent: 700, live: 200, grew: 1 });
    // growing again within the room it kept changes nothing
    h = holdExtent(h, 650, false);
    expect(h).toMatchObject({ extent: 700, grew: 1 });
    expect(holdExtent(h, 650, false)).toBe(h);
  });

  it("shrinks to the project only when Zoom to Fit asks (a new refit), and only once", () => {
    let h = holdExtent(holdExtent(null, 500, false), 900, false);
    h = holdExtent(h, 300, false);
    expect(h.extent).toBe(900);
    h = holdExtent(h, 300, false, 1);
    expect(h).toMatchObject({ extent: 300, live: 300, refit: 1 });
    // not a growth: the panel keeps Fit and fits the project again
    expect(h.grew).toBe(1);
    expect(holdExtent(h, 300, false, 1)).toBe(h);
  });

  describe("at a new frame rate", () => {
    const at30 = holdExtent(null, 500, false, 0, 30);

    it("holds the same time, which is no growth", () => {
      for (const [fps, live] of [
        [60, 1000],
        // the clips' ends are rounded, and so is the tail: up to a few frames are no growth either
        [24, 402],
        [15, 250],
      ] as const) {
        const h = holdExtent(at30, live, false, 0, fps);
        expect(h).toMatchObject({ extent: (500 * fps) / 30, live, grew: 0, fps });
        // a change that needs no more room is none either
        expect(holdExtent(h, live, false, 0, fps)).toBe(h);
        expect(holdExtent(h, live + 1, false, 0, fps)).toMatchObject({ extent: live + 1, grew: 1 });
      }
    });

    it("takes no way there and back for a growth, whatever each step rounds", () => {
      const rates = [120, 24, 60, 15, 30, 120, 1, 24, 120];
      for (let end = 900; end < 1100; end++) {
        let length = end;
        let h: HeldExtent | null = null;
        let was = 120;
        for (const fps of rates) {
          length = rescaleFrame(length, was, fps);
          was = fps;
          h = holdExtent(h, extentOf({ length, lastEnd: length, fps }), false, 0, fps);
          expect(h.grew, `${end} frames, at ${fps} fps`).toBe(0);
        }
      }
    });

    it("keeps the room a clip left behind", () => {
      const roomy = holdExtent(at30, 300, false, 0, 30);
      expect(holdExtent(roomy, 600, false, 0, 60)).toMatchObject({ extent: 1000, grew: 0 });
    });

    it("grows when the same save also needs more room", () => {
      const h = holdExtent(at30, 1500, false, 0, 60);
      expect(h).toMatchObject({ extent: 1500, from: 1000, grew: 1, fps: 60 });
    });

    it("follows a scrub of the rate only at its end, counted from the rate before it", () => {
      const held = holdExtent(at30, 17, true, 0, 1);
      expect(extentAt(held, 1)).toBeCloseTo(500 / 30, 9);
      expect(extentAt(holdExtent(held, 1000, true, 0, 60), 60)).toBe(1000);
      expect(holdExtent(held, 1000, false, 0, 60)).toMatchObject({
        extent: 1000,
        grew: 0,
        fps: 60,
      });
      expect(holdExtent(held, 500, false, 0, 30)).toMatchObject({ extent: 500, grew: 0, fps: 30 });
    });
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
    return (s.calls[0]?.payload as { from: number } | undefined)?.from ?? Number.NaN;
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

describe("an edit of the last clip outside a gesture at Fit (re-review I1)", () => {
  // the length fits the final clip, e (200–210, on the locked track: these are the edits'
  // results, as a key, an agent or an outside save would leave them)
  const port = { w: 800, h: 100 };
  const fps = 30;
  const liveWith = (eFrom: number, eDuration: number) => {
    const doc = timelineDoc();
    const tracks = (doc.tracks as Record<string, unknown>[]).map((t) =>
      t.id !== "held"
        ? t
        : {
            ...t,
            clips: [{ id: "e", component: "Rect", from: eFrom, duration: eDuration, props: {} }],
          },
    );
    const end = lastEndOf(buildTimeline({ ...doc, tracks }));
    return extentOf({ length: end, lastEnd: end, fps });
  };

  /** The panel's view, as TimelinePanel keeps it: Fit, or a set scale and centre. When the extent
      grows at Fit, its layout effect sets the view shown before (scale and centre) before paint. */
  type Shown = { held: HeldExtent; scale: number | "fit"; center: Point | null };
  const viewOf = (s: Shown): View =>
    s.scale === "fit"
      ? fitView(port, { w: s.held.extent, h: 1 }, 0, "x")
      : viewAt(s.scale, s.center, port, { w: s.held.extent, h: 1 }, "x");
  function change(s: Shown, live: number, refit = s.held.refit): Shown {
    const held = holdExtent(s.held, live, false, refit);
    if (held.grew === s.held.grew || s.scale !== "fit") {
      // Zoom to Fit hands back "fit" with the refit
      return { held, scale: refit !== s.held.refit ? "fit" : s.scale, center: s.center };
    }
    const was = viewOf(s);
    return { held, scale: was.scale, center: { x: centerOf(was, port).x, y: 0 } };
  }

  const start: Shown = {
    held: holdExtent(null, liveWith(200, 10), false),
    scale: "fit",
    center: null,
  };

  for (const [what, from, duration] of [
    ["a nudge right (Alt+Arrow)", 201, 10],
    ["a nudge left", 199, 10],
    ["a trim of its end (] or a key's edit)", 200, 9],
    ["a longer trim", 200, 14],
    ["an agent's move far past the end", 400, 10],
    ["a Delete (the end goes back to the clips before)", 0, 1],
  ] as const) {
    it(`${what}: the lanes keep their scale and place`, () => {
      const s = change(start, liveWith(from, duration));
      const before = viewOf(start);
      const now = viewOf(s);
      expect(s.held.extent).toBeGreaterThanOrEqual(start.held.extent);
      expect(now.scale).toBeCloseTo(before.scale, 12);
      expect(now.offset.x).toBeCloseTo(before.offset.x, 9);
    });
  }

  it("one nudge a press, ten times: nothing moves; Zoom to Fit then fits the project once", () => {
    let s = start;
    const first = viewOf(s);
    for (let i = 1; i <= 10; i++) {
      s = change(s, liveWith(200 + i, 10));
      expect(viewOf(s).scale).toBeCloseTo(first.scale, 12);
      expect(viewOf(s).offset.x).toBeCloseTo(0, 9);
    }
    // back left: the room stays, and so does the view
    for (let i = 9; i >= 0; i--) s = change(s, liveWith(200 + i, 10));
    expect(s.held.extent).toBe(liveWith(210, 10));
    expect(viewOf(s).scale).toBeCloseTo(first.scale, 12);
    // Zoom to Fit: the project's own extent, fitted (here the one it started with)
    s = change(s, s.held.live, s.held.refit + 1);
    expect(s.held.extent).toBe(start.held.extent);
    expect(s.scale).toBe("fit");
    expect(viewOf(s).scale).toBeCloseTo(first.scale, 12);
  });
});
