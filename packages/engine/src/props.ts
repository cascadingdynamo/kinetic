import { z } from "zod";
import { parseColor } from "./color.js";
import { EASING_NAMES } from "./easing.js";
import { joined, named, pathText, quoted, type Sentence, say } from "./quote.js";
import { isUnitWord, UNIT_WORDS, type UnitWord } from "./units.js";

export type PropKind =
  | "text"
  | "number"
  | "int"
  | "color"
  | "boolean"
  | "select"
  | "asset"
  | "list"
  | "object";

export interface PropMeta {
  /**
   * The prop's name as people read it, Title Case: "Corner Radius". Plain English; the Inspector
   * derives a strings key from the owner and prop name to translate a built-in's title.
   */
  title?: string;
  /** One sentence on what it does, sentence case with a period: the Inspector's tooltip. */
  description?: string;
  /** What a number counts in, a word from `UNIT_WORDS` (numbers only). */
  unit?: UnitWord;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  multiline?: boolean;
  assetKind?: "image" | "font" | "audio";
}

/** Plain data plus a zod schema (for a static value); enough to generate docs/inspectors. */
export interface PropDef {
  kind: PropKind;
  animatable: boolean;
  default: unknown;
  meta: PropMeta;
  schema: z.ZodType;
  item?: PropDef;
  shape?: Record<string, PropDef>;
}

const clamp = (v: number, min?: number, max?: number): number => {
  let r = v;
  if (min !== undefined && r < min) r = min;
  if (max !== undefined && r > max) r = max;
  return r;
};

/** The words every `p.*()` takes (see PropMeta). */
export interface PropWords {
  title?: string;
  description?: string;
}

/** Copies the words given into `meta`, leaving out those not given. */
function words(meta: PropMeta, o: PropWords & { unit?: UnitWord }): PropMeta {
  if (o.title !== undefined) meta.title = o.title;
  if (o.description !== undefined) meta.description = o.description;
  if (o.unit !== undefined) meta.unit = o.unit;
  return meta;
}

interface NumOpts extends PropWords {
  unit?: UnitWord;
  default?: number;
  min?: number;
  max?: number;
  step?: number;
  animatable?: boolean;
}

function numeric(kind: "number" | "int", o: NumOpts = {}): PropDef {
  let s: z.ZodNumber = kind === "int" ? z.number().int() : z.number();
  if (o.min !== undefined) s = s.min(o.min);
  if (o.max !== undefined) s = s.max(o.max);
  const meta: PropMeta = {};
  if (o.min !== undefined) meta.min = o.min;
  if (o.max !== undefined) meta.max = o.max;
  if (o.step !== undefined) meta.step = o.step;
  return {
    kind,
    animatable: byDefault(kind, o.animatable),
    default: o.default ?? clamp(0, o.min, o.max),
    meta: words(meta, o),
    schema: s,
  };
}

/**
 * How each kind behaves when keyframed: `interp` is how a value between two keys is found
 * (`discrete` holds the earlier key's value until the next key's frame, `none` cannot be
 * keyframed), `animatableByDefault` is whether `p.*()` makes it animatable unless told otherwise.
 */
export const PROP_KIND_TRAITS: Record<
  PropKind,
  { interp: "number" | "int" | "color" | "discrete" | "none"; animatableByDefault: boolean }
> = {
  text: { interp: "none", animatableByDefault: false },
  number: { interp: "number", animatableByDefault: true },
  int: { interp: "int", animatableByDefault: true },
  color: { interp: "color", animatableByDefault: true },
  boolean: { interp: "none", animatableByDefault: false },
  select: { interp: "discrete", animatableByDefault: true },
  asset: { interp: "discrete", animatableByDefault: true },
  list: { interp: "none", animatableByDefault: false },
  object: { interp: "none", animatableByDefault: false },
};

const byDefault = (kind: PropKind, o?: boolean): boolean =>
  o ?? PROP_KIND_TRAITS[kind].animatableByDefault;

