import { say } from "@kinetic/engine";
import { z } from "zod";
import { CLIP_LABELS, type ClipLabel } from "../schema.js";
import { clipResultProblem, findClip, idField, noClip } from "./clips.js";
import { applyMembers, type MemberChange, restoreMembersCall } from "./members.js";

import type { Operation } from "./types.js";

export interface SetClipMetaPayload {
  clip: string;
  /** Shown on the timeline; null takes it out. */
  name?: string | null;
  /** A colour label from the fixed list; null takes it out. */
  label?: ClipLabel | null;
  /** false disables the clip; true takes the member out (absent means enabled). */
  enabled?: boolean;
}

function changes(p: SetClipMetaPayload): MemberChange[] {
  const out: MemberChange[] = [];
  if (p.name !== undefined) out.push({ name: "name", value: p.name ?? undefined });
  if (p.label !== undefined) out.push({ name: "label", value: p.label ?? undefined });
  if (p.enabled !== undefined) out.push({ name: "enabled", value: p.enabled ? undefined : false });
  return out;
}

/**
 * Sets a clip's name, colour label and enabled flag (#56, #57), each only when given. A new
 * member goes last; one the clip has stays where it is. The inverse puts the old members back
 * exactly (`restoreMembers`).
 */
export const setClipMeta: Operation<SetClipMetaPayload> = {
  type: "setClipMeta",
  about: {
    summary:
      "Sets a clip's name, colour label or enabled flag (a disabled clip is not drawn). Undo puts them back.",
    whenToUse:
      "To rename a clip, give it a colour label, or turn it off without removing it (enabled false). To remove it use removeClip.",
    verify: {
      kind: "frames",
      why: "A name or label draws nothing; turning a clip on or off changes the frames it covers: render those.",
    },
    fields: {
      clip: "The id of the clip.",
      name: "The name shown on the timeline; null takes it out.",
      label:
        "A colour label: red, orange, yellow, green, teal, blue, purple, pink or gray; null takes it out.",
      enabled: "false disables the clip; true enables it again.",
    },
    example: { clip: "box", name: "Accent", label: "orange" },
    refusals: [{ when: "nothing to change is given", payload: { clip: "box" } }],
  },
  schema: z.object({
    clip: idField,
    name: z.string({ error: "name must be text, or null to take it out" }).nullable().optional(),
    label: z
      .enum(CLIP_LABELS, { error: `label must be one of ${CLIP_LABELS.join(", ")}, or null` })
      .nullable()
      .optional(),
    enabled: z.boolean({ error: "enabled must be true or false" }).optional(),
  }) as z.ZodType<SetClipMetaPayload>,

  validate(doc, p) {
    if (changes(p).length === 0) return say`Give the clip a name, label or enabled to change`;
    return findClip(doc, p.clip) ? null : noClip(doc, p.clip);
  },

  apply(doc, p) {
    return applyMembers(doc, [{ target: { clip: p.clip }, changes: changes(p) }]);
  },

  check(before, p, after, ctx) {
    return clipResultProblem(before, after, new Set([p.clip]), new Set(), ctx);
  },

  invert(before, p) {
    return restoreMembersCall(before, [
      { target: { clip: p.clip }, names: changes(p).map((c) => c.name) },
    ]);
  },
};
