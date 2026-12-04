import { z } from "zod";
import {
  clipFramesProblem,
  clipResultProblem,
  findTrack,
  idField,
  indexProblem,
  isObj,
  lockedProblem,
  mapKeyed,
  noTrack,
  type Obj,
  startOrderIndex,
  takenIds,
  withClips,
} from "./clips.js";
import { freshId } from "./context.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface AddClipPayload {
  track: string;
  /** The clip as it is written. Without an id it gets a new one, and so does each key or modifier without one. */
  clip: Obj;
  /** Its place in the track's clips. Default: in start order. */
  index?: number;
}

function placeOf(doc: ProjectDoc, p: AddClipPayload): number {
  const found = findTrack(doc, p.track);
  return p.index ?? startOrderIndex(found?.track.clips ?? [], Number(p.clip.from));
}

/** Adds a clip to a track. The inverse removes it. */
export const addClip: Operation<AddClipPayload> = {
  type: "addClip",
  schema: z.object({
    track: idField,
    clip: z.record(z.string(), z.unknown()),
    index: z.number().int().min(0).optional(),
  }) as z.ZodType<AddClipPayload>,

  validate(doc, p) {
    const found = findTrack(doc, p.track);
    if (!found) return noTrack(p.track);
    const locked = lockedProblem(found.track);
    if (locked) return locked;
    if (p.clip.id !== undefined && (typeof p.clip.id !== "string" || p.clip.id === ""))
      return "A clip id must be a non-empty string";
    const frames = clipFramesProblem(p.clip);
    if (frames) return frames;
    const n = found.track.clips.length;
    if (p.index !== undefined && p.index > n) return indexProblem(p.index, found.track, n);
    return null;
  },

  apply(doc, p, ctx) {
    const { track, ti } = findTrack(doc, p.track) as NonNullable<ReturnType<typeof findTrack>>;
    const taken = takenIds(doc);
    let clip: Obj = p.clip.id === undefined ? { id: freshId(ctx, "c", taken), ...p.clip } : p.clip;
    clip = mapKeyed(clip, (v) => ({
      ...v,
      keyframes: v.keyframes.map((k) =>
        k.id === undefined ? { id: freshId(ctx, "k", taken), ...k } : k,
      ),
    }));
    if (Array.isArray(clip.modifiers))
      clip = {
        ...clip,
        modifiers: clip.modifiers.map((m) =>
          isObj(m) && m.id === undefined ? { id: freshId(ctx, "m", taken), ...m } : m,
        ),
      };
    const clips = [...track.clips];
    clips.splice(placeOf(doc, p), 0, clip);
    return withClips(doc, new Map([[ti, clips]]));
  },

  check(before, p, after, ctx) {
    const added = findTrack(after, p.track)?.track.clips[placeOf(before, p)];
    return clipResultProblem(before, after, new Set([String(added?.id)]), new Set([p.track]), ctx);
  },

  invert(before, p, after) {
    const added = findTrack(after, p.track)?.track.clips[placeOf(before, p)];
    return { type: "removeClip", payload: { clip: String(added?.id) } };
  },
};
