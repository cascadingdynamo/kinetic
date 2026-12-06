import { z } from "zod";
import { idField } from "./clips.js";
import { applyMembers, findModifier, restoreMembersCall } from "./members.js";
import { isReason } from "./refusal.js";
import type { Operation } from "./types.js";

export interface SetModifierEnabledPayload {
  clip: string;
  modifier: string;
  /** false turns it off; true takes the member out (absent means on). */
  enabled: boolean;
}

/** Turns a modifier on or off (#71). The inverse puts the old member back exactly (`restoreMembers`). */
export const setModifierEnabled: Operation<SetModifierEnabledPayload> = {
  type: "setModifierEnabled",
  about: {
    summary: "Turns a modifier off or on again. Undo puts it back.",
    whenToUse:
      "To turn an effect off or on again and keep its settings. To remove it use removeModifier.",
    verify: { kind: "frames", why: "Render the frames of the clip." },
    fields: {
      clip: "The id of the clip.",
      modifier: "The id of the modifier.",
      enabled: "false turns it off; true turns it on.",
    },
    example: { clip: "title", modifier: "shadow", enabled: false },
    refusals: [
      {
        when: "the clip has no such modifier",
        payload: { clip: "title", modifier: "nope", enabled: false },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    modifier: idField,
    enabled: z.boolean({ error: "enabled must be true or false" }),
  }) as z.ZodType<SetModifierEnabledPayload>,

  validate(doc, p) {
    const m = findModifier(doc, p.clip, p.modifier);
    return isReason(m) ? m : null;
  },

  apply(doc, p) {
    return applyMembers(doc, [
      {
        target: { clip: p.clip, modifier: p.modifier },
        changes: [{ name: "enabled", value: p.enabled ? undefined : false }],
      },
    ]);
  },

  invert(before, p) {
    return restoreMembersCall(before, [
      { target: { clip: p.clip, modifier: p.modifier }, names: ["enabled"] },
    ]);
  },
};
