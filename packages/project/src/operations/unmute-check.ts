import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { withCheckList } from "./clip-mutes.js";
import type { Obj } from "./clips.js";
import { restoreMembersCall } from "./members.js";
import {
  checkListOf,
  isEntry,
  listName,
  type MuteTargetPayload,
  targetFields,
  targetProblem,
  targetWords,
} from "./mute-check.js";
import type { Operation } from "./types.js";

export type UnmuteCheckPayload = MuteTargetPayload;

/**
 * Unmutes a Live Checks result for a clip or a component file (#15), even one whose clip is gone.
 * Unmuting the last one takes its list out, and the checks object when nothing else is in it. The
 * inverse puts the checks member back exactly (`restoreMembers`).
 */
export const unmuteCheck: Operation<UnmuteCheckPayload> = {
  type: "unmuteCheck",
  about: {
    summary:
      "Unmutes a Live Checks result for a clip or a component file. Undo mutes it again with its reason.",
    whenToUse:
      "To show a Live Checks result again that muteCheck silenced for a clip or a component file, also one whose clip is gone.",
    verify: { kind: "none", why: "A check draws nothing differently: nothing to render." },
    fields: {
      check: "The id of the check.",
      clip: "The id of the clip (or give file).",
      file: 'The component file it was muted for, like "components/Title.ts" (or give clip).',
    },
    example: { check: "offscreen", clip: "box" },
    refusals: [
      {
        when: "it isn't muted for that clip",
        payload: { check: "offscreen", clip: "title" },
        exceptions: { fix: "nothing to fix: the check already shows for that clip" },
      },
    ],
  },
  schema: z.object(targetFields) as z.ZodType<UnmuteCheckPayload>,

  validate(doc, p) {
    const bad = targetProblem(p);
    if (bad !== null) return bad;
    const m = checkListOf(doc, listName(p));
    if (typeof m === "string") return m;
    if (!m.list.some((x) => isEntry(x, p)))
      return say`Check ${quoted(p.check)} isn't muted for ${targetWords(p)}`;
    return null;
  },

  apply(doc, p) {
    const name = listName(p);
    const { checks, list } = checkListOf(doc, name) as { checks: Obj; list: Obj[] };
    return withCheckList(
      doc,
      checks,
      name,
      list.filter((x) => !isEntry(x, p)),
    );
  },

  invert(before) {
    return restoreMembersCall(before, [{ target: "project", names: ["checks"] }]);
  },
};
