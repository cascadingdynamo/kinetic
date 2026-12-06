/**
 * What is under a point of the Timeline's lanes: a key's diamond, a clip's edge, a clip's body,
 * an empty stretch of a lane, or nothing. A diamond wins over the edge or body it sits on (it is
 * drawn on top), but only within `keyPx` of its centre both ways, so an edge stays grabbable
 * above and below a key at the clip's first frame. A diamond is whole: the left half of one on a
 * clip's first frame, over the gap or the clip before, hits it too.
 *
 * An edge's grab zone is inside the clip, `edgePx` wide (a parameter: the density pick decides
 * it), shrunk to a third of the clip when the clip is narrower than three zones, so a short
 * clip's middle still moves it. Inside only: where two clips touch, the clip under the pointer
 * owns the edge, never its neighbour.
 *
 * On a broken file whose clips overlap, the clip that starts first owns the frames they share
 * (`clipAtFrame`): one lying on top of a longer one can't be hit until the file is fixed.
 */
import type { Point, View } from "../../../look/kit/viewport-math.js";
import { frameUnderX, frameX, rawFrameAtX } from "./frames.js";
import { keyY, type Lane, type LaneDims, type LaneLayout, laneAtY } from "./lanes.js";
import { type ClipBox, clipAtFrame, type KeyMark, type TimelineModel } from "./model.js";

export type Hit =
  | {
      kind: "keyframe";
      clip: string;
      key: string;
      track: string;
      /** The value the key keys, as the operations' value path (its row in an expanded clip). */
      path: readonly string[];
    }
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

/** The index of the first of a clip's keys at or after `frame` (they are by frame). */
function firstKeyFrom(keys: readonly KeyMark[], frame: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((keys[mid] as KeyMark).frame < frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The key of `c` on `row` (any row when undefined) whose diamond holds `x`, nearest first. */
function keyNear(
  c: ClipBox,
  v: View,
  x: number,
  keyPx: number,
  row: number | undefined,
): KeyMark | undefined {
  const hi = rawFrameAtX(v, x + keyPx);
  let best: { k: KeyMark; d: number } | undefined;
  // the keys in reach are a run: find its start, stop past its end
  for (let i = firstKeyFrom(c.keys, rawFrameAtX(v, x - keyPx)); i < c.keys.length; i++) {
    const k = c.keys[i] as KeyMark;
    if (k.frame > hi) break;
    if (row !== undefined && k.row !== row) continue;
    const d = Math.abs(frameX(v, k.frame) - x);
    if (d <= keyPx && (!best || d < best.d)) best = { k, d };
  }
  return best?.k;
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
  const c = clipAtFrame(track, rawFrameAtX(v, p.x));
  const inRow = p.y - lane.y - dims.laneHeight;
  const row = inRow >= 0 ? Math.floor(inRow / dims.rowHeight) : undefined;
  // a diamond: of the clip under the pointer, or of the next one when the pointer is within a
  // diamond's reach of its start (the left half of a key on its first frame)
  // the nearer diamond wins when both clips have one in reach (where two clips touch)
  const next = clipAtFrame(track, rawFrameAtX(v, p.x + o.keyPx));
  let hit: { clip: ClipBox; key: KeyMark; d: number } | undefined;
  for (const k of next && next !== c ? [c, next] : [c]) {
    const key = k && keyAt(k, lane, dims, v, p, o, row);
    const d = key ? Math.abs(frameX(v, key.frame) - p.x) : Number.POSITIVE_INFINITY;
    if (k && key && (!hit || d < hit.d)) hit = { clip: k, key, d };
  }
  if (hit)
    return {
      kind: "keyframe",
      clip: hit.clip.id,
      key: hit.key.id,
      track: track.id,
      path: hit.clip.rows[hit.key.row] ?? [],
    };
  const empty: Hit = { kind: "lane", track: track.id, frame };
  if (!c) return empty;
  if (row !== undefined) {
    // a value row: only an expanded clip has one
    if (!o.expanded?.has(c.id) || row >= c.rows.length) return empty;
    return { kind: "clip", clip: c.id, track: track.id, frame };
  }
  const x0 = frameX(v, c.from);
  const x1 = frameX(v, c.end);
  const zone = Math.min(o.edgePx, (x1 - x0) / 3);
  if (p.x - x0 < zone) return { kind: "edge", clip: c.id, edge: "start", track: track.id };
  if (x1 - p.x <= zone) return { kind: "edge", clip: c.id, edge: "end", track: track.id };
  return { kind: "clip", clip: c.id, track: track.id, frame };
}

/** The key of `c` whose diamond holds `p`: on the clip row, or on value row `row` when expanded. */
function keyAt(
  c: ClipBox,
  lane: Lane,
  dims: LaneDims,
  v: View,
  p: Point,
  o: HitOptions,
  row: number | undefined,
): KeyMark | undefined {
  if (row !== undefined && (!o.expanded?.has(c.id) || row >= c.rows.length)) return undefined;
  if (Math.abs(p.y - keyY(lane, dims, row)) > o.keyPx) return undefined;
  return keyNear(c, v, p.x, o.keyPx, row);
}
