import { z } from "zod";
import { findTrack, idField, noTrack } from "./clips.js";
import type { Operation } from "./types.js";

export interface RemoveTrackPayload {
  track: string;
}

/**
 * Removes a track and its clips (a locked track is refused by the shared lock rule). The inverse
 * adds it back as it was, at its place.
 */
export const removeTrack: Operation<RemoveTrackPayload> = {
  type: "removeTrack",
  schema: z.object({ track: idField }) as z.ZodType<RemoveTrackPayload>,

  validate(doc, p) {
    return findTrack(doc, p.track) ? null : noTrack(p.track);
  },

  apply(doc, p) {
    const { ti } = findTrack(doc, p.track) as NonNullable<ReturnType<typeof findTrack>>;
    return { ...doc, tracks: (doc.tracks as unknown[]).filter((_, i) => i !== ti) };
  },

  invert(before, p) {
    const { track, ti } = findTrack(before, p.track) as NonNullable<ReturnType<typeof findTrack>>;
    return { type: "addTrack", payload: { track, index: ti } };
  },
};