export const p = {
  text(o: PropWords & { default?: string; multiline?: boolean } = {}): PropDef {
    const meta: PropMeta = {};
    if (o.multiline !== undefined) meta.multiline = o.multiline;
    return {
      kind: "text",
      animatable: byDefault("text"),
      default: o.default ?? "",
      meta: words(meta, o),
      schema: z.string(),
    };
  },
  number: (o?: NumOpts): PropDef => numeric("number", o),
  int: (o?: NumOpts): PropDef => numeric("int", o),
  color(o: PropWords & { default?: string; animatable?: boolean } = {}): PropDef {
    return {
      kind: "color",
      animatable: byDefault("color", o.animatable),
      default: o.default ?? "#ffffff",
      meta: words({}, o),
      schema: z
        .string()
        .regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected #RRGGBB or #RRGGBBAA")
        .refine((s) => parseColor(s) !== null, "invalid color"),
    };
  },
  boolean(o: PropWords & { default?: boolean } = {}): PropDef {
    return {
      kind: "boolean",
      animatable: byDefault("boolean"),
      default: o.default ?? false,
      meta: words({}, o),
      schema: z.boolean(),
    };
  },
  /** Animatable by default; keyframes hold their value until the next one (discrete). */
  select(o: PropWords & { options: string[]; default?: string; animatable?: boolean }): PropDef {
    const [first] = o.options;
    if (first === undefined) throw new Error("p.select: options must be non-empty");
    return {
      kind: "select",
      animatable: byDefault("select", o.animatable),
      default: o.default ?? first,
      meta: words({ options: [...o.options] }, o),
      schema: z.enum(o.options as [string, ...string[]]),
    };
  },
  /** Animatable by default; keyframes hold their value until the next one (discrete). */
  asset(o: PropWords & { kind: "image" | "font" | "audio"; animatable?: boolean }): PropDef {
    return {
      kind: "asset",
      animatable: byDefault("asset", o.animatable),
      default: "",
      meta: words({ assetKind: o.kind }, o),
      schema: z.string(),
    };
  },
  list(item: PropDef, o: PropWords & { default?: unknown[] } = {}): PropDef {
    return {
      kind: "list",
      animatable: byDefault("list"),
      default: o.default ?? [],
      meta: words({}, o),
      schema: z.array(item.schema),
      item,
    };
  },
  object(
    shape: Record<string, PropDef>,
    o: PropWords & { default?: Record<string, unknown> } = {},
  ): PropDef {
    const zs: Record<string, z.ZodType> = {};
    for (const [k, d] of Object.entries(shape)) zs[k] = d.schema;
    return {
      kind: "object",
      animatable: byDefault("object"),
      default: o.default ?? defaultProps({ props: shape }),
      meta: words({}, o),
      schema: z.strictObject(zs),
      shape,
    };
  },
};

/** A keyframe's `easing`: a name from `EASING_NAMES`, or `{ cubicBezier: [x1, y1, x2, y2] }`. */
export const easingSchema = z.union([
  z.enum(EASING_NAMES as unknown as [string, ...string[]]),
  z.strictObject({
    cubicBezier: z.tuple([
      z.number().min(0).max(1),
      z.number(),
      z.number().min(0).max(1),
      z.number(),
    ]),
  }),
]);

/**
 * `def.schema` with every object (at any depth of lists and objects) ignoring keys it does not
 * know instead of failing. Rendering uses it so leftover data never discards a value.
 */
function stripping(def: PropDef): z.ZodType {
  if (def.kind === "object" && def.shape) {
    const zs: Record<string, z.ZodType> = {};
    for (const [k, d] of Object.entries(def.shape)) zs[k] = stripping(d);
    return z.object(zs);
  }
  if (def.kind === "list" && def.item) return z.array(stripping(def.item));
  return def.schema;
}

export interface PropValueSchemaOptions {
  /**
   * Unknown keys inside object values (p.object, list items): "reject" (default; validation
   * reports them) or "strip" (rendering: drop them, keep the rest). Keys inside keyframes and
   * next to `keyframes` are always rejected: a typo there would silently change the animation.
   */
  unknownKeys?: "reject" | "strip";
}

/** Accepts the static value, or (if animatable) `{ keyframes: [...] }` (ordering is checked by the project package). */
export function propValueSchema(def: PropDef, o: PropValueSchemaOptions = {}): z.ZodType {
  const cache = o.unknownKeys === "strip" ? stripCache : rejectCache;
  let schema = cache.get(def);
  if (!schema) {
    schema = buildValueSchema(def, o);
    cache.set(def, schema);
  }
  return schema;
}

// Rendering asks for the same prop's schema on every frame; build it once per PropDef.
const stripCache = new WeakMap<PropDef, z.ZodType>();
const rejectCache = new WeakMap<PropDef, z.ZodType>();

function buildValueSchema(def: PropDef, o: PropValueSchemaOptions): z.ZodType {
  const value = o.unknownKeys === "strip" ? stripping(def) : def.schema;
  if (!def.animatable) return value;
  const keyframe = z.strictObject({
    // Any value here: the project package checks ids (present in v2 files, a non-empty string,
    // unique) in one place for every keyframe, including values no schema covers. Rendering
    // never reads it, so v1-shaped data still resolves.
    id: z.unknown().optional(),
    // a key may sit before frame 0 (a clip moved early, ADR 0014): it shapes the motion, never plays
    frame: z.number().int(),
    value,
    easing: easingSchema.optional(),
  });
  return z.union([value, z.strictObject({ keyframes: z.array(keyframe).min(1) })]);
}

