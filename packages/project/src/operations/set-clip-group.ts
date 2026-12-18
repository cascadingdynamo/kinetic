import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { clipResultProblem, findClip, idField, noClip } from "./clips.js";
import { applyMembers, restoreMembersCall } from "./members.js";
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
  about: {
    summary:
      "Puts clips in one group (they select and move together), or takes them out of their group. Undo puts each back.",
    whenToUse:
      "To make clips select and move together in the app, or to ungroup them. It changes no drawing. Groups exist only in the app's selection: operations change only the clips you name, so to move a group, give every clip with its group id to moveClips.",
    verify: { kind: "none", why: "Groups change no frame: nothing to render." },
    fields: {
      clips: "The ids of the clips, each once.",
      group: "The group id they share; null takes them out of their group.",
    },
    example: { clips: ["title", "box"], group: "intro" },
    refusals: [
      { when: "a clip is named twice", payload: { clips: ["box", "box"], group: "intro" } },
    ],
  },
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
      if (seen.has(id)) return say`Clip ${quoted(id)} is named twice: name each clip once`;
      seen.add(id);
      if (!findClip(doc, id)) return noClip(doc, id, "clips");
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

  check(before, p, after, ctx) {
    return clipResultProblem(before, after, new Set(p.clips), new Set(), ctx);
  },

  invert(before, p) {
    return restoreMembersCall(
      before,
      p.clips.map((clip) => ({ target: { clip }, names: ["group"] })),
    );
  },
};
