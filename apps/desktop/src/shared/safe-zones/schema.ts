/**
 * The safe-zone set format (design §8.2): the prototype's platform object, plus `kineticSafeZones: 1`
 * at the top of a user's file. Imports only zod, so it can move to `packages/project` unchanged.
 *
 * Objects are **strict**: a field Kinetic doesn't know is an error, not ignored. These files are
 * written by hand, and a misspelt `sometimes` or `videoArea` silently ignored would draw the wrong
 * zones with no hint why. A later format that adds fields bumps `kineticSafeZones`, so strictness
 * costs nothing in compatibility. (Strict also rejects a `__proto__` key.)
 *
 * Version rule: a writer (the future in-app editor or export) saves the lowest `kineticSafeZones`
 * version that holds the file, so older builds keep reading every file they can.
 */
import { z } from "zod";

/** The one format version this build reads. */
export const SAFE_ZONES_FORMAT = 1;

/** Caps that keep a hand-made or hostile file from costing much (the file itself is capped too). */
export const LIMITS = {
  /** Largest point value (an edge distance, a screen side, an inset). A 16K screen is ~15 000 pt. */
  points: 100_000,
  regions: 64,
  devices: 64,
  screens: 64,
  sources: 32,
  id: 64,
  name: 80,
  text: 4000,
} as const;

/** A video's size in pixels. Any positive finite size (not only 1080×1920; issue #8). */
export interface VideoSize {
  w: number;
  h: number;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const id = z.string().max(LIMITS.id).regex(ID_RE, {
  message: "must be letters, digits, dots, dashes or underscores, starting with a letter or digit",
});
/** Line breaks, other control characters and text-direction controls (they could reorder a reason). */
export const UNSAFE_TEXT = /[\p{Cc}\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
const name = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.name)
  .refine((s) => !s.match(UNSAFE_TEXT), { message: "must be one line of plain text" });
const text = z.string().max(LIMITS.text);
const points = z.number().min(0).max(LIMITS.points);
const positivePoints = z.number().gt(0).max(LIMITS.points);
const url = z
  .string()
  .max(2048)
  .regex(/^https?:\/\/\S+$/, {
    message: "must be a web address starting with http:// or https://",
  });
const basis = z.enum(["measured", "published", "estimate"]);

/** Whether both numbers passed their own checks (so a refinement doesn't add a second, confusing reason). */
const ok = (...ns: unknown[]) =>
  ns.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);

const axis = <E extends readonly [string, string]>(edges: E) =>
  z
    .strictObject({ edge: z.enum(edges), near: points, far: points })
    .nullable()
    .superRefine((a, ctx) => {
      if (a === null || !ok(a.near, a.far)) return;
      if (a.near > a.far)
        ctx.addIssue({ code: "custom", message: '"near" must not be bigger than "far"' });
      else if (a.near !== 0 && a.far === a.near)
        ctx.addIssue({
          code: "custom",
          message:
            'is empty: "far" must be bigger than "near" (only near 0 may equal far: then it covers the system bar)',
        });
    });

export const RegionSchema = z.strictObject({
  id,
  label: name,
  h: axis(["left", "right"] as const),
  v: axis(["top", "bottom"] as const),
  sometimes: z.boolean().optional(),
  ghost: z.enum(["header", "buttons", "caption", "nav", "shop"]).nullable().optional(),
  src: basis,
  note: text.optional(),
});

export const DeviceSchema = z
  .strictObject({
    id,
    name,
    w: positivePoints,
    h: positivePoints,
    insets: z.strictObject({ top: points, right: points, bottom: points, left: points }),
    src: basis,
    note: text.optional(),
    url: url.optional(),
  })
  .refine(
    (d) =>
      !(
        ok(d.w, d.h, d.insets?.top, d.insets?.right, d.insets?.bottom, d.insets?.left) &&
        d.w > 0 &&
        d.h > 0
      ) ||
      (d.insets.top + d.insets.bottom < d.h && d.insets.left + d.insets.right < d.w),
    { message: "its insets leave no screen" },
  );

const SourceSchema = z.strictObject({ src: basis, note: text, url: url.optional() });

/** Everything a set holds except its id: the shape of a user's file (without the version). */
const setFields = {
  name,
  app: id.optional(),
  viewer: name.optional(),
  fit: z.enum(["height", "width", "cover", "contain"]),
  videoArea: z
    .strictObject({
      top: points.optional(),
      right: points.optional(),
      bottom: points.optional(),
      left: points.optional(),
    })
    .optional(),
  screens: z.array(id).min(1).max(LIMITS.screens),
  devices: z.array(DeviceSchema).min(1).max(LIMITS.devices).optional(),
  basis,
  summary: text,
  sources: z.array(SourceSchema).max(LIMITS.sources).optional(),
  regions: z.array(RegionSchema).min(1).max(LIMITS.regions),
};

