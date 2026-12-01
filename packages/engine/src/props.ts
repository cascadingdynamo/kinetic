import { z } from "zod";
import { parseColor } from "./color.js";
import { EASING_NAMES } from "./easing.js";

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

interface NumOpts {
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
    animatable: o.animatable ?? true,
    default: o.default ?? clamp(0, o.min, o.max),
    meta,
    schema: s,
  };
}

export const p = {
  text(o: { default?: string; multiline?: boolean } = {}): PropDef {
    const meta: PropMeta = {};
    if (o.multiline !== undefined) meta.multiline = o.multiline;
    return { kind: "text", animatable: false, default: o.default ?? "", meta, schema: z.string() };
  },
  number: (o?: NumOpts): PropDef => numeric("number", o),
  int: (o?: NumOpts): PropDef => numeric("int", o),
  color(o: { default?: string; animatable?: boolean } = {}): PropDef {
    return {
      kind: "color",
      animatable: o.animatable ?? true,
      default: o.default ?? "#ffffff",
      meta: {},
      schema: z
        .string()
        .regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected #RRGGBB or #RRGGBBAA")
        .refine((s) => parseColor(s) !== null, "invalid color"),
    };
  },
  boolean(o: { default?: boolean } = {}): PropDef {
    return {
      kind: "boolean",
      animatable: false,
      default: o.default ?? false,
      meta: {},
      schema: z.boolean(),
    };
  },
  select(o: { options: string[]; default?: string }): PropDef {
    const [first] = o.options;
    if (first === undefined) throw new Error("p.select: options must be non-empty");
    return {
      kind: "select",
      animatable: false,
      default: o.default ?? first,
      meta: { options: [...o.options] },
      schema: z.enum(o.options as [string, ...string[]]),
    };
  },
  asset(o: { kind: "image" | "font" | "audio" }): PropDef {
    return {
      kind: "asset",
      animatable: false,
      default: "",
      meta: { assetKind: o.kind },
      schema: z.string(),
    };
  },
  list(item: PropDef, o: { default?: unknown[] } = {}): PropDef {
    return {
      kind: "list",
      animatable: false,
      default: o.default ?? [],
      meta: {},
      schema: z.array(item.schema),
      item,
    };
  },
  object(shape: Record<string, PropDef>, o: { default?: Record<string, unknown> } = {}): PropDef {
    const zs: Record<string, z.ZodType> = {};
    for (const [k, d] of Object.entries(shape)) zs[k] = d.schema;
    return {
      kind: "object",
      animatable: false,
      default: o.default ?? defaultProps({ props: shape }),
      meta: {},
      schema: z.strictObject(zs),
      shape,
    };
  },
};

const easingSchema = z.union([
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

/** Accepts the static value, or (if animatable) `{ keyframes: [...] }` (ordering is checked by the project package). */
export function propValueSchema(def: PropDef): z.ZodType {
  if (!def.animatable) return def.schema;
  const keyframe = z.strictObject({
    frame: z.number().int().min(0),
    value: def.schema,
    easing: easingSchema.optional(),
  });
  return z.union([def.schema, z.strictObject({ keyframes: z.array(keyframe).min(1) })]);
}

// Relies on structuredClone as a host global (browsers, workers and Node >= 17).
export function defaultProps(def: { props: Record<string, PropDef> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(def.props)) out[k] = structuredClone(d.default);
  return out;
}
