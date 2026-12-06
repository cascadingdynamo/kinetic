/**
 * A frame rate change keeps the timing in seconds (#107, owner 2026-12-06): every frame value of
 * project.json is rescaled to the new rate and rounded to whole frames (hard rule 1). Which values
 * hold frames comes from the schema's marks (frame-marks.ts), so a frame member added to the schema
 * with its mark is rescaled with no change here.
 *
 * The rounding rule: each frame POINT is rounded half up (`Math.floor(x + 0.5)`), and a clip's
 * length is the distance between its rounded start and its rounded end, never rounded on its own.
 * Rounding is monotonic, so clips that touched still touch, clips apart stay apart (or touch), and
 * none overlap. A clip whose start and end round to one frame, or two keys of one value that round
 * to one frame, refuse the change: the refusal names a rate that surely works, the old rate over
 * the shortest clip or key gap (at that rate each is 1 frame or more, and so at every rate above).
 * The project's length is a point from 0, at least 1 frame.
 */
import type { z } from "zod";
import { FRAME_MARKS } from "./frame-marks.js";
import type { Refusal } from "./operations/refusal.js";
import type { ProjectDoc } from "./operations/types.js";
import { projectSchema } from "./schema.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A zod schema's definition, as far as this walk reads it. */
interface Def {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  options?: z.ZodType[];
  valueType?: z.ZodType;
  discriminator?: string;
  values?: unknown[];
}
const defOf = (s: z.ZodType): Def => (s as unknown as { _zod: { def: Def } })._zod.def;

/** `s` without its optional and nullable wrappers. */
function bare(s: z.ZodType): z.ZodType {
  let at = s;
  for (let d = defOf(at); (d.type === "optional" || d.type === "nullable") && d.innerType; ) {
    at = d.innerType;
    d = defOf(at);
  }
  return at;
}
const markOf = (s: z.ZodType) => FRAME_MARKS.get(s) ?? FRAME_MARKS.get(bare(s));

const KEY_FRAME = "keyframes.*.frame";

/**
 * Every frame member of documents `schema` describes, as dotted paths (`*`: any list item or
 * record key), in the schema's order: what a frame rate change rescales.
 */
export function frameFields(schema: z.ZodType): string[] {
  const out: string[] = [];
  const walk = (s: z.ZodType, path: string[]) => {
    const mark = markOf(s);
    if (mark?.kind === "keyframed") {
      out.push([...path, "*", KEY_FRAME].join("."));
      return;
    }
    if (mark) {
      out.push(path.join("."));
      return;
    }
    const d = defOf(bare(s));
    if (d.type === "object" && d.shape)
      for (const [k, v] of Object.entries(d.shape)) walk(v, [...path, k]);
    else if (d.type === "array" && d.element) walk(d.element, [...path, "*"]);
    else if (d.type === "record" && d.valueType) walk(d.valueType, [...path, "*"]);
    else if (d.type === "union" && d.options) for (const o of d.options) walk(o, path);
  };
  walk(schema, []);
  return [...new Set(out)];
}

/** project.json's frame members (see `frameFields`). */
export const FRAME_FIELD_PATHS: readonly string[] = Object.freeze(frameFields(projectSchema));

/** Of a union, the option a value is: by its discriminator, else the first that accepts it. */
function optionFor(d: Def, value: unknown): z.ZodType | undefined {
  const options = d.options ?? [];
  if (d.discriminator && isObj(value)) {
    const key = d.discriminator;
    const hit = options.find((o) => {
      const lit = defOf(bare(o)).shape?.[key];
      return lit !== undefined && (defOf(lit).values ?? []).includes(value[key]);
    });
    if (hit) return hit;
  }
  return options.find((o) => o.safeParse(value).success);
}

/** What the walk found that would make the change wrong, and the spans it measured. */
interface Findings {
  /** The shortest clip length and key gap before (frames at the old rate). */
  shortest: number;
  collapsed?: { clip: string };
  collided?: { clip: string };
}