const unique =
  (what: string) =>
  <T>(
    list: readonly { id: string }[] | readonly string[] | undefined,
    ctx: z.RefinementCtx<T>,
    key: string,
  ) => {
    const seen = new Set<string>();
    (list ?? []).forEach((item, i) => {
      const v = typeof item === "string" ? item : item.id;
      if (seen.has(v))
        ctx.addIssue({ code: "custom", path: [key, i], message: `uses the ${what} "${v}" twice` });
      seen.add(v);
    });
  };
const uniqueIds = <
  T extends {
    regions: readonly { id: string }[];
    screens: readonly string[];
    devices?: readonly { id: string }[] | undefined;
  },
>(
  s: T,
  ctx: z.RefinementCtx<T>,
) => {
  unique("region id")(s.regions, ctx, "regions");
  unique("phone")(s.screens, ctx, "screens");
  unique("phone id")(s.devices, ctx, "devices");
};

/** A set without its id (the prototype's platform object). */
export const PlatformSchema = z.strictObject(setFields).superRefine(uniqueIds);
/** A set as the registry holds it: built-in ids like "reels", user ids like "user.tv-16x9". */
export const ZoneSetSchema = z
  .strictObject({
    id: z
      .string()
      .min(1)
      .max(LIMITS.id + 5),
    ...setFields,
  })
  .superRefine(uniqueIds);
/** A user's file: the set without its id (that comes from the file name), plus the format version. */
export const ZoneSetFileSchema = z
  .strictObject({ kineticSafeZones: z.literal(SAFE_ZONES_FORMAT), ...setFields })
  .superRefine(uniqueIds);

export type Region = z.infer<typeof RegionSchema>;
export type Axis = NonNullable<Region["h"]> | NonNullable<Region["v"]>;
export type Device = z.infer<typeof DeviceSchema>;
export type Platform = z.infer<typeof PlatformSchema>;
export type ZoneSet = z.infer<typeof ZoneSetSchema>;
export type ZoneSetFile = z.infer<typeof ZoneSetFileSchema>;

const typeWord: Record<string, string> = {
  number: "a number",
  string: "text",
  boolean: "true or false",
  array: "a list",
  object: "an object",
  null: "null",
};

/** One zod issue in plain words, with where it is in the file ("regions item 3 (caption), v.far: ..."). */
export function describeIssue(issue: z.core.$ZodIssue, input: unknown): string {
  return oneLine(`${where(issue.path, input)}${what(issue, valueAt(issue.path, input))}`);
}

/** A reason quotes the file's own text (keys, ids): keep it on one line, in reading order. */
export const oneLine = (s: string): string => s.replace(UNSAFE_TEXT, "?");

/** The input's value at a path; only own properties, so "__proto__" reads as missing. */
function valueAt(path: readonly PropertyKey[], input: unknown): unknown {
  let node = input;
  for (const key of path) {
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, key)) return undefined;
    node = (node as Record<PropertyKey, unknown>)[key];
  }
  return node;
}

function where(path: readonly PropertyKey[], input: unknown): string {
  if (path.length === 0) return "";
  const parts: string[] = [];
  let node: unknown = input;
  for (const key of path) {
    if (typeof key === "number") {
      const item = Array.isArray(node) && Object.hasOwn(node, key) ? node[key] : undefined;
      const itemId =
        item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
          ? (item as { id: string }).id
          : null;
      const item1 = `item ${key + 1}${itemId ? ` ("${itemId.slice(0, LIMITS.id)}")` : ""}`;
      if (parts.length === 0) parts.push(item1);
      else parts[parts.length - 1] += ` ${item1}`;
    } else parts.push(`"${String(key)}"`);
    node =
      node && typeof node === "object" && Object.hasOwn(node, key)
        ? (node as Record<PropertyKey, unknown>)[key]
        : undefined;
  }
  return `${parts.join(", ")}: `;
}

function what(issue: z.core.$ZodIssue, value: unknown): string {
  switch (issue.code) {
    case "invalid_type": {
      if (value === undefined) return "is missing";
      if (issue.expected === "number" && typeof value === "number")
        return "must be an ordinary number (not NaN or infinity)";
      return `must be ${typeWord[String(issue.expected)] ?? String(issue.expected)}`;
    }
    case "too_small":
      if (issue.origin === "array")
        return `needs at least ${issue.minimum} item${Number(issue.minimum) === 1 ? "" : "s"}`;
      if (issue.origin === "string") return "can't be empty";
      return issue.inclusive
        ? `must be ${issue.minimum} or more`
        : `must be more than ${issue.minimum}`;
    case "too_big":
      if (issue.origin === "array") return `has more than ${issue.maximum} items`;
      if (issue.origin === "string") return `is longer than ${issue.maximum} characters`;
      return `must be ${issue.maximum} or less`;
    case "invalid_value":
      return `must be ${issue.values
        .map((v) => JSON.stringify(v))
        .join(", ")
        .replace(/, ([^,]*)$/, " or $1")}`;
    case "unrecognized_keys":
      return `has ${issue.keys.length === 1 ? "a field" : "fields"} Kinetic doesn't know: ${issue.keys.map((k) => `"${k.slice(0, LIMITS.id)}"`).join(", ")}`;
    default:
      return issue.message;
  }
}
