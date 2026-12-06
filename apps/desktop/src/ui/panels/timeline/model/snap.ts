/**
 * Where a dragged frame snaps (spec §6, #11): to the playhead, the in and out points, any clip's
 * edge on any track, a key a clip draws, or a frame grid, when one is within `thresholdPx` on
 * screen; the nearest wins, and at the same distance the order above. With the magnet off, or
 * nothing near, the frame only rounds to a whole frame. Either way what comes out is a whole
 * frame ≥ 0 (hard rule 1). The edges and keys are the model's sorted marks, so a snap looks at
 * the few marks within reach, not at every clip.
 */
import { tickSteps } from "../../../look/kit/scrubber-math.js";
import { wholeFrame } from "./frames.js";
import type { Mark, TimelineModel } from "./model.js";

export type SnapKind = "playhead" | "in" | "out" | "edge" | "keyframe" | "grid";

/** What a frame snapped to: its kind and frame, and the clip (and key) it belongs to. */
export interface SnapTarget {
  kind: SnapKind;
  frame: number;
  clip?: string;
  key?: string;
}

export interface SnapContext {
  /** The magnet toggle: off, nothing snaps. */
  magnet: boolean;
  /** How near a target must be, in pixels on screen. */
  thresholdPx: number;
  /** Pixels per frame (the view's scale). */
  scale: number;
  playhead?: number;
  inPoint?: number;
  outPoint?: number;
  /** A grid step in frames (`rulerGrid`: the ruler's minor tick); none when absent. */
  grid?: number;
}

export interface Snapped {
  /** The whole frame it lands on. */
  frame: number;
  to: SnapTarget | null;
}

const ORDER: Record<SnapKind, number> = {
  playhead: 0,
  in: 1,
  out: 2,
  edge: 3,
  keyframe: 4,
  grid: 5,
};

const NONE: ReadonlySet<string> = new Set();

/** The first mark at or after `frame`. */
function lowerBound(marks: readonly Mark[], frame: number): number {
  let lo = 0;
  let hi = marks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((marks[mid] as Mark).frame < frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The nearest target to `raw` within `reach` frames, or null. */
function nearest(
  m: TimelineModel,
  raw: number,
  reach: number,
  c: SnapContext,
  exclude: ReadonlySet<string>,
): SnapTarget | null {
  let best: SnapTarget | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  const consider = (t: SnapTarget) => {
    const d = Math.abs(t.frame - raw);
    if (d > reach || t.frame < 0) return;
    if (d < bestD || (d === bestD && best && ORDER[t.kind] < ORDER[best.kind])) {
      best = t;
      bestD = d;
    }
  };
  // the caller's marks may sit between frames (a playhead mid-scrub): a target is a whole frame
  if (c.playhead !== undefined) consider({ kind: "playhead", frame: wholeFrame(c.playhead) });
  if (c.inPoint !== undefined) consider({ kind: "in", frame: wholeFrame(c.inPoint) });
  if (c.outPoint !== undefined) consider({ kind: "out", frame: wholeFrame(c.outPoint) });
  const marks = (list: readonly Mark[], kind: "edge" | "keyframe") => {
    for (let i = lowerBound(list, raw - reach); i < list.length; i++) {
      const k = list[i] as Mark;
      if (k.frame > raw + reach) break;
      if (exclude.has(k.clip)) continue;
      consider({
        kind,
        frame: k.frame,
        clip: k.clip,
        ...(k.key !== undefined ? { key: k.key } : {}),
      });
    }
  };
  marks(m.edges, "edge");
  marks(m.keys, "keyframe");
  if (best === null && c.grid !== undefined && c.grid >= 1) {
    const step = Math.round(c.grid);
    consider({ kind: "grid", frame: Math.round(raw / step) * step });
  }
  return best;
}

/**
 * Where a frame dragged to `raw` (a fractional position under the pointer) lands. `exclude`:
 * the clips whose edges and keys don't count (the ones being dragged, which move with it).
 */
export function snapFrame(
  m: TimelineModel,
  raw: number,
  c: SnapContext,
  exclude: ReadonlySet<string> = NONE,
): Snapped {
  if (!c.magnet || c.scale <= 0) return { frame: wholeFrame(raw), to: null };
  const to = nearest(m, raw, c.thresholdPx / c.scale, c, exclude);
  return to ? { frame: to.frame, to } : { frame: wholeFrame(raw), to: null };
}

/**
 * Where a span `duration` frames long dragged to start at `raw` lands: its start or its end
 * snaps, whichever is nearer a target (the start at the same distance); `frame` is the start.
 */
export function snapSpan(
  m: TimelineModel,
  raw: number,
  duration: number,
  c: SnapContext,
  exclude: ReadonlySet<string> = NONE,
): Snapped & { edge?: "start" | "end" } {
  const start = snapFrame(m, raw, c, exclude);
  const end = snapFrame(m, raw + duration, c, exclude);
  const dStart = start.to ? Math.abs(start.to.frame - raw) : Number.POSITIVE_INFINITY;
  const dEnd = end.to ? Math.abs(end.to.frame - raw - duration) : Number.POSITIVE_INFINITY;
  if (end.to && dEnd < dStart && end.to.frame - duration >= 0)
    return { frame: wholeFrame(end.to.frame - duration), to: end.to, edge: "end" };
  if (start.to) return { frame: start.frame, to: start.to, edge: "start" };
  return { frame: wholeFrame(raw), to: null };
}

/**
 * The snapping grid at a zoom of `scale` pixels per frame: the ruler's minor tick step there
 * (`tickSteps`, which the ruler draws by), so the grid a clip snaps to is the ticks on screen.
 */
export function rulerGrid(scale: number, fps: number, last: number): number {
  return tickSteps(scale, fps, last).minor;
}
