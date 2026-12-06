import { p as props } from "@kinetic/engine";
import { z } from "zod";
import { applyMembers, type MemberChange, restoreMembersCall } from "./members.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";

export interface UpdateSettingsPayload {
  width?: number;
  height?: number;
  fps?: number;
  durationFrames?: number;
  background?: string;
}

const NAMES = ["width", "height", "fps", "durationFrames", "background"] as const;

/** The frame rates a project may have: whole numbers from `min` to `max`. */
export const FPS_RANGE = Object.freeze({ min: 1, max: 240 });

/** A whole number from `min` (to `max`), refused with `message` otherwise. */
const whole = (message: string, min: number, max = Number.MAX_SAFE_INTEGER) =>
  z
    .number({ error: message })
    .int({ error: message })
    .min(min, { error: message })
    .max(max, { error: message })
    .optional();

const colour = props.color().schema;

const changes = (p: UpdateSettingsPayload): MemberChange[] =>
  NAMES.filter((n) => p[n] !== undefined).map((name) => ({ name, value: p[name] }));

/**
 * Changes the video settings (#107): size, fps, duration and background, each only when given.
 * A duration that ends before a clip is allowed (a check flags the clip). The inverse puts the
 * old values back exactly (`restoreMembers`).
 */
export const updateSettings: Operation<UpdateSettingsPayload> = {
  type: "updateSettings",
  about: {
    summary:
      "Changes the project's size, frame rate, length or background. Clips keep their frames. Undo puts the old settings back.",
    whenToUse:
      "To change the project's size, frame rate, length or background. For other project options use setProjectPref.",
    verify: { kind: "project", why: "Every frame can change: render across the project." },
    fields: {
      width: "The frame width in pixels.",
      height: "The frame height in pixels.",
      fps: "Frames per second, a whole number from 1 to 240.",
      durationFrames: "The project's length in frames.",
      background: "The background colour, #RRGGBB.",
    },
    example: { durationFrames: 360 },
    refusals: [
      { when: "fps is not a whole number from 1 to 240", payload: { fps: 29.97 } },
      { when: "nothing to change is given", payload: {} },
    ],
  },
  schema: z.object({
    width: whole("width must be a whole number of pixels (1 or more)", 1),
    height: whole("height must be a whole number of pixels (1 or more)", 1),
    fps: whole(
      `fps must be a whole number from ${FPS_RANGE.min} to ${FPS_RANGE.max}`,
      FPS_RANGE.min,
      FPS_RANGE.max,
    ),
    durationFrames: whole("durationFrames must be a whole number of frames (1 or more)", 1),
    background: z
      .string({ error: "background must be a colour such as #000000" })
      .refine((v) => colour.safeParse(v).success, {
        error: "background must be a colour such as #000000",
      })
      .optional(),
  }) as z.ZodType<UpdateSettingsPayload>,

  validate(doc, p) {
    if (changes(p).length === 0) return `Give at least one setting to change (${NAMES.join(", ")})`;
    const s = doc.settings;
    if (typeof s !== "object" || s === null || Array.isArray(s))
      return "settings in project.json is not an object";
    return null;
  },

  apply(doc, p) {
    return applyMembers(doc, [{ target: "settings", changes: changes(p) }]);
  },

  check(before, _p, after, ctx) {
    return outsideClipsResultProblem(before, after, ctx);
  },

  invert(before, p) {
    return restoreMembersCall(before, [
      { target: "settings", names: changes(p).map((c) => c.name) },
    ]);
  },
};
