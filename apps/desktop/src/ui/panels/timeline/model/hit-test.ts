/**
 * What is under a point of the Timeline's lanes: a key's diamond, a clip's edge, a clip's body,
 * an empty stretch of a lane, or nothing. A diamond wins over the edge or body it sits on (it is
 * drawn on top), but only within `keyPx` of its centre both ways, so an edge stays grabbable
 * above and below a key at the clip's first frame.
 *
 * An edge's grab zone is inside the clip, `edgePx` wide (a parameter: the density pick decides
 * it), shrunk to a third of the clip when the clip is narrower than three zones, so a short
 * clip's middle still moves it. Inside only: where two clips touch, the clip under the pointer
 * owns the edge, never its neighbour.
 */
import type { Point, View } from "../../../look/kit/viewport-math.js";
import { frameUnderX, frameX, rawFrameAtX } from "./frames.js";
import { keyY, type LaneDims, type LaneLayout, laneAtY } from "./lanes.js";
import { type ClipBox, clipAtFrame, type TimelineModel } from "./model.js";

export type Hit =
  | { kind: "keyframe"; clip: string; key: string; track: string }
  | { kind: "edge"; clip: string; edge: "start" | "end"; track: string }
  | { kind: "clip"; clip: string; track: string; frame: number }
  | { kind: "lane"; track: string; frame: number }
  | { kind: "none" };

export interface HitOptions {
  /** An edge's grab zone, in pixels inside the clip. */
  edgePx: number;
  /** How far from a diamond's centre still hits it, in pixels, each way. */
  keyPx: number;
  /** The clips shown with their value rows. */
  expanded?: ReadonlySet<string>;
}

/** The key of `c` on `row` (any row when undefined) whose diamond holds `x`, nearest first. */
function keyNear(
  c: ClipBox,
  v: View,
  x: number,
  keyPx: number,
  row: number | undefined,
): string | undefined {
  const lo = rawFrameAtX(v, x - keyPx);
  const hi = rawFrameAtX(v, x + keyPx);
  let best: { id: string; d: number } | undefined;
  // a clip's keys are by frame: the ones in reach are a run
  for (const k of c.keys) {
    if (k.frame < lo) continue;
    if (k.frame > hi) break;
    if (row !== undefined && k.row !== row) continue;
    const d = Math.abs(frameX(v, k.frame) - x);
    if (d <= keyPx && (!best || d < best.d)) best = { id: k.id, d };
  }
  return best?.id;
}

/** What is at viewport point `p` (x on the view, y from the lanes' top). */
export function hitTest(
  m: TimelineModel,
  layout: LaneLayout,
  dims: LaneDims,
  v: View,
  p: Point,
  o: HitOptions,
): Hit {
  const li = laneAtY(layout, p.y);
  const lane = li === undefined ? undefined : layout.lanes[li];
  const track = li === undefined ? undefined : m.tracks[li];
  if (!lane || !track) return { kind: "none" };
  const frame = frameUnderX(v, p.x);
  const empty: Hit = { kind: "lane", track: track.id, frame };
  const c = clipAtFrame(track, rawFrameAtX(v, p.x));
  if (!c) return empty;
  const inRow = p.y - lane.y - dims.laneHeight;
  if (inRow >= 0) {
    // a value row: only an expanded clip has one
    const row = Math.floor(inRow / dims.rowHeight);
    if (!o.expanded?.has(c.id) || row >= c.rows.length) return empty;
    const key = keyNear(c, v, p.x, o.keyPx, row);
    if (key !== undefined && Math.abs(p.y - keyY(lane, dims, row)) <= o.keyPx)
      return { kind: "keyframe", clip: c.id, key, track: track.id };
    return { kind: "clip", clip: c.id, track: track.id, frame };
  }
  if (Math.abs(p.y - keyY(lane, dims)) <= o.keyPx) {
    const key = keyNear(c, v, p.x, o.keyPx, undefined);
    if (key !== undefined) return { kind: "keyframe", clip: c.id, key, track: track.id };
  }
  const x0 = frameX(v, c.from);
  const x1 = frameX(v, c.end);
  const zone = Math.min(o.edgePx, (x1 - x0) / 3);
  if (p.x - x0 < zone) return { kind: "edge", clip: c.id, edge: "start", track: track.id };
  if (x1 - p.x <= zone) return { kind: "edge", clip: c.id, edge: "end", track: track.id };
  return { kind: "clip", clip: c.id, track: track.id, frame };
}
