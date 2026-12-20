import { z } from "zod";
import { idField } from "./clips.js";
import { applyMembers, findModifier, restoreMembersCall } from "./members.js";
import { neighboursAt, UNDO_ONLY } from "./neighbours.js";
import { isReason, type Refusal } from "./refusal.js";
import type { Operation } from "./types.js";

export interface RemoveModifierPayload {
  clip: string;
  modifier: string;
  /** Undo-only: an empty list stays (the undo of an add to a list that had others, which the
      other track may have taken out since). */
  keepList?: boolean;
}

/**
 * Takes a modifier off a clip; taking off the last one takes the clip's modifiers list out too.
 * The inverse adds it back as it was, at its place (`addModifier`), or puts the list back when it
 * went (`restoreMembers`).
 */
export const removeModifier: Operation<RemoveModifierPayload> = {
  type: "removeModifier",
  about: {
    summary: "Removes a modifier from a clip. Undo puts it back at its place.",
    whenToUse:
      "To take an effect off a clip for good. To turn it off and keep it use setModifierEnabled.",
    verify: { kind: "frames", why: "Render the frames of the clip." },
    fields: { clip: "The id of the clip.", modifier: "The id of the modifier." },
    example: { clip: "title", modifier: "blur" },
    refusals: [
      { when: "the clip has no such modifier", payload: { clip: "title", modifier: "nope" } },
    ],
  },
  schema: z.object({
    clip: idField,
    modifier: idField,
    keepList: z.literal(true).optional().meta(UNDO_ONLY),
  }) as z.ZodType<RemoveModifierPayload>,

  validate(doc, p) {
    const m = findModifier(doc, p.clip, p.modifier);
    return isReason(m) ? m : null;
  },

  apply(doc, p) {
    const m = findModifier(doc, p.clip, p.modifier) as Exclude<
      ReturnType<typeof findModifier>,
      Refusal
    >;
    const list = m.list.filter((_, i) => i !== m.mi);
    return applyMembers(doc, [
      {
        target: { clip: p.clip },
        changes: [
          { name: "modifiers", value: list.length > 0 || p.keepList === true ? list : undefined },
        ],
      },
    ]);
  },

  invert(before, p) {
    const m = findModifier(before, p.clip, p.modifier) as Exclude<
      ReturnType<typeof findModifier>,
      Refusal
    >;
    if (m.list.length === 1 && p.keepList !== true)
      return restoreMembersCall(before, [{ target: { clip: p.clip }, names: ["modifiers"] }]);
    return {
      type: "addModifier",
      payload: { clip: p.clip, modifier: m.modifier, ...neighboursAt(m.list, m.mi) },
    };
  },
};