/** The keys a keyframes wrapper and a single keyframe may have. */
export const KEYFRAMES_KEYS = ["keyframes"] as const;
export const KEYFRAME_KEYS = ["id", "frame", "value", "easing"] as const;

const PROP_KINDS: readonly string[] = Object.keys(PROP_KIND_TRAITS);

/**
 * Why `v` is not a usable PropDef (as made by `p.*()`), or undefined if it is. Checked when a
 * component is defined, so a slip like `p.text` (not called) fails clearly instead of at render.
 * A problem inside a list item or object field is prefixed with its path (`item.w: ...`).
 */
export function propDefProblem(v: unknown): Sentence | undefined {
  const r = checkPropDef(v, []) ?? checkWords(v as PropDef, []);
  return r && (r.path.length > 0 ? say`${pathText(r.path)}: ${r.why}` : r.why);
}

/**
 * What `defineComponent` and `defineModifier` (and the render worker's re-check) say about prop
 * `key`, or undefined: `prop "w" is not a prop definition (…)` when `v` isn't one, `prop "w": …`
 * when it is one with a wrong word (a unit outside the list, an empty title).
 */
export function propProblem(key: string, v: unknown): Sentence | undefined {
  const at = (r: { path: string[]; why: Sentence }) =>
    r.path.length > 0 ? say`${pathText(r.path)}: ${r.why}` : r.why;
  const bad = checkPropDef(v, []);
  if (bad) return say`prop ${quoted(key)} is not a prop definition (${at(bad)})`;
  const word = checkWords(v as PropDef, []);
  return word && say`prop ${quoted(key)}: ${at(word)}`;
}

/** The first wrong word in a well-formed `def`, nested lists and objects included. */
function checkWords(def: PropDef, path: string[]): { path: string[]; why: Sentence } | undefined {
  const why = metaProblem(def.kind, def.meta);
  if (why) return { path, why };
  if (def.kind === "list" && def.item) return checkWords(def.item, [...path, "item"]);
  if (def.kind === "object" && def.shape)
    for (const [k, sub] of Object.entries(def.shape)) {
      const r = checkWords(sub, [...path, k]);
      if (r) return r;
    }
  return undefined;
}

function checkPropDef(v: unknown, path: string[]): { path: string[]; why: Sentence } | undefined {
  const fail = (why: Sentence) => ({ path, why });
  if (typeof v === "function") {
    const name = (v as { name?: unknown }).name;
    return fail(
      typeof name === "string" && /^\w+$/.test(name)
        ? say`did you write p.${named(name)} instead of p.${named(name)}()?`
        : say`got a function; call it, like p.text()`,
    );
  }
  if (typeof v !== "object" || v === null) {
    return fail(say`expected p.text(), p.number(), ...; got ${v === null ? "null" : typeof v}`);
  }
  const d = v as Partial<PropDef>;
  if (
    typeof d.kind !== "string" ||
    !PROP_KINDS.includes(d.kind) ||
    typeof (d.schema as { safeParse?: unknown } | undefined)?.safeParse !== "function" ||
    typeof d.animatable !== "boolean" ||
    typeof d.meta !== "object" ||
    d.meta === null
  ) {
    return fail(say`expected p.text(), p.number(), ...; got an object that is not one`);
  }
  if (d.kind === "list") return checkPropDef(d.item, [...path, "item"]);
  if (d.kind === "object") {
    if (typeof d.shape !== "object" || d.shape === null)
      return fail(say`p.object() without a shape`);
    for (const [k, sub] of Object.entries(d.shape)) {
      const r = checkPropDef(sub, [...path, k]);
      if (r) return r;
    }
  }
  return undefined;
}

/**
 * What is wrong with a prop's words (title, description, unit), if anything. All are optional, and
 * only their form is checked here: what they say (seconds for time) is held to the built-ins by
 * the metadata guard, since a project component's words may well be about a clock's seconds hand.
 */
function metaProblem(kind: PropKind, meta: PropMeta): Sentence | undefined {
  for (const k of ["title", "description"] as const) {
    const v: unknown = meta[k];
    if (v === undefined) continue;
    if (typeof v !== "string") return say`its ${k} must be text`;
    if (v.trim() === "") return say`its ${k} is empty`;
  }
  if (meta.unit !== undefined) {
    if (kind !== "number" && kind !== "int")
      return say`only a number prop has a unit (this one is ${kind})`;
    if (!isUnitWord(meta.unit))
      return say`unit ${quoted(String(meta.unit))} is not one of: ${joined(UNIT_WORDS.map(named), ", ")}`;
  }
  return undefined;
}

// Relies on structuredClone as a host global (browsers, workers and Node >= 17).
export function defaultProps(def: { props: Record<string, PropDef> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(def.props)) out[k] = structuredClone(d.default);
  return out;
}
