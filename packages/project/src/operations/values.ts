/**
 * Shared parts of the value operations (spec §4.1: setProp, setKeyframe, removeKeyframe,
 * setAnimated and their undo, restoreValue): finding a value by its path in a clip, the prop
 * definition that says what it may hold, and writing it back with every other object shared.
 *
 * A path is `["props", name]` (a component prop), `["transform", key]` or
 * `["modifiers", id, "props", name]` (a modifier's prop). Component props are looked up in the
 * built-ins first, then in the context's component table; modifier props in the context's
 * modifier registry; transform values are numbers.
 */
import {
  BUILTIN_COMPONENTS,
  copyJson,
  defaultTransform,
  easingSchema,
  joined,
  named,
  PROP_KIND_TRAITS,
  type PropDef,
  p,
  type Quoted,
  quoted,
  type Sentence,
  say,
  TRANSFORM_KEYS,
  type TransformKey,
  zodSays,
} from "@kinetic/engine";
import { z } from "zod";
import { isWritableJson } from "../plain-json.js";
import {
  type ClipAt,
  clipResultProblem,
  findClip,
  isKeyed,
  isObj,
  noClip,
  type Obj,
  type Place,
  withClips,
} from "./clips.js";
import type { OperationContext } from "./context.js";
import { closest, notFound, type Reason, type Refusal } from "./refusal.js";
import type { OperationCall, ProjectDoc } from "./types.js";

const PATH_SHAPE =
  'path must be ["props", name], ["transform", key] or ["modifiers", id, "props", name]';

function isValuePath(path: readonly string[]): boolean {
  if (path.length === 2) return path[0] === "props" || path[0] === "transform";
  return path.length === 4 && path[0] === "modifiers" && path[2] === "props";
}

/** Names a path may not hold: they reach an object's prototype, never a value of the file. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** A value's path in a payload (no reserved name anywhere in it, so every value op refuses one). */
export const pathField = z
  .array(z.string().min(1, { error: PATH_SHAPE }), { error: PATH_SHAPE })
  .refine(isValuePath, { error: PATH_SHAPE })
  .superRefine((path, c) => {
    const bad = path.find((s) => RESERVED_NAMES.has(s));
    if (bad !== undefined)
      c.addIssue({ code: "custom", message: `${quoted(bad)} can't be a name in a value's path` });
  });

/** Where a value is: its clip, the object that holds it (absent: a clip without a transform). */
export interface ValueAt {
  at: ClipAt;
  path: string[];
  /** The value's name in messages: `"size"`, `"transform.x"`, `"Shadow.blur"`. */
  label: Quoted;
  container: Obj | undefined;
  name: string;
  /** Whether the container has it (else the default applies). */
  has: boolean;
  value: unknown;
  /** For a modifier prop: the modifier. */
  modifier?: Obj;
}

/** Where a value lives in its clip: the object that holds it, its name in messages, its modifier. */
interface ValueHome {
  container: Obj | undefined;
  label: Quoted;
  modifier?: Obj;
}

/**
 * The home of the value at `path` in `clip` (a clip of a track of kind `trackKind`), or why the
 * path names no value of it: the one value-path rule, shared by `locateValue` and
 * `valuePathProblem`.
 */
