/**
 * The checks on an operation's `about` (issue #210: the agent-tool checklist enforced at the
 * registry, so every later operation, built-in or added, inherits them). `aboutProblems` is the
 * static part, run by `registerOperation`; `runAbout` (run-about.ts) runs the example and the
 * refusals on `exampleProject()`, for the generated doc and its guard test.
 */
import { z } from "zod";
import { type Operation, VERIFY_KINDS } from "./types.js";

/** A JSON schema node as zod writes it (only what the doc and the checks read). */
export interface FieldSchema {
  type?: string | string[];
  enum?: unknown[];
  anyOf?: FieldSchema[];
  items?: FieldSchema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  minLength?: number;
}

/** The payload's members as a JSON schema: each member's schema, and which are required. */
export function payloadFields(op: Operation<unknown>): {
  properties: Record<string, FieldSchema>;
  required: string[];
} {
  const s = z.toJSONSchema(op.schema, { io: "input", unrepresentable: "any" }) as {
    properties?: Record<string, FieldSchema>;
    required?: string[];
  };
  return { properties: s.properties ?? {}, required: s.required ?? [] };
}

const typesOf = (f: FieldSchema): string[] => [
  ...(Array.isArray(f.type) ? f.type : f.type ? [f.type] : []),
  ...(f.anyOf ?? []).flatMap(typesOf),
];

/** The words a number member's description may name its unit with (Task 47): one fixed list, so
    agents meet the same units everywhere. Time is whole frames (hard rule 1). */
export const UNIT_WORDS = [
  "frames",
  "pixels",
  "degrees",
  "fraction 0–1",
  "percent",
  "place",
  "frames per second",
] as const;

const UNIT = /\bframes?\b|\bpixels?\b|\bdegrees?\b|\bfraction 0[–-]1\b|\bpercent\b|\bplace\b/i;
/** Seconds as a unit of time ("frames per second" is a rate, "the second half" an ordinal). */
const SECONDS = /\bseconds\b|\bsecs?\b|\b\d+(\.\d+)? ?second\b|\bin second\b/i;
const SECONDS_OK = /\bper second\b/gi;

/**
 * Why `op`'s `about` doesn't describe it fully, one reason per gap; none for an internal
 * operation (never offered to agents). Static: the example's shape is checked here, whether it
 * is accepted by `runAbout`.
 */
export function aboutProblems(op: Operation<unknown>): string[] {
  if (op.internal === true) return [];
  const a = op.about;
  const name = `Operation "${op.type}"`;
  if (!a)
    return [
      `${name} has no about: give it a summary, its fields, an example and its refusals (OperationAbout)`,
    ];
  const out: string[] = [];
  if (a.summary.trim() === "") out.push(`${name}: the summary is empty`);
  if (typeof a.whenToUse !== "string" || a.whenToUse.trim() === "")
    out.push(
      `${name}: whenToUse is empty: say when to use it, and name the sibling operation to use otherwise`,
    );
  if (!a.verify)
    out.push(
      `${name}: no verify: say how to check its result ({ kind: ${VERIFY_KINDS.join(" | ")}, why })`,
    );
  else if (!VERIFY_KINDS.includes(a.verify.kind))
    out.push(`${name}: verify.kind "${a.verify.kind}" is not one of ${VERIFY_KINDS.join(", ")}`);
  else if (typeof a.verify.why !== "string" || a.verify.why.trim() === "")
    out.push(`${name}: verify.why is empty: say in a sentence how to check the result`);
  let props: Record<string, FieldSchema> = {};
  try {
    props = payloadFields(op).properties;
  } catch (e) {
    out.push(`${name}: its payload schema can't be described: ${(e as Error).message}`);
  }
  const fields = a.fields as Record<string, string>;
  for (const key of Object.keys(props)) {
    const d = fields[key];
    if (typeof d !== "string" || d.trim() === "")
      out.push(`${name}: the payload member "${key}" has no description`);
    else if (SECONDS.test(d.replace(SECONDS_OK, "")))
      out.push(
        `${name}: the description of "${key}" measures time in seconds: Kinetic's time is whole frames`,
      );
    else if (
      typesOf(props[key] as FieldSchema).some((t) => t === "integer" || t === "number") &&
      !UNIT.test(d)
    )
      out.push(
        `${name}: the description of "${key}" doesn't name its unit (one of: ${UNIT_WORDS.join(", ")})`,
      );
  }
  for (const key of Object.keys(fields))
    if (!(key in props)) out.push(`${name}: "${key}" is described but not in the payload schema`);
  if (!op.schema.safeParse(a.example).success)
    out.push(`${name}: the example doesn't match the payload schema`);
  if (a.refusals.length === 0)
    out.push(`${name}: no refusals: show at least one payload it refuses and when`);
  for (const [i, r] of a.refusals.entries())
    if (r.when.trim() === "") out.push(`${name}: refusal ${i + 1} doesn't say when`);
  return out;
}

/** The `path` member of the value operations (setProp, setKeyframe, removeKeyframe, setAnimated). */
export const VALUE_PATH_ABOUT =
  'Which value of the clip: ["props", <prop name>], ["transform", <key>] (x, y, scale, rotation, opacity, …) or ["modifiers", <modifier id>, "props", <prop name>].';
