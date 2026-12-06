/**
 * The checks on an operation's `about` (issue #210: the agent-tool checklist enforced at the
 * registry, so every later operation, built-in or added, inherits them). `aboutProblems` is the
 * static part, run by `registerOperation`; `runAbout` (run-about.ts) runs the example and the
 * refusals on `exampleProject()`, for the generated doc and its guard test.
 */
import { z } from "zod";
import type { Operation } from "./types.js";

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

/** A number member's description names its unit: frames, pixels, frames per second, or a place
    in a list. */
const UNIT = /\bframes?\b|\bpixels?\b|\bplace\b/i;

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
    else if (
      typesOf(props[key] as FieldSchema).some((t) => t === "integer" || t === "number") &&
      !UNIT.test(d)
    )
      out.push(
        `${name}: the description of "${key}" doesn't name its unit (frames, pixels or a place in a list)`,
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
