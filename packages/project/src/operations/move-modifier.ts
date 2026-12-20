import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { idField } from "./clips.js";
import { applyMembers, findModifier } from "./members.js";
import { isReason, type Refusal } from "./refusal.js";
import type { Operation } from "./types.js";

export interface MoveModifierPayload {
  clip: string;
  modifier: string;
  /** Its new place in the clip's modifiers (they apply in order). */
  index: number;
}

/** Moves a modifier to another place in its clip's list. The inverse moves it back. */
export const moveModifier: Operation<MoveModifierPayload> = {
  type: "moveModifier",
  about: {
    summary:
      "Moves a modifier to another place in its clip's list (they apply in order). Undo moves it back.",
    whenToUse:
      "To change the order its clip's effects apply in. To turn one off use setModifierEnabled.",
    verify: { kind: "frames", why: "Render the frames of the clip." },
    fields: {
      clip: "The id of the clip.",
      modifier: "The id of the modifier.",
      index: "Its new place in the clip's modifiers, from 0.",
    },
    example: { clip: "title", modifier: "blur", index: 0 },
    refusals: [
      {
        when: "the place is past the end of the list",
        payload: { clip: "title", modifier: "blur", index: 5 },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    modifier: idField,
    index: z.number().int().min(0),
  }) as z.ZodType<MoveModifierPayload>,

  validate(doc, p) {
    const m = findModifier(doc, p.clip, p.modifier);
    if (isReason(m)) return m;
    const last = m.list.length - 1;
    if (p.index > last)
      return say`index ${p.index} is past the end of the modifiers of clip ${quoted(p.clip)}: use 0 to ${m.list.length - 1}`;
    return null;
  },

  apply(doc, p) {
    const m = findModifier(doc, p.clip, p.modifier) as Exclude<
      ReturnType<typeof findModifier>,
      Refusal
    >;
    const list = m.list.filter((_, i) => i !== m.mi);
    list.splice(p.index, 0, m.modifier);
    return applyMembers(doc, [
      { target: { clip: p.clip }, changes: [{ name: "modifiers", value: list }] },
    ]);
  },

  invert(before, p) {
    const m = findModifier(before, p.clip, p.modifier) as Exclude<
      ReturnType<typeof findModifier>,
      Refusal
    >;
    return { type: "moveModifier", payload: { clip: p.clip, modifier: p.modifier, index: m.mi } };
  },
};
