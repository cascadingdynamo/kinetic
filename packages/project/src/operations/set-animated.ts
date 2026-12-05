import { type Animatable, resolveAnimatable } from "@kinetic/engine";
import { z } from "zod";
import { frameField, idField, isKeyed, takenIds } from "./clips.js";
import { freshId } from "./context.js";
import type { Operation } from "./types.js";
import {
  copyOf,
  interpOf,
  locateValue,
  pathField,
  restoreCall,
  type ValueAt,
  valueDef,
  valueResultProblem,
  writeValue,
} from "./values.js";

export interface SetAnimatedPayload {
  clip: string;
  /** `["props", name]`, `["transform", key]` or `["modifiers", id, "props", name]`. */
  path: string[];
  animated: boolean;
  /**
   * The playhead. Animated: where the single key goes, with the value as it is (its default when
   * the clip doesn't set it). Static: the value kept is the one the engine draws at this frame.
   */
  frame: number;
}

/**
 * Makes a value animated (one key at the playhead, holding the value it has) or static (the value
 * drawn at the playhead, so that frame looks the same). The inverse puts the whole value back
 * exactly (`restoreValue`).
 */
export const setAnimated: Operation<SetAnimatedPayload> = {
  type: "setAnimated",
  schema: z.object({
    clip: idField,
    path: pathField,
    animated: z.boolean(),
    frame: frameField("frame"),
  }) as z.ZodType<SetAnimatedPayload>,

  validate(doc, p, ctx) {
    const v = locateValue(doc, p.clip, p.path);
    if (typeof v === "string") return v;
    const d = valueDef(doc, v, ctx);
    if (typeof d === "string") return d;
    if (p.animated) {
      if (isKeyed(v.value)) return `${v.label} is already animated`;
      if (!d.def.animatable) return `${v.label} can't be animated`;
    } else if (!isKeyed(v.value)) return `${v.label} is not animated`;
    return null;
  },

  apply(doc, p, ctx) {
    const v = locateValue(doc, p.clip, p.path) as ValueAt;
    const d = valueDef(doc, v, ctx) as Exclude<ReturnType<typeof valueDef>, string>;
    if (p.animated) {
      const value = copyOf(v.has ? v.value : d.fallback);
      const id = freshId(ctx, "k", takenIds(doc));
      return writeValue(doc, v, { keyframes: [{ id, frame: p.frame, value }] });
    }
    const held = resolveAnimatable(v.value as Animatable<unknown>, p.frame, interpOf(d.def));
    return writeValue(doc, v, copyOf(held));
  },

  check(before, p, after, ctx) {
    return valueResultProblem(before, after, p.clip, ctx);
  },

  invert(before, p) {
    return restoreCall(before, p.clip, p.path);
  },
};
