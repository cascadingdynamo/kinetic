import { z } from "zod";
import { findClip, idField, lockedProblem, noClip, withClips } from "./clips.js";
import type { Operation } from "./types.js";

export interface RemoveClipPayload {
  clip: string;
}

/** Removes a clip. The inverse adds it back as it was, at the same place. */
export const removeClip: Operation<RemoveClipPayload> = {
  type: "removeClip",
  schema: z.object({ clip: idField }) as z.ZodType<RemoveClipPayload>,

  validate(doc, p) {
    const at = findClip(doc, p.clip);
    if (!at) return noClip(p.clip);
    return lockedProblem(at.track);
  },

  apply(doc, p) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const clips = at.track.clips.filter((_, i) => i !== at.ci);
    return withClips(doc, new Map([[at.ti, clips]]));
  },

  invert(before, p) {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    return { type: "addClip", payload: { track: at.track.id, index: at.ci, clip: at.clip } };
  },
};
