import { FIT_TO_CLIPS, joined, type LengthSetting, named, p as props, say } from "@kinetic/engine";
import { z } from "zod";
import { rescaleFrames } from "../frame-values.js";
import { projectSchema } from "../schema.js";
import { registryOf } from "./clips.js";
import type { OperationContext } from "./context.js";
import { applyMembers, type MemberChange, restoreMembersCall } from "./members.js";
import { restoreTimingCall } from "./restore-timing.js";
import { documentResultProblem, outsideClipsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface UpdateSettingsPayload {
  width?: number;
  height?: number;
  fps?: number;
  /** A set length in frames, or "fit" (Match length to final clip). */
  durationFrames?: LengthSetting;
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

/** The frame rate `doc` has now, when `p` changes it to another (the frame values follow). */
function rateChange(doc: ProjectDoc, p: UpdateSettingsPayload): number | undefined {
  const s = doc.settings as { fps?: unknown } | undefined;
  const now = s?.fps;
  return p.fps !== undefined && typeof now === "number" && now > 0 && now !== p.fps
    ? now
    : undefined;
}

/** `doc` with every frame value rescaled for `p`'s frame rate (none without a rate change), the
    props that count frames included (#269: found in the context's prop tables). */
function rescaled(doc: ProjectDoc, p: UpdateSettingsPayload, ctx: OperationContext) {
  const from = rateChange(doc, p);
  if (from === undefined || p.fps === undefined) return { doc };
  const tables = { components: registryOf(ctx), modifiers: ctx.modifiers };
  return rescaleFrames(doc, from, p.fps, projectSchema, tables);
}

/**
 * Changes the video settings (#107): size, fps, duration and background, each only when given.
 * The duration is a set length or "fit" (#273: it matches the final clip, so it follows the clips
 * and a new frame rate leaves it "fit"). A set length that ends before a clip is allowed (a check
 * flags the clip). A new frame rate keeps
 * the timing in seconds: every frame value is rescaled (`rescaleFrames`: each start and end
 * rounded half up, so no clips overlap; refused when a clip would be 0 frames long, two keys
 * would meet or a prop counted in frames would fall outside its range, naming a rate that works), and a length given with it is kept as given. The inverse
 * puts the old values back exactly (`restoreMembers`, or `restoreTiming` after a rescale). A
 * locked track's clips are rescaled too (`rescalesTiming`): their time in seconds stays the same.
 * So are the props that count frames (#269, `rescaleFrames`' prop tables, from the context).
 */
export const updateSettings: Operation<UpdateSettingsPayload> = {
  type: "updateSettings",
  rescalesTiming: true,
  about: {
    summary:
      "Changes the project's size, frame rate, length or background. A new frame rate keeps the timing: every clip (a locked track's too), offset, key, the length and each component or modifier prop whose unit is frames are rescaled to whole frames (each start and end rounded half up, so no clips overlap). Undo puts the old settings and frames back.",
    whenToUse:
      "To change the project's size, frame rate, length or background. For other project options use setProjectPref.",
    verify: { kind: "project", why: "Every frame can change: render across the project." },
    fields: {
      width: "The frame width in pixels.",
      height: "The frame height in pixels.",
      fps: 'Frames per second, a whole number from 1 to 240. Every frame value is rescaled so the timing stays the same, props whose unit is "frames" included.',
      durationFrames:
        'The project\'s length: a whole number of frames (1 or more), or "fit" to end where the latest clip ends on any track (it follows the clips; an empty project is 0 frames long).',
      background: "The background colour, #RRGGBB.",
    },
    example: { durationFrames: 360 },
    refusals: [
      { when: "fps is not a whole number from 1 to 240", payload: { fps: 29.97 } },
      { when: "nothing to change is given", payload: {} },
      {
        when: "the new frame rate would make a clip 0 frames long, put two keys of one value on one frame, or push a prop counted in frames outside its range (the refusal names a rate that works)",
        payload: { fps: 1 },
      },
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
    durationFrames: z
      .union([z.literal(FIT_TO_CLIPS), z.number().int().min(1)], {
        error: 'durationFrames must be a whole number of frames (1 or more) or "fit"',
      })
      .optional(),
    background: z
      .string({ error: "background must be a colour such as #000000" })
      .refine((v) => colour.safeParse(v).success, {
        error: "background must be a colour such as #000000",
      })
      .optional(),
  }) as z.ZodType<UpdateSettingsPayload>,

  validate(doc, p, ctx) {
    if (changes(p).length === 0)
      return say`Give at least one setting to change (${joined(NAMES.map(named), ", ")})`;
    const s = doc.settings;
    if (typeof s !== "object" || s === null || Array.isArray(s))
      return say`settings in project.json is not an object`;
    const r = rescaled(doc, p, ctx);
    return "problem" in r ? r.problem : null;
  },

  apply(doc, p, ctx) {
    const r = rescaled(doc, p, ctx);
    if ("problem" in r) throw new Error(r.problem.message);
    return applyMembers(r.doc, [{ target: "settings", changes: changes(p) }]);
  },

  check(before, p, after, ctx) {
    return rateChange(before, p) === undefined
      ? outsideClipsResultProblem(before, after, ctx)
      : documentResultProblem(before, after, ctx);
  },

  invert(before, p, after) {
    // a rescale is put back value by value, so a later change to another value stays (r3 C1)
    if (rateChange(before, p) !== undefined) return restoreTimingCall(before, after);
    return restoreMembersCall(before, [
      { target: "settings", names: changes(p).map((c) => c.name) },
    ]);
  },
};
