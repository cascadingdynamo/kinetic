/**
 * Where a new clip lands when no pointer says so, one rule for every way in (Add Text now; the Add
 * menu and Import Files later): the focused track, else the top visual track (for a sound the
 * first audio track with room), else a new track. So text never lands under a picture by surprise,
 * and nothing already there moves, is trimmed or is replaced.
 */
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
