import { say } from "@kinetic/engine";
import { z } from "zod";
import { VALUE_PATH_ABOUT } from "./about.js";
import { idField, type Obj } from "./clips.js";
import { isReason } from "./refusal.js";
import type { Operation } from "./types.js";
import {
  keysOf,
  locateValue,
  noKey,
  pathField,
  restoreCall,
  type ValueAt,
  valueResultProblem,
  writeValue,
} from "./values.js";

export interface RemoveKeyframePayload {
  clip: string;
  /** `["props", name]`, `["transform", key]` or `["modifiers", id, "props", name]`. */
  path: string[];
  /** The key to take out, by id. */
  key: string;
}

/**
 * Takes one key out of an animated value. The last key is refused: the value is made static
 * instead (`setAnimated`). Needs no component table (it only takes a key out). The inverse puts
 * the whole value back exactly (`restoreValue`).
 */
export const removeKeyframe: Operation<RemoveKeyframePayload> = {
  type: "removeKeyframe",
  about: {
    summary: "Removes one key of a keyframed value. Undo puts it back.",
    whenToUse:
      "To remove one key of a keyframed value. To remove every key and keep one value use setAnimated with animated false.",
    verify: { kind: "frames", why: "Render the frames of the clip around the key." },
    fields: {
      clip: "The id of the clip.",
      path: VALUE_PATH_ABOUT,
      key: "The id of the key to remove.",
    },
    example: { clip: "title", path: ["props", "size"], key: "k_out" },
    refusals: [
      {
        when: "the value has no key with that id",
        payload: { clip: "title", path: ["props", "size"], key: "nope" },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    path: pathField,
    key: idField,
  }) as z.ZodType<RemoveKeyframePayload>,

  validate(doc, p) {
    const v = locateValue(doc, p.clip, p.path);
    if (isReason(v)) return v;
    const keys = keysOf(v);
    if (keys.length === 0) return say`${v.label} is not animated`;
    if (!keys.some((k) => k.id === p.key)) return noKey(v.label, p.key, keys);
    if (keys.length === 1)
      return say`That is the only key of ${v.label}. Make the value static instead (setAnimated with animated false).`;
    return null;
  },

  apply(doc, p) {
    const v = locateValue(doc, p.clip, p.path) as ValueAt;
    const keys = keysOf(v).filter((k) => k.id !== p.key);
    return writeValue(doc, v, { ...(v.value as Obj), keyframes: keys });
  },

  check(before, p, after, ctx) {
    return valueResultProblem(before, after, p.clip, ctx);
  },

  invert(before, p) {
    return restoreCall(before, p.clip, p.path);
  },
};
