import { z } from "zod";
import { withMutesBack, withoutGoneMutes } from "./clip-mutes.js";
import { findTrack, idField, noTrack } from "./clips.js";
import { neighboursAt } from "./neighbours.js";
import type { Operation } from "./types.js";

export interface RemoveTrackPayload {
  track: string;
}

/**
 * Removes a track and its clips (a locked track is refused by the shared lock rule), with their
 * muted checks (`clip-mutes.ts`). The inverse adds it back as it was, between the tracks it sat
 * between (`neighbours.ts`), and the muted checks with it.
 */
export const removeTrack: Operation<RemoveTrackPayload> = {
  type: "removeTrack",
  about: {
    summary: "Removes a track with its clips and the checks muted for them. Undo puts it all back.",
    whenToUse:
      "To remove a track and every clip on it. To hide it but keep it use setTrackMeta with hidden.",
    verify: { kind: "frames", why: "Render the frames its clips covered." },
    fields: { track: "The id of the track to remove." },
    example: { track: "audio" },
    refusals: [
      { when: "the track is locked", payload: { track: "locked" } },
      { when: "there is no such track", payload: { track: "nope" } },
    ],
  },
  schema: z.object({ track: idField }) as z.ZodType<RemoveTrackPayload>,

  validate(doc, p) {
    return findTrack(doc, p.track) ? null : noTrack(doc, p.track);
  },

  apply(doc, p) {
    const { ti } = findTrack(doc, p.track) as NonNullable<ReturnType<typeof findTrack>>;
    return withoutGoneMutes(doc, {
      ...doc,
      tracks: (doc.tracks as unknown[]).filter((_, i) => i !== ti),
    });
  },

  invert(before, p, after) {
    const { track, ti } = findTrack(before, p.track) as NonNullable<ReturnType<typeof findTrack>>;
    const place = { index: ti, ...neighboursAt(before.tracks as unknown[], ti) };
    return withMutesBack(before, after, { type: "addTrack", payload: { track, ...place } });
  },
};
