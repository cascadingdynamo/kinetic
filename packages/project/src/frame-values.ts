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
 * A length counted from 0 (a set project length) is rounded as a point and kept at least 1 frame.
 *
 * Where a clip's content starts (`from - offset`) and ends (`contentLength` later) are points too,
 * and `offset` and `contentLength` are the distances between them. The pieces of a split clip share
 * both points, so they still draw and play every frame the whole clip does (ADR 0014), but for one
 * case: a split puts a key at the cut of a linear number, that key's frame is rounded too, and the
 * values around it can then differ a little from the whole clip's.
 *
 * A component's or modifier's own props that count frames (#269) are rescaled too, when the prop
 * tables are given: a prop whose metadata unit is "frames" (`p.int({ unit: "frames" })`), its
 * keyed values included. Each value is a point from the clip's start, rounded half up. A value
 * outside its prop's range refuses the change, naming the clip, prop and a rate that fits (#276).
 * A prop the clip leaves out gets its default, rescaled, written into the clip, so its timing
 * holds too. A number with another unit, or none,
 * is left as it is: Kinetic can't know it counts frames. Only a clip's top-level props and its
 * modifiers' are read; a component whose props aren't known (they failed to compile) is left.
 */
import {
  type ModifierRegistry,
  named,
  type PropDef,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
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

/**
 * Where props that may count frames sit (#269): a clip's own props and its modifiers' props, the
 * ones `rescaleFrames` reads with the prop tables. Whether one does depends on its unit, which
 * only the prop tables know, so a reach over every frame value takes them all.
 */
export const FRAME_PROP_PATHS: readonly string[] = Object.freeze([
  "tracks.*.clips.*.props.*",
  "tracks.*.clips.*.modifiers.*.props.*",
]);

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
  collapsed?: { clip: Sentence };
  collided?: { clip: Sentence };
  outside?: FrameLimit & { clip: Sentence };
}

interface FrameLimit {
  prop: string;
  was: number;
  need: number;
  bound: number;
  below: boolean;
  fromDefault: boolean;
}

type ReportLimit = (limit: FrameLimit) => void;

/** The frame a frame point at `fromFps` lands on at `toFps`: the one rounding rule (above), also
    for what a window keeps in frames beside the project (the play range, the playhead). */
export const rescaleFrame = (frame: number, fromFps: number, toFps: number): number =>
  Math.floor((frame * toFps) / fromFps + 0.5);

/** A clip as a refusal people read names it: by its name, else by what it is and where it
    starts (never by its id). */
function clipWords(c: Obj): Sentence {
  if (typeof c.name === "string" && c.name !== "") return say`the clip ${quoted(c.name)}`;
  const what = typeof c.component === "string" ? named(c.component) : "sound";
  return say`the ${what} clip at frame ${typeof c.from === "number" ? c.from : quoted(c.from)}`;
}

/** The prop definitions a frame rate change reads to find props that count frames (#269). */
export interface PropTables {
  /** The props each component declares; null when they aren't known (a failed compile). */
  components: ReadonlyMap<string, { props: Record<string, PropDef> }> | null;
  modifiers: ModifierRegistry;
}

/** Whether a prop counts frames: a number whose metadata unit is "frames". */
export const countsFrames = (d: PropDef) =>
  (d.kind === "int" || d.kind === "number") && d.meta.unit === "frames";

/**
 * `props` with each prop that counts frames rescaled by `at` and checked against its range, keyed values
 * too; a left-out one gets its rescaled default when that differs. `props` itself when nothing
 * changes.
 */
function scaledProps(
  props: Obj,
  defs: Record<string, PropDef>,
  at: (f: number) => number,
  past: ReportLimit,
): Obj {
  let out: Obj | undefined;
  for (const [name, d] of Object.entries(defs)) {
    if (!countsFrames(d)) continue;
    const v = props[name];
    const fit = (was: unknown) => {
      if (typeof was !== "number" || !Number.isFinite(was)) return was;
      const need = at(was);
      const { min, max } = d.meta;
      const below = min !== undefined && need < min;
      const bound = below ? min : max !== undefined && need > max ? max : undefined;
      if (bound !== undefined)
        past({ prop: name, was, need, bound, below, fromDefault: v === undefined });
      return need;
    };
    let next: unknown;
    if (v === undefined) {
      next = fit(d.default);
      if (next === d.default) continue;
    } else if (isObj(v) && Array.isArray(v.keyframes))
      next = {
        ...v,
        keyframes: v.keyframes.map((k) =>
          isObj(k) && "value" in k ? { ...k, value: fit(k.value) } : k,
        ),
      };
    else next = fit(v);
    if (next === undefined || next === v) continue;
    out ??= { ...props };
    out[name] = next;
  }
  return out ?? props;
}

/** `doc` with the props that count frames of every clip and its modifiers rescaled (#269). */
function rescaleProps(
  doc: ProjectDoc,
  at: (f: number) => number,
  tables: PropTables,
  past: (clip: Sentence) => ReportLimit,
): ProjectDoc {
  if (!Array.isArray(doc.tracks)) return doc;
  const clip = (c: unknown): unknown => {
    if (!isObj(c) || typeof c.component !== "string") return c;
    const out: Obj = { ...c };
    const defs = tables.components?.get(c.component)?.props;
    // a refusal names the clip as it was (its start before the rescale)
    const pastHere = past(clipWords(c));
    if (defs && isObj(c.props)) out.props = scaledProps(c.props, defs, at, pastHere);
    if (Array.isArray(c.modifiers))
      out.modifiers = c.modifiers.map((m) => {
        const md =
          isObj(m) && typeof m.type === "string" ? tables.modifiers.get(m.type) : undefined;
        if (!md || !isObj(m)) return m;
        const had = isObj(m.props) ? m.props : {};
        const now = scaledProps(had, md.props, at, pastHere);
        return now === had ? m : { ...m, props: now };
      });
    return out;
  };
  return {
    ...doc,
    tracks: doc.tracks.map((t) =>
      isObj(t) && Array.isArray(t.clips) ? { ...t, clips: t.clips.map(clip) } : t,
    ),
  };
}

/**
 * `doc` with every frame value rescaled from `fromFps` to `toFps` (the frame rate itself is left:
 * the caller sets it), or why not (a `Refusal` naming a rate that works).
 */
export function rescaleFrames(
  doc: ProjectDoc,
  fromFps: number,
  toFps: number,
  schema: z.ZodType = projectSchema,
  tables?: PropTables,
): { doc: ProjectDoc } | { problem: Refusal } {
  const atRate = (fps: number) => (f: number) => rescaleFrame(f, fromFps, fps);
  const at = atRate(toFps);
  const found: Findings = { shortest: Number.POSITIVE_INFINITY };
  // the clip the walk is in: refusals name it
  let clip = say``;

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
    if (mark?.kind === "length") return typeof value === "number" ? Math.max(1, at(value)) : value;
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
    if (typeof value.id === "string" && "duration" in shape) clip = clipWords(value);
    const out: Obj = { ...value };
    for (const [k, v] of Object.entries(shape)) {
      if (!(k in value)) continue;
      const m = markOf(v);
      if (m?.kind === "skip" || m?.kind === "content") {
        const start = value[m.start];
        const n = value[k];
        if (typeof start !== "number" || typeof n !== "number") continue;
        const skip = m.kind === "skip" ? n : value[m.skip];
        const skipped = typeof skip === "number" ? skip : 0;
        const origin = at(start - skipped);
        out[k] =
          m.kind === "skip" ? at(start) - origin : Math.max(1, at(start - skipped + n) - origin);
        continue;
      }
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

  // The half-frame threshold is inclusive for a minimum and exclusive for a maximum.
  // A negative offset crosses those thresholds in the opposite direction.
  let fits = toFps;
  const past =
    (where: Sentence): ReportLimit =>
    (limit) => {
      found.outside ??= { clip: where, ...limit };
      const { was, below, bound } = limit;
      if (was === 0) {
        fits = fromFps;
        return;
      }
      const edge = (below ? Math.ceil(bound) : Math.floor(bound) + 1) - 0.5;
      const rate = (edge * fromFps) / was;
      if (toFps < fromFps) fits = Math.max(fits, below ? Math.ceil(rate) : Math.floor(rate) + 1);
      else fits = Math.min(fits, below ? Math.floor(rate) : Math.ceil(rate) - 1);
    };
  // Name the clip at its original start, before the walk moves it.
  const props = tables ? rescaleProps(doc, at, tables, past) : doc;
  const next = walk(props, schema) as ProjectDoc;
  if (!found.collapsed && !found.collided && !found.outside) return { doc: next };
  const shortestRate = Math.min(fromFps, Math.ceil(fromFps / found.shortest));
  let works = found.outside
    ? toFps < fromFps
      ? Math.min(fromFps, Math.max(shortestRate, fits))
      : Math.max(fromFps, fits)
    : shortestRate;
  // The shortest gap already covers spans and keys. Check all props at the proposed rate:
  // a fractional default can cross another limit, and the calculated half-frame edge
  // can round differently in floating point. Try one step inward, then keep the old rate.
  if (tables && works !== fromFps) {
    const fitsProps = (fps: number) => {
      let valid = true;
      rescaleProps(doc, atRate(fps), tables, () => () => {
        valid = false;
      });
      return valid;
    };
    if (!fitsProps(works)) {
      works += Math.sign(fromFps - works);
      if (works !== fromFps && !fitsProps(works)) works = fromFps;
    }
  }
  const accepted = { type: "updateSettings", payload: { fps: works } };
  if (found.collapsed)
    return {
      problem: {
        code: "updateSettings.clipTooShort",
        message: say`At ${toFps} fps ${found.collapsed.clip} would be 0 frames long. Use ${works} fps or more, or lengthen the clip first.`,
        field: "fps",
        accepted,
      },
    };
  if (found.collided)
    return {
      problem: {
        code: "updateSettings.keysCollide",
        message: say`At ${toFps} fps two keys of ${found.collided.clip} would be on the same frame. Use ${works} fps or more, or move the keys apart first.`,
        field: "fps",
        accepted,
      },
    };
  if (found.outside) {
    const { clip: where, prop, need, bound, below, fromDefault } = found.outside;
    const subject = fromDefault ? say`the default value of ${named(prop)}` : named(prop);
    const limit = below ? "below its minimum" : "past its maximum";
    const advice =
      works === fromFps
        ? say`Keep ${fromFps} fps`
        : say`Use ${works} fps or ${toFps < fromFps ? "more" : "less"}`;
    const edit = fromDefault ? "" : say`, or ${below ? "raise" : "lower"} ${named(prop)} first`;
    return {
      problem: {
        code: below ? "updateSettings.propBelowMin" : "updateSettings.propPastMax",
        message: say`At ${toFps} fps ${subject} of ${where} would need ${need} ${need === 1 ? "frame" : "frames"}, ${limit} of ${bound}. ${advice}${edit}.`,
        field: "fps",
        accepted,
      },
    };
  }
  return { doc: next };
}
