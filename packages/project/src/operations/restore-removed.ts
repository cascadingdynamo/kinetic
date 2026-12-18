import { quoted, type Sentence, say, zodSays } from "@kinetic/engine";
import { z } from "zod";
import { addClip } from "./add-clip.js";
import { addTrack } from "./add-track.js";
import { isObj } from "./clips.js";
import { applyMembers } from "./members.js";
import type { Reason } from "./refusal.js";
import { replaceClips } from "./replace-clips.js";
import type { Operation, OperationCall } from "./types.js";
import { copyOf } from "./values.js";

/** The operations whose call this one runs: those that put removed clips back. */
const PUTS_BACK = new Map<string, Operation<unknown>>(
  [addClip, addTrack, replaceClips].map((op) => [op.type, op as Operation<unknown>]),
);

export interface RestoreRemovedPayload {
  /** The plain undo: `addClip`, `addTrack` or `replaceClips`. */
  call: OperationCall;
  /** The project's `checks` member as it was (`value` absent: the project had none). */
  checks: { name: string; value?: unknown; index: number }[];
}

function inner(p: RestoreRemovedPayload): { op: Operation<unknown>; payload: unknown } | Sentence {
  const op = PUTS_BACK.get(p.call.type);
  if (!op)
    return say`The call must be addClip, addTrack or replaceClips, not ${quoted(p.call.type)}`;
  const parsed = op.schema.safeParse(p.call.payload);
  const issue = parsed.success ? undefined : parsed.error.issues[0];
  if (!parsed.success) return issue ? zodSays(issue) : say`The call has the wrong shape`;
  return { op, payload: parsed.data };
}

const asInner = (p: RestoreRemovedPayload) => inner(p) as Exclude<ReturnType<typeof inner>, string>;

/**
 * Internal (the undo of `removeClip`, `removeTrack` and `replaceClips` when they took the removed
 * clips' muted checks out, `clip-mutes.ts`): runs the call that puts the clips back, then puts the
 * project's `checks` member back exactly as it was. The inverse is that call's own inverse, which
 * takes the muted checks out again.
 */
export const restoreRemoved: Operation<RestoreRemovedPayload> = {
  type: "restoreRemoved",
  internal: true,
  schema: z.object({
    call: z.object({ type: z.string().min(1), payload: z.unknown() }),
    checks: z.array(
      z.object({
        name: z.literal("checks"),
        value: z.unknown().optional(),
        index: z.number().int().min(0),
      }),
    ),
  }) as z.ZodType<RestoreRemovedPayload>,

  validate(doc, p, ctx): Reason {
    const i = inner(p);
    if (typeof i === "string") return i;
    if (p.checks.some((m) => m.value !== undefined && !isObj(m.value)))
      return say`checks must be an object`;
    return i.op.validate(doc, i.payload, ctx);
  },

  apply(doc, p, ctx) {
    const { op, payload } = asInner(p);
    const put = op.apply(doc, payload, ctx);
    return applyMembers(put, [
      {
        target: "project",
        changes: p.checks.map((m) => ({
          ...m,
          value: m.value === undefined ? undefined : copyOf(m.value),
        })),
      },
    ]);
  },

  check(before, p, after, ctx) {
    const { op, payload } = asInner(p);
    return op.check?.(before, payload, after, ctx) ?? null;
  },

  invert(before, p, after) {
    const { op, payload } = asInner(p);
    return op.invert(before, payload, after);
  },
};
