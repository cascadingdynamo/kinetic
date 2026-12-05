import type { Easing } from "@kinetic/engine";
import { z } from "zod";
import { frameField, idField, type Obj, takenIds } from "./clips.js";
import { freshId } from "./context.js";
import type { Operation } from "./types.js";
import {
  copyOf,
  easingProblem,
  keysOf,
  locateValue,
  pathField,
  restoreCall,
  staticValueProblem,
  type ValueAt,
  valueDef,
  valueResultProblem,
  writeValue,
} from "./values.js";

export interface SetKeyframePayload {
  clip: string;
  /** `["props", name]`, `["transform", key]` or `["modifiers", id, "props", name]`. */
  path: string[];
  /** The key to change, by id; absent: a new key. */
  key?: string;
  /** The key's frame (in project frames, like the clip's `from`). */
  frame: number;
  value: unknown;
  /** The easing of the segment leaving the key. Absent: a new key has none, a changed key keeps
      its own. null: none (linear). */
  easing?: Easing | null;
}

/**
 * Adds a key to an animated value, or changes one key's frame, value or easing. The keys stay in
 * frame order with one key per frame: a key on a frame that has one is refused (change that key
 * instead). A static value is made animated first (`setAnimated`). The inverse puts the whole
 * value back exactly (`restoreValue`).
 */
export const setKeyframe: Operation<SetKeyframePayload> = {
  type: "setKeyframe",
  schema: z.object({
    clip: idField,
    path: pathField,
    key: idField.optional(),
    frame: frameField("frame"),
    value: z.unknown(),
    easing: z.unknown().optional(),
  }) as z.ZodType<SetKeyframePayload>,

  validate(doc, p, ctx) {
    const v = locateValue(doc, p.clip, p.path);
    if (typeof v === "string") return v;
    const d = valueDef(doc, v, ctx);
    if (typeof d === "string") return d;
    const keys = keysOf(v);
    if (keys.length === 0) return `${v.label} is not animated. Animate it first (setAnimated).`;
    if (p.key !== undefined && !keys.some((k) => k.id === p.key))
      return `${v.label} has no key "${p.key}"`;
    const other = keys.find((k) => k.frame === p.frame && k.id !== p.key);
    if (other)
      return `${v.label} already has a key at frame ${p.frame} ("${String(other.id)}"): change that key instead`;
    return easingProblem(p.easing) ?? staticValueProblem(d.def, v.label, p.value);
  },

  apply(doc, p, ctx) {
    const v = locateValue(doc, p.clip, p.path) as ValueAt;
    const keys = keysOf(v);
    const value = copyOf(p.value);
    let key: Obj;
    const i = keys.findIndex((k) => k.id === p.key);
    if (p.key !== undefined && i >= 0) {
      key = { ...(keys[i] as Obj), frame: p.frame, value };
      if (p.easing === null) delete key.easing;
      else if (p.easing !== undefined) key.easing = copyOf(p.easing);
      keys.splice(i, 1);
    } else {
      key = { id: freshId(ctx, "k", takenIds(doc)), frame: p.frame, value };
      if (p.easing != null) key.easing = copyOf(p.easing);
    }
    keys.push(key);
    keys.sort((a, b) => Number(a.frame) - Number(b.frame));
    return writeValue(doc, v, { ...(v.value as Obj), keyframes: keys });
  },

  check(before, p, after, ctx) {
    return valueResultProblem(before, after, p.clip, ctx);
  },

  invert(before, p) {
    return restoreCall(before, p.clip, p.path);
  },
};
