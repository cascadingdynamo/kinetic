import { z } from "zod";
import { findClip, idField, isObj, noClip, type Obj } from "./clips.js";
import { restoreMembersCall, withMembers } from "./members.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface MuteCheckPayload {
  /** The Live Checks check id. */
  check: string;
  clip: string;
  /** Why, in the user's words (agents read it). */
  reason: string;
}

/** The project's checks object and its muted list, or the reason they can't be read. */
export function mutedOf(doc: ProjectDoc): { checks: Obj; muted: Obj[] } | string {
  if (doc.checks !== undefined && !isObj(doc.checks))
    return "checks in project.json is not an object";
  const checks = isObj(doc.checks) ? doc.checks : {};
  if (checks.muted !== undefined && !Array.isArray(checks.muted))
    return "checks.muted in project.json is not a list";
  return { checks, muted: Array.isArray(checks.muted) ? (checks.muted as Obj[]) : [] };
}

export const isEntry = (m: unknown, check: string, clip: string): boolean =>
  isObj(m) && m.check === check && m.clip === clip;

/**
 * Mutes a Live Checks result for one clip, with the user's reason (#15), saved in project.json
 * so agents respect it. It changes no clip, so it works on a locked track. The inverse puts the
 * checks member back exactly (`restoreMembers`).
 */
export const muteCheck: Operation<MuteCheckPayload> = {
  type: "muteCheck",
  about: {
    summary:
      "Mutes one Live Checks result for one clip, with the reason (agents read it). Undo unmutes it.",
    whenToUse:
      "To silence one warning or suggestion for one clip when it is intended, saying why: Live Checks stops counting and listing it, and kinetic validate marks it muted with the reason. An error is never muted (it still counts). unmuteCheck takes it back.",
    verify: { kind: "none", why: "A muted check draws nothing differently: nothing to render." },
    fields: {
      check: "The id of the check (as Live Checks names it, like offscreen).",
      clip: "The id of the clip.",
      reason: "Why it is fine, in the user's words.",
    },
    example: { check: "offscreen", clip: "title", reason: "it flies in" },
    refusals: [
      {
        when: "it is already muted for that clip",
        payload: { check: "offscreen", clip: "box", reason: "again" },
      },
    ],
  },
  schema: z.object({
    check: z.string().min(1, { error: "check must be a check id" }),
    clip: idField,
    reason: z.string({ error: "reason must be text" }),
  }) as z.ZodType<MuteCheckPayload>,

  validate(doc, p) {
    const m = mutedOf(doc);
    if (typeof m === "string") return m;
    if (!findClip(doc, p.clip)) return noClip(doc, p.clip);
    if (m.muted.some((x) => isEntry(x, p.check, p.clip)))
      return `Check "${p.check}" is already muted for clip "${p.clip}": unmuteCheck it first to give a new reason`;
    return null;
  },

  apply(doc, p) {
    const { checks, muted } = mutedOf(doc) as Exclude<ReturnType<typeof mutedOf>, string>;
    const entry = { check: p.check, clip: p.clip, reason: p.reason };
    const next = withMembers(checks, [{ name: "muted", value: [...muted, entry] }]);
    return withMembers(doc, [{ name: "checks", value: next }]);
  },

  check(before, _p, after, ctx) {
    return outsideClipsResultProblem(before, after, ctx);
  },

  invert(before) {
    return restoreMembersCall(before, [{ target: "project", names: ["checks"] }]);
  },
};
