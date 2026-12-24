/**
 * Where a new clip lands, one rule for every way in (`landing`). A pointer's place: its lane, at
 * the nearest free start; below the lanes a new track. With no pointer (`landingTrack`): the
 * focused track, else the top visual track (for a sound the first audio track with room), else a
 * new track. So text never lands under a picture by surprise, and nothing already there moves, is
 * trimmed or is replaced.
 */
import { nearestFreeStart, rescaleFrame } from "@kinetic/project";
import type { TimelineModel, TrackBox } from "./model.js";

export interface NewClip {
  kind: "visual" | "audio";
  /** Its first frame. */
  from: number;
  /** In frames. */
  length: number;
  /** The track with focus (`ProjectSelection.track`), if any. */
  focused?: string | undefined;
}

/** The id of the track that takes the clip, or null: it needs a new one. */
export function landingTrack(m: TimelineModel, clip: NewClip): string | null {
  const end = clip.from + clip.length;
  const clear = (s: { from: number; end: number }) => s.end <= clip.from || s.from >= end;
  const takes = (t: TrackBox) =>
    t.kind === clip.kind && !t.locked && !t.off && t.clips.every(clear) && t.hidden.every(clear);
  const focused = m.tracks.find((t) => t.id === clip.focused);
  if (focused && takes(focused)) return focused.id;
  const ofKind = m.tracks.filter((t) => t.kind === clip.kind);
  return (clip.kind === "visual" ? ofKind.slice(-1) : ofKind).find(takes)?.id ?? null;
}

/** Where the pointer asked for the clip: a lane's track, or null below the lanes. */
export interface PointerPlace {
  track: string | null;
  frame: number;
  /** The frame rate `frame` counts at: the project's may change before the clip is there. */
  fps: number;
}

/** The place at the same time, in frames of `fps`. */
export const placeAt = <P extends { frame: number; fps: number }>(place: P, fps: number): P => ({
  ...place,
  frame: rescaleFrame(place.frame, place.fps, fps),
  fps,
});

/** Why a lane the pointer is on can't take a clip of this kind, a new one or a dragged one;
    undefined when it can. A hidden one can. */
export function laneRefuses(t: TrackBox, kind: NewClip["kind"]): "kind" | "locked" | undefined {
  if (t.kind !== kind) return "kind";
  return t.locked ? "locked" : undefined;
}

/** The track that takes the clip (null: a new one) and its first frame there. */
export function landing(
  m: TimelineModel,
  clip: NewClip,
  place?: PointerPlace,
): { track: string | null; from: number } {
  if (!place) return { track: landingTrack(m, clip), from: clip.from };
  const lane = m.tracks.find((t) => t.id === place.track);
  // gone or locked since the pointer asked: a new track, as below the lanes
  if (!lane || laneRefuses(lane, clip.kind)) return { track: null, from: place.frame };
  const from = nearestFreeStart([...lane.clips, ...lane.hidden], clip.length, place.frame);
  return { track: lane.id, from };
}
