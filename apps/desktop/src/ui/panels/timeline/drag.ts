/**
 * A Timeline drag, step by step (plan Task 28; look pick T3 A): from where the pointer is, the
 * batch the drag would write (the edit geometry's, `model/edits.ts`) and what the panel shows
 * while it lasts. The clip jumps to the nearest legal spot (the call, previewed in the store); when
 * that is somewhere other than where the pointer asked (after the snap and the whole frame), an
 * outline stays there (`ghost`), so the jump shows its reason; a snap is an accent line through
 * the tracks (`snapX`), and a lane that refuses the clips is marked (`refused`).
 *
 * A drag reads the model it started on: the store shows each step's preview, and the clips'
 * own places must not move under the pointer while it lasts.
 */
import type { OperationCall } from "@kinetic/project";
import type { View } from "../../look/kit/viewport-math.js";
import { type LaneRefusal, moveDrag, prepareMove, trimDrag } from "./model/edits.js";
import { framesPx, frameX, rawFrameAtX } from "./model/frames.js";
import type { Hit } from "./model/hit-test.js";
import { type KeyEdit, moveKeys, resolveKeyEdit } from "./model/key-edits.js";
import { type LaneLayout, laneAtY } from "./model/lanes.js";
import type { TimelineModel } from "./model/model.js";
import type { SnapContext } from "./model/snap.js";

export interface Drag {
  readonly m: TimelineModel;
  readonly layout: LaneLayout;
  readonly clip: string;
  readonly keys?: KeyEdit;
  /** "start" or "end" for a trim; none for a move. */
  readonly edge?: "start" | "end";
  /** A move: the frames between the clip's start and the pointer when it was grabbed, to the
      fraction of a frame, so the clip keeps that place under the pointer (a whole frame here
      would add a frame's rounding to every move grabbed past the middle of a frame). */
  readonly grab: number;
  /** The other selected clips, moving along. */
  readonly with: readonly string[];
}

export interface DragStep {
  calls: OperationCall[];
  /** A move that landed elsewhere than asked: the outline where the pointer asks the clip to go
      (snapped, on a whole frame), in the lanes' box; null when it landed there. */
  ghost: { x: number; w: number; y: number } | null;
  /** A move: the outline where the pointer asks the clip to go, wherever it lands (shown when
      the operations refuse the move, a lock, so the clip stays put; #55). */
  asked: { x: number; w: number; y: number } | null;
  /** The snap's line, when the edit landed on what it snapped to. */
  snapX: number | null;
  refused: LaneRefusal | { track: string; why: "collision" } | null;
}

/** A drag from a press on a clip, edge or key, the pointer at frame `at`
    (fractional, `rawFrameAtX`); null for anything else. */
export function startDrag(
  m: TimelineModel,
  layout: LaneLayout,
  hit: Hit,
  with_: readonly string[],
  at: number,
  selection?: { doc: unknown; keyframes: readonly string[] },
): Drag | null {
  if (hit.kind === "keyframe") {
    if (!selection) return null;
    const keys = resolveKeyEdit(m, selection.doc, hit.key, selection.keyframes);
    if (!keys || keys.pressed.clip !== hit.clip) return null;
    return { m, layout, clip: hit.clip, keys, grab: at - keys.pressed.key.frame, with: [] };
  }
  if (hit.kind === "edge") return { m, layout, clip: hit.clip, edge: hit.edge, grab: 0, with: [] };
  if (hit.kind !== "clip") return null;
  const c = m.clips.get(hit.clip);
  if (!c) return null;
  const others = with_.filter((id) => id !== hit.clip);
  prepareMove(m, { clip: hit.clip, with: others });
  return { m, layout, clip: hit.clip, grab: at - c.from, with: others };
}

/** The drag with the pointer at `p` (in the lanes' box). */
export function dragStep(
  d: Drag,
  p: { x: number; y: number },
  view: View,
  s: SnapContext,
): DragStep {
  const raw = rawFrameAtX(view, p.x);
  const snapX = (to: { frame: number } | null) => (to ? frameX(view, to.frame) : null);
  if (d.keys) {
    // Keep the fractional grab offset, including the inset of a key on the
    // clip edge. Moving vertically never changes the value a key belongs to.
    const move = moveKeys(d.keys, raw - d.grab);
    const to = d.keys.pressed.key.frame + move.delta;
    const collision =
      move.collision === undefined ? undefined : d.m.clips.get(move.collisionClip ?? d.clip);
    const track = collision && d.m.tracks[collision.track];
    return {
      calls: move.calls,
      ghost: null,
      asked: null,
      snapX: move.delta === 0 ? null : frameX(view, to),
      refused: track ? { track: track.id, why: "collision" } : null,
    };
  }
  if (d.edge) {
    const t = trimDrag(d.m, { clip: d.clip, edge: d.edge, frame: raw }, s);
    return {
      calls: t?.call ? [t.call] : [],
      ghost: null,
      asked: null,
      snapX: snapX(t?.to ?? null),
      refused: null,
    };
  }
  const c = d.m.clips.get(d.clip);
  if (!c) return { calls: [], ghost: null, asked: null, snapX: null, refused: null };
  const last = d.layout.lanes.length - 1;
  const lane = laneAtY(d.layout, p.y) ?? (p.y < 0 ? 0 : last);
  const move = moveDrag(d.m, { clip: d.clip, from: raw - d.grab, lane, with: d.with }, s);
  const asked = d.layout.lanes[lane];
  const elsewhere =
    move !== null &&
    (move.from !== move.wanted || (asked !== undefined && move.track !== asked.track));
  const outline =
    move === null
      ? null
      : { x: frameX(view, move.wanted), w: framesPx(view, c.end - c.from), y: asked?.y ?? 0 };
  return {
    calls: move?.call ? [move.call] : [],
    ghost: elsewhere ? outline : null,
    asked: outline,
    snapX: snapX(move?.to ?? null),
    refused: move?.refused ?? null,
  };
}
