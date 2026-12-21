import { say } from "@kinetic/engine";
import { z } from "zod";
import { isWritableJson } from "../plain-json.js";
import { idField } from "./clips.js";
import { isReason } from "./refusal.js";
import type { Operation } from "./types.js";
import {
  copyOf,
  indexBesideProblem,
  locateValue,
  pathField,
  restoreCall,
  type ValueAt,
  valueResultProblem,
  writeValue,
} from "./values.js";

export interface RestoreValuePayload {
  clip: string;
  /** `["props", name]`, `["transform", key]` or `["modifiers", id, "props", name]`. */
  path: string[];
  /** The value to put back; absent: the clip had none (its default applied). */
  value?: unknown;
  /** Its place among the values beside it. */
  index: number;
  /** false: the clip had no transform; taking out its last value takes the transform out too. */
  container?: false;
}

/**
 * Internal (the undo of every value operation): puts one value back exactly as it was, at its
 * place among its neighbours, or takes it out. Putting a value back, it refuses an index past the
 * values beside it. It checks no name or value against the definition: the undo must work
 * without a component table, and after the component dropped the prop (an undo, then its redo,
 * of a value whose prop is gone puts back what the file held; the checks flag the unknown prop).
 * The firm "declared props only" rule is setProp's, for every caller outside the history. The
 * inverse puts back what it replaced.
 */
export const restoreValue: Operation<RestoreValuePayload> = {
  type: "restoreValue",
  internal: true,
  schema: z.object({
    clip: idField,
    path: pathField,
    value: z.unknown().optional(),
    index: z.number().int().min(0),
    container: z.literal(false).optional(),
  }) as z.ZodType<RestoreValuePayload>,

  validate(doc, p) {
    const v = locateValue(doc, p.clip, p.path);
    if (isReason(v)) return v;
    // taking a value out doesn't use the index
    if (p.value !== undefined) {
      const index = indexBesideProblem(v, p.index);
      if (index) return index;
    }
    if (p.container === false && p.path[0] !== "transform")
      return say`container: false is only for a transform value`;
    if (p.value !== undefined && !isWritableJson(p.value)) return say`The value is not plain JSON`;
    return null;
  },

  apply(doc, p) {
    const v = locateValue(doc, p.clip, p.path) as ValueAt;
    const next = p.value === undefined ? undefined : copyOf(p.value);
    return writeValue(doc, v, next, { index: p.index, dropEmpty: p.container === false });
  },

  check(before, p, after, ctx) {
    return valueResultProblem(before, after, p.clip, ctx);
  },

  invert(before, p) {
    return restoreCall(before, p.clip, p.path);
  },
};
