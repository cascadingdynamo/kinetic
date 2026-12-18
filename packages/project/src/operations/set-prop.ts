import { say } from "@kinetic/engine";
import { z } from "zod";
import { VALUE_PATH_ABOUT } from "./about.js";
import { idField, isKeyed } from "./clips.js";
import { isReason } from "./refusal.js";
import type { Operation } from "./types.js";
import {
  copyOf,
  locateValue,
  pathField,
  restoreCall,
  staticValueProblem,
  type ValueAt,
  valueDef,
  valueResultProblem,
  writeValue,
} from "./values.js";

export interface SetPropPayload {
  clip: string;
  /** `["props", name]`, `["transform", key]` or `["modifiers", id, "props", name]`. */
  path: string[];
  /** The static value. */
  value: unknown;
}

/**
 * Sets one static value of a clip: a component prop, a transform value or a modifier prop. Only
 * a prop the component (or modifier) declares, with a value its schema accepts (spec §13: the
 * refusal says to add the prop to the component first). A project component's prop needs the
 * component table; without one it is refused with the reason. An animated value is changed
 * through its keys (`setKeyframe`), or made static first (`setAnimated`). The inverse puts the
 * old value back exactly (`restoreValue`).
 */
export const setProp: Operation<SetPropPayload> = {
  type: "setProp",
  about: {
    summary:
      "Sets the static value of a prop, a transform key or a modifier prop of a clip. A keyframed value is changed with setKeyframe instead. Undo puts the old value back.",
    whenToUse:
      "To set a value that doesn't change over time. For a keyframed value use setKeyframe (change the key at the frame, or add one there, as the Inspector does); to switch between the two use setAnimated.",
    verify: { kind: "frames", why: "Render the frames of the clip." },
    fields: {
      clip: "The id of the clip.",
      path: VALUE_PATH_ABOUT,
      value:
        "The new value, of the prop's kind (a number, text, #RRGGBB colour, option, asset id, …; learn `component:<name>` for a built-in component's).",
    },
    example: { clip: "box", path: ["props", "fill"], value: "#00ff88" },
    refusals: [
      {
        when: "the value is keyframed",
        payload: { clip: "title", path: ["props", "size"], value: 50 },
      },
      {
        when: "the value is not of the prop's kind",
        payload: { clip: "box", path: ["props", "fill"], value: "red" },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    path: pathField,
    value: z.unknown(),
  }) as z.ZodType<SetPropPayload>,

  validate(doc, p, ctx) {
    const v = locateValue(doc, p.clip, p.path);
    if (isReason(v)) return v;
    const d = valueDef(doc, v, ctx);
    if (typeof d === "string") return d;
    if (isKeyed(p.value))
      return say`setProp sets a static value; the keys of ${v.label} go through setKeyframe`;
    if (isKeyed(v.value))
      return say`${v.label} is animated: change its keys with setKeyframe, or make it static with setAnimated first`;
    return staticValueProblem(d.def, v.label, p.value);
  },

  apply(doc, p) {
    const v = locateValue(doc, p.clip, p.path) as ValueAt;
    return writeValue(doc, v, copyOf(p.value));
  },

  check(before, p, after, ctx) {
    return valueResultProblem(before, after, p.clip, ctx);
  },

  invert(before, p) {
    return restoreCall(before, p.clip, p.path);
  },
};
