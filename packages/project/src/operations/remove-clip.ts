import { z } from "zod";
import { withMutesBack, withoutGoneMutes } from "./clip-mutes.js";
import { findClip, idField, noClip, withClips } from "./clips.js";
import { clipPlace } from "./neighbours.js";
import type { Operation } from "./types.js";

export interface RemoveClipPayload {
  clip: string;
}

/** Removes a clip, with its muted checks (`clip-mutes.ts`). The inverse adds it back as it was,
    between the clips it sat between (`neighbours.ts`), and its muted checks with it. */
export const removeClip: Operation<RemoveClipPayload> = {
  type: "removeClip",
  about: {
    summary:
      "Removes a clip and the checks muted for it. Undo puts both back, at the same place, with the same ids.",
    whenToUse:
      "To take a clip out. To hide it but keep it use setClipMeta with enabled false. To delete and close the gap (a ripple delete), send one batch: removeClip, then moveClips of the later clips on its track (and the clips grouped with them) by minus its duration.",
    verify: { kind: "frames", why: "Render the frames the clip covered." },
    fields: { clip: "The id of the clip to remove." },
    example: { clip: "box" },
    refusals: [
      { when: "there is no such clip", payload: { clip: "nope" } },
      { when: "the clip is on a locked track", payload: { clip: "mark" } },
    ],
  },
  schema: z.object({ clip: idField }) as z.ZodType<RemoveClipPayload>,

  validate(doc, p) {
    return findClip(doc, p.clip) ? null : noClip(doc, p.clip);
  },

  apply(doc, p) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const clips = at.track.clips.filter((_, i) => i !== at.ci);
    return withoutGoneMutes(doc, withClips(doc, new Map([[at.ti, clips]])));
  },

  invert(before, p, after) {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    return withMutesBack(before, after, {
      type: "addClip",
      payload: { ...clipPlace(at), clip: at.clip },
    });
  },
};
