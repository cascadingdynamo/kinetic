import { z } from "zod";
import { idField } from "./clips.js";
import { restoreMembersCall, withMembers } from "./members.js";
import { isEntry, mutedOf } from "./mute-check.js";
import type { Operation } from "./types.js";

export interface UnmuteCheckPayload {
  check: string;
  clip: string;
}

/**
 * Unmutes a Live Checks result for a clip (#15), even one whose clip is gone. Unmuting the last
 * one takes the muted list out, and the checks object when nothing else is in it. The inverse
 * puts the checks member back exactly (`restoreMembers`).
 */
export const unmuteCheck: Operation<UnmuteCheckPayload> = {
  type: "unmuteCheck",
  about: {
    summary: "Unmutes a Live Checks result for a clip. Undo mutes it again with its reason.",
    whenToUse: "To show a Live Checks result again that muteCheck silenced for a clip.",
    verify: { kind: "none", why: "A check draws nothing differently: nothing to render." },
    fields: { check: "The id of the check.", clip: "The id of the clip." },
    example: { check: "offscreen", clip: "box" },
    refusals: [
      {
        when: "it isn't muted for that clip",
        payload: { check: "offscreen", clip: "title" },
        exceptions: { fix: "nothing to fix: the check already shows for that clip" },
      },
    ],
  },
  schema: z.object({
    check: z.string().min(1, { error: "check must be a check id" }),
    clip: idField,
  }) as z.ZodType<UnmuteCheckPayload>,

  validate(doc, p) {
    const m = mutedOf(doc);
    if (typeof m === "string") return m;
    if (!m.muted.some((x) => isEntry(x, p.check, p.clip)))
      return `Check "${p.check}" isn't muted for clip "${p.clip}"`;
    return null;
  },

  apply(doc, p) {
    const { checks, muted } = mutedOf(doc) as Exclude<ReturnType<typeof mutedOf>, string>;
    const left = muted.filter((x) => !isEntry(x, p.check, p.clip));
    const next = withMembers(checks, [
      { name: "muted", value: left.length > 0 ? left : undefined },
    ]);
    return withMembers(doc, [
      { name: "checks", value: Object.keys(next).length > 0 ? next : undefined },
    ]);
  },

  invert(before) {
    return restoreMembersCall(before, [{ target: "project", names: ["checks"] }]);
  },
};
