import { z } from "zod";
import { isPlainJson } from "../plain-json.js";
import { idField } from "./clips.js";
import type { Operation } from "./types.js";
import {
  copyOf,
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
 * place among its neighbours, or takes it out. It checks no prop definition, so an undo still
 * works without a component table. The inverse puts back what it replaced.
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
    if (typeof v === "string") return v;
    if (p.container === false && p.path[0] !== "transform")
      return "container: false is only for a transform value";
    if (p.value !== undefined && !isPlainJson(p.value)) return "The value is not plain JSON";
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
