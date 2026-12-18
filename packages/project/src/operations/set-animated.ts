import { type Animatable, resolveAnimatable, say } from "@kinetic/engine";
import { z } from "zod";
import { VALUE_PATH_ABOUT } from "./about.js";
import { frameField, idField, isKeyed, takenIds } from "./clips.js";
import { freshId } from "./context.js";
import { isReason } from "./refusal.js";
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
  about: {
    summary:
      "Makes a value keyframed (one key, at the frame given, with the value it has) or static again (the value drawn at that frame). Undo puts it back.",
    whenToUse:
      "To turn keyframing on for one value (it gets one key) or off again (it keeps one value). To change a key use setKeyframe; a static value, setProp.",
    verify: { kind: "frames", why: "Render the frames of the clip." },
    fields: {
      clip: "The id of the clip.",
      path: VALUE_PATH_ABOUT,
      animated: "true: make it keyframed; false: make it static.",
      frame:
        "The playhead, in project frames: where the single key goes, or which frame's value the static value keeps.",
    },
    example: { clip: "box", path: ["props", "fill"], animated: true, frame: 120 },
    refusals: [
      {
        when: "the prop can't be keyframed",
        payload: { clip: "title", path: ["props", "text"], animated: true, frame: 0 },
      },
      {
        when: "it is already keyframed",
        payload: { clip: "title", path: ["props", "size"], animated: true, frame: 0 },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    path: pathField,
    animated: z.boolean(),
    frame: frameField("frame"),
  }) as z.ZodType<SetAnimatedPayload>,

  validate(doc, p, ctx) {
    const v = locateValue(doc, p.clip, p.path);
    if (isReason(v)) return v;
    const d = valueDef(doc, v, ctx);
    if (typeof d === "string") return d;
    if (p.animated) {
      if (isKeyed(v.value))
        return say`${v.label} is already animated: change its keys with setKeyframe`;
      if (!d.def.animatable) return say`${v.label} can't be animated: set its value with setProp`;
    } else if (!isKeyed(v.value)) return say`${v.label} is not animated`;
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