function valueHome(clip: Obj, trackKind: unknown, path: readonly string[]): ValueHome | Sentence {
  const clipId = String(clip.id);
  if (trackKind !== "visual")
    return say`Clip ${quoted(clipId)} is an audio clip: it has no props, transform or modifiers`;
  if (!isValuePath(path)) return say`The ${PATH_SHAPE}`;
  const reserved = path.find((s) => RESERVED_NAMES.has(s));
  if (reserved !== undefined) return say`${quoted(reserved)} can't be a name in a value's path`;
  const name = path[path.length - 1] as string;
  if (path[0] === "props") {
    if (!isObj(clip.props)) return say`Clip ${quoted(clipId)} has no props object`;
    return { container: clip.props, label: quoted(name) };
  }
  if (path[0] === "transform") {
    if (!(TRANSFORM_KEYS as readonly string[]).includes(name))
      return say`${quoted(name)} is not a transform value (${joined(TRANSFORM_KEYS.map(named), ", ")})`;
    if (clip.transform !== undefined && !isObj(clip.transform))
      return say`Clip ${quoted(clipId)} has a transform that is not an object`;
    return { container: clip.transform as Obj | undefined, label: quoted(`transform.${name}`) };
  }
  const id = path[1];
  const mods = Array.isArray(clip.modifiers) ? clip.modifiers : [];
  const modifier = mods.find((m): m is Obj => isObj(m) && m.id === id);
  if (!modifier) return say`Clip ${quoted(clipId)} has no modifier ${quoted(id)}`;
  if (!isObj(modifier.props)) return say`Modifier ${quoted(id)} has no props object`;
  return { container: modifier.props, label: quoted(`${String(modifier.type)}.${name}`), modifier };
}

/**
 * Why `path` names no value of `clip` (a clip of a track of kind `trackKind`), or null when it
 * names one, set or at its default: the value operations' own rule (a reserved name, an audio
 * clip, a transform that is not an object and a missing modifier are refused alike), for readers
 * outside the operations such as the page's selection.
 */
export function valuePathProblem(
  clip: Readonly<Record<string, unknown>>,
  trackKind: unknown,
  path: readonly string[],
): Sentence | null {
  const home = valueHome(clip as Obj, trackKind, path);
  return typeof home === "string" ? home : null;
}

/** Finds the value at `path` in the clip, or the reason it can't be changed. */
export function locateValue(
  doc: ProjectDoc,
  clipId: string,
  path: string[],
): ValueAt | Sentence | Refusal {
  const at = findClip(doc, clipId);
  if (!at) return noClip(doc, clipId);
  const home = valueHome(at.clip, at.track.kind, path);
  if (typeof home === "string") return home;
  const { container, label, modifier } = home;
  const name = path[path.length - 1] as string;
  const has = container !== undefined && Object.hasOwn(container, name);
  return {
    at,
    path,
    label,
    container,
    name,
    has,
    value: has ? container?.[name] : undefined,
    ...(modifier ? { modifier } : {}),
  };
}

const TRANSFORM_DEF = p.number();

type DefLookup =
  | { def: PropDef; fallback: unknown }
  /** Kinetic can't see the definition (no table, an unknown component or modifier type). */
  | { unknown: Sentence }
  /** The definition is known and doesn't declare the name. */
  | { undeclared: Sentence };

/** The props there are, those closest to `wanted` when there are many. */
const propsOf = (defs: Record<string, PropDef>, wanted: string): Sentence => {
  const names = [...closest(Object.keys(defs), wanted)].map(quoted);
  return say`Props: ${names.length > 0 ? joined(names, ", ") : "none"}.`;
};

/** What `lookupDef` reads of a value: where it is, and its clip and modifier. */
type DefQuery = Pick<ValueAt, "path" | "name" | "modifier"> & { at: { clip: Obj } };

