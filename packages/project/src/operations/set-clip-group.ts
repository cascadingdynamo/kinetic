import { z } from "zod";
import { findClip, idField, noClip } from "./clips.js";
import { applyMembers, restoreMembersCall } from "./members.js";
import { documentResultProblem } from "./rules.js";
import type { Operation } from "./types.js";

export interface SetClipGroupPayload {
  clips: string[];
  /** The group id the clips share (they select and move together); null takes them out. */
  group: string | null;
}

/**
 * Puts clips in one group, or takes them out of theirs (#11). The inverse puts each clip's old
 * group back exactly (`restoreMembers`).
 */
export const setClipGroup: Operation<SetClipGroupPayload> = {
  type: "setClipGroup",
  schema: z.object({
    clips: z.array(idField).min(1, { error: "Give at least one clip" }),
    group: z
      .string({ error: "group must be a group id, or null" })
      .min(1, { error: "group must be a non-empty id, or null" })
      .nullable(),
  }) as z.ZodType<SetClipGroupPayload>,

  validate(doc, p) {
    const seen = new Set<string>();
    for (const id of p.clips) {
      if (seen.has(id)) return `Clip "${id}" is named twice`;
      seen.add(id);
      if (!findClip(doc, id)) return noClip(id);
    }
    return null;
  },

  apply(doc, p) {
    return applyMembers(
      doc,
      p.clips.map((clip) => ({
        target: { clip },
        changes: [{ name: "group", value: p.group ?? undefined }],
      })),
    );
  },

  check(before, _p, after, ctx) {
    return documentResultProblem(before, after, ctx);
  },

  invert(before, p) {
    return restoreMembersCall(
      before,
      p.clips.map((clip) => ({ target: { clip }, names: ["group"] })),
    );
  },
};