const roundHalfUp = (x: number) => Math.floor(x + 0.5);

/**
 * `doc` with every frame value rescaled from `fromFps` to `toFps` (the frame rate itself is left:
 * the caller sets it), or why not (a `Refusal` naming a rate that works).
 */
export function rescaleFrames(
  doc: ProjectDoc,
  fromFps: number,
  toFps: number,
  schema: z.ZodType = projectSchema,
): { doc: ProjectDoc } | { problem: Refusal } {
  const at = (f: number) => roundHalfUp((f * toFps) / fromFps);
  const found: Findings = { shortest: Number.POSITIVE_INFINITY };
  // the clip the walk is in: refusals name it
  let clip = "";

  const keyed = (v: unknown): unknown => {
    if (!isObj(v) || !Array.isArray(v.keyframes)) return v;
    const before = v.keyframes.map((k) =>
      isObj(k) && typeof k.frame === "number" ? k.frame : NaN,
    );
    const keys = v.keyframes.map((k) =>
      isObj(k) && typeof k.frame === "number" ? { ...k, frame: at(k.frame) } : k,
    );
    const now = keys.map((k) => (isObj(k) ? k.frame : NaN));
    for (let i = 1; i < before.length; i++) {
      const gap = Number(before[i]) - Number(before[i - 1]);
      if (gap > 0) found.shortest = Math.min(found.shortest, gap);
      if (gap > 0 && now[i] === now[i - 1]) found.collided ??= { clip };
    }
    return { ...v, keyframes: keys };
  };

  const walk = (value: unknown, s: z.ZodType): unknown => {
    if (value === undefined) return value;
    const mark = markOf(s);
    if (mark?.kind === "point") return typeof value === "number" ? at(value) : value;
    if (mark?.kind === "keyframed")
      return isObj(value)
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, keyed(v)]))
        : value;
    const d = defOf(bare(s));
    if (d.type === "array" && d.element && Array.isArray(value))
      return value.map((v) => walk(v, d.element as z.ZodType));
    if (d.type === "record" && d.valueType && isObj(value))
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, walk(v, d.valueType as z.ZodType)]),
      );
    if (d.type === "union") {
      const o = optionFor(d, value);
      return o ? walk(value, o) : value;
    }
    if (d.type !== "object" || !d.shape || !isObj(value)) return value;
    const shape = d.shape;
    const outer = clip;
    if (typeof value.id === "string" && "duration" in shape) clip = value.id;
    const out: Obj = { ...value };
    for (const [k, v] of Object.entries(shape)) {
      if (!(k in value)) continue;
      const m = markOf(v);
      if (m?.kind === "span") {
        const start = value[m.start];
        const len = value[k];
        if (typeof start !== "number" || typeof len !== "number") continue;
        out[k] = at(start + len) - at(start);
        found.shortest = Math.min(found.shortest, len);
        if (out[k] === 0 && len > 0) found.collapsed ??= { clip };
      } else out[k] = walk(value[k], v);
    }
    clip = outer;
    return out;
  };

  const next = walk(doc, schema) as ProjectDoc;
  // the project's length: a point from 0, at least 1 frame
  if (isObj(next.settings) && next.settings.durationFrames === 0)
    next.settings = { ...next.settings, durationFrames: 1 };
  const works = Math.min(fromFps, Math.ceil(fromFps / found.shortest));
  const accepted = { type: "updateSettings", payload: { fps: works } };
  if (found.collapsed)
    return {
      problem: {
        code: "updateSettings.clipTooShort",
        message: `At ${toFps} fps clip "${found.collapsed.clip}" would be 0 frames long. Use ${works} fps or more, or lengthen the clip first.`,
        field: "fps",
        accepted,
      },
    };
  if (found.collided)
    return {
      problem: {
        code: "updateSettings.keysCollide",
        message: `At ${toFps} fps two keys of clip "${found.collided.clip}" would be on the same frame. Use ${works} fps or more, or move the keys apart first.`,
        field: "fps",
        accepted,
      },
    };
  return { doc: next };
}