function lookupDef(doc: ProjectDoc, v: DefQuery, ctx: OperationContext): DefLookup {
  if (v.path[0] === "transform") {
    const s = isObj(doc.settings) ? doc.settings : {};
    const t = defaultTransform(Number(s.width), Number(s.height));
    return { def: TRANSFORM_DEF, fallback: t[v.name as TransformKey] };
  }
  if (v.modifier) {
    const type = String(v.modifier.type);
    const md = ctx.modifiers.get(type);
    if (!md) return { unknown: say`Kinetic doesn't know the modifier ${quoted(type)}` };
    if (!Object.hasOwn(md.props, v.name))
      return {
        undeclared: say`Modifier ${quoted(type)} has no prop ${quoted(v.name)}. ${propsOf(md.props, v.name)}`,
      };
    const def = md.props[v.name] as PropDef;
    return { def, fallback: def.default };
  }
  const component = String(v.at.clip.component);
  // a built-in wins over a project component of the same name, as in main's checks
  const builtin = BUILTIN_COMPONENTS.get(component);
  if (!builtin && ctx.components === null)
    return {
      unknown: say`Kinetic can't check the props of ${quoted(component)} because the project's components didn't compile. Fix the component errors, then try again.`,
    };
  const known = builtin ?? ctx.components?.get(component);
  if (!known) return { unknown: say`Kinetic doesn't know the component ${quoted(component)}` };
  if (!Object.hasOwn(known.props, v.name))
    return {
      undeclared: say`Component ${quoted(component)} has no prop ${quoted(v.name)}. ${propsOf(known.props, v.name)} Add the prop to the component first.`,
    };
  const def = known.props[v.name] as PropDef;
  return { def, fallback: def.default };
}

/**
 * What the value may hold, and its value when the clip doesn't set it, or the reason it isn't
 * known: a prop the component doesn't declare (the firm half of the AI-uses-props rule, §13), a
 * project component's prop without a component table, a modifier type the registry doesn't have.
 */
export function valueDef(
  doc: ProjectDoc,
  v: ValueAt,
  ctx: OperationContext,
): { def: PropDef; fallback: unknown } | Sentence {
  const d = lookupDef(doc, v, ctx);
  if ("unknown" in d) return d.unknown;
  if ("undeclared" in d) return d.undeclared;
  return d;
}

/** Why `index` is past the end of the values beside `v` (it can go at most after the last), or null. */
export function indexBesideProblem(v: ValueAt, index: number): Sentence | null {
  const others = Object.keys(v.container ?? {}).filter((k) => k !== v.name).length;
  return index > others
    ? say`index ${index} is past the end of the values beside ${v.label} (${others})`
    : null;
}

/**
 * The definition of a keyframed value at `at` in `clip` (`mapKeyed`'s place), as `valueDef` finds
 * it (built-ins first), or undefined when Kinetic can't see it.
 */
export function defAtPlace(clip: Obj, at: Place, ctx: OperationContext): PropDef | undefined {
  const mods = Array.isArray(clip.modifiers) ? clip.modifiers : [];
  const modifier = at.in === "modifier" ? mods[at.index] : undefined;
  if (at.in === "modifier" && !isObj(modifier)) return undefined;
  const path =
    at.in === "modifier"
      ? ["modifiers", String((modifier as Obj).id), "props", at.name]
      : [at.in, at.name];
  const d = lookupDef(
    {},
    { path, name: at.name, at: { clip }, ...(isObj(modifier) ? { modifier } : {}) },
    ctx,
  );
  return "def" in d ? d.def : undefined;
}

/** How the engine resolves this value between keys. */
export function interpOf(def: PropDef): "number" | "int" | "color" | "discrete" {
  const i = PROP_KIND_TRAITS[def.kind]?.interp ?? "none";
  return i === "none" ? "discrete" : i;
}

/** Why `value` can't be a static value of `def` (named `label`), or null. */
export function staticValueProblem(def: PropDef, label: Quoted, value: unknown): Sentence | null {
  if (value === undefined) return say`A value for ${label} is needed`;
  if (!isWritableJson(value)) return say`The value for ${label} is not plain JSON`;
  const r = def.schema.safeParse(value);
  if (r.success) return null;
  return say`The value for ${label} is refused: ${r.error.issues[0] ? zodSays(r.error.issues[0]) : "wrong type"}`;
}

/** Why `easing` is not a keyframe easing (null removes one), or null. */
export function easingProblem(easing: unknown): Sentence | null {
  if (easing === undefined || easing === null || easingSchema.safeParse(easing).success)
    return null;
  return say`The easing must be an easing name (linear, hold, easeInQuad, …) or { cubicBezier: [x1, y1, x2, y2] }`;
}

