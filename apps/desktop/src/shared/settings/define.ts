import { z } from "zod";
import type { AgentAccess, SettingDef } from "./types.js";

/** `<owner>.<section>.<name>`, lower-case owner (plan Global Constraints, ADR 0007). */
const SETTING_ID = /^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+){2,}$/;

/** The zod schema of a setting: from its kind, plus its check (whose key is the issue message). */
export function schemaOf<T>(def: SettingDef<T>): z.ZodType<T> {
  const kind = def.kind;
  let schema: z.ZodType;
  switch (kind.type) {
    case "boolean":
      schema = z.boolean();
      break;
    case "number":
      schema = z.number().min(kind.min).max(kind.max);
      break;
    case "enum": {
      const values = kind.options.map((o) => o.value);
      schema = z.string().refine((v) => values.includes(v), "not one of the options");
      break;
    }
    case "string":
      schema = z.string().max(kind.maxLength);
      break;
    case "json":
      if (def.schema === undefined)
        throw new Error(`setting ${def.id}: a json kind needs a schema`);
      schema = def.schema;
      break;
  }
  const check = def.check;
  if (check === undefined) return schema as z.ZodType<T>;
  return schema.superRefine((value, ctx) => {
    const key = check(value as T);
    if (key !== undefined) ctx.addIssue({ code: "custom", message: key });
  }) as z.ZodType<T>;
}

/**
 * Checks a declaration and returns it. Throws on an id that isn't `<owner>.<section>.<name>`, a
 * `json` kind without a schema, and a default that fails its own kind or check.
 */
export function defineSetting<T>(def: SettingDef<T>): SettingDef<T> {
  if (!SETTING_ID.test(def.id))
    throw new Error(`setting id "${def.id}" is not <owner>.<section>.<name>`);
  const result = schemaOf(def).safeParse(def.default);
  if (!result.success)
    throw new Error(`setting ${def.id}: the default fails its own rules (${result.error.message})`);
  return def;
}

/**
 * The value to use. Absent: the default, not bad. Present but invalid: the default, and bad (the
 * stored value stays in its file until the user changes the setting).
 */
export function resolveValue<T>(
  def: SettingDef<T>,
  raw: unknown,
  present: boolean,
): { value: T; bad: boolean } {
  if (!present) return { value: def.default, bad: false };
  const result = schemaOf(def).safeParse(raw);
  return result.success ? { value: result.data, bad: false } : { value: def.default, bad: true };
}

export function agentAccessOf<T>(def: SettingDef<T>): AgentAccess {
  return def.agent ?? "ask";
}

/** The owner prefix of a setting id: `kinetic` in `kinetic.appearance.uiScale`. */
export function ownerOf(id: string): string {
  return id.slice(0, id.indexOf("."));
}