/** A copy of a parsed JSON value, the very value the file held: -0 and an own "__proto__" member
    kept (#264; `copyJson`). Every operation copies with it, never through JSON text. */
export const copyOf = <T>(v: T): T => copyJson(v);

/**
 * The document with the value at `v` set to `next` (undefined: taken out). A value the container
 * has stays where it is unless `index` is given; a new one goes at `index`, or last. A transform
 * left empty by taking a value out goes too when `dropEmpty`. A clip without a transform gets one,
 * last.
 */
export function writeValue(
  doc: ProjectDoc,
  v: ValueAt,
  next: unknown,
  o: { index?: number; dropEmpty?: boolean } = {},
): ProjectDoc {
  // entries, not assignment: an own "__proto__" key stays data
  const entries = Object.entries(v.container ?? {});
  const i = entries.findIndex(([k]) => k === v.name);
  if (next === undefined) {
    if (i >= 0) entries.splice(i, 1);
  } else if (i >= 0 && o.index === undefined) {
    entries[i] = [v.name, next];
  } else {
    if (i >= 0) entries.splice(i, 1);
    const at = Math.max(0, Math.min(o.index ?? entries.length, entries.length));
    entries.splice(at, 0, [v.name, next]);
  }
  const container = Object.fromEntries(entries);
  const clip: Obj = { ...v.at.clip };
  if (v.path[0] === "props") clip.props = container;
  else if (v.path[0] === "transform") {
    if (entries.length === 0 && o.dropEmpty) delete clip.transform;
    else clip.transform = container;
  } else
    clip.modifiers = (clip.modifiers as unknown[]).map((m) =>
      m === v.modifier ? { ...(m as Obj), props: container } : m,
    );
  const clips = [...v.at.track.clips];
  clips[v.at.ci] = clip;
  return withClips(doc, new Map([[v.at.ti, clips]]));
}

/** The keyframes of an animated value (a copy of the array; the keys are shared). */
export const keysOf = (v: ValueAt): Obj[] =>
  isKeyed(v.value) ? [...(v.value.keyframes as Obj[])] : [];

/** The call that puts the value at `path` back exactly as it is in `doc` (`restoreValue`). */
export function restoreCall(doc: ProjectDoc, clipId: string, path: string[]): OperationCall {
  const at = findClip(doc, clipId);
  const c = at?.clip;
  let container: unknown;
  if (path[0] === "props") container = c?.props;
  else if (path[0] === "transform") container = c?.transform;
  else {
    const m = (Array.isArray(c?.modifiers) ? c.modifiers : []).find(
      (x) => isObj(x) && x.id === path[1],
    );
    container = isObj(m) ? m.props : undefined;
  }
  const name = path[path.length - 1] as string;
  const keys = isObj(container) ? Object.keys(container) : [];
  const index = Math.max(0, keys.indexOf(name));
  const payload: Obj = { clip: clipId, path: [...path] };
  if (isObj(container) && Object.hasOwn(container, name)) payload.value = container[name];
  payload.index = index;
  if (!isObj(container)) payload.container = false;
  return { type: "restoreValue", payload };
}

/** The refusal for a key id the value doesn't have: it names the keys it has. */
export function noKey(label: Quoted, id: string, keys: readonly Obj[]): Refusal {
  return notFound(
    "key.notFound",
    say`key`,
    id,
    keys.flatMap((k) => (typeof k.id === "string" ? [k.id] : [])),
    { field: "key", owner: label, plural: say`its keys` },
  );
}

/** The check every value operation runs on its result: the clip rules and no new errors. */
export function valueResultProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  clipId: string,
  ctx: OperationContext,
): Reason {
  const at = findClip(after, clipId);
  return clipResultProblem(before, after, new Set([clipId]), new Set([at?.track.id ?? ""]), ctx);
}
