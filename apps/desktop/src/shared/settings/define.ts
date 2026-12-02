import { z } from "zod";
import type {
  AgentAccess,
  AnySettingDef,
  BooleanSetting,
  EnumSetting,
  JsonSetting,
  NumberSetting,
  SettingKind,
  StringSetting,
  ValueOf,
} from "./types.js";

/** `<owner>.<section>.<name>`, lower-case owner (plan Global Constraints, ADR 0007). */
const SETTING_ID = /^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+){2,}$/;

/** The setting narrowed to one kind: `def.kind.type` alone doesn't narrow `def`. */
export type SettingOfKind<K extends SettingKind["type"]> = Extract<
  AnySettingDef,
  { kind: { type: K } }
>;

/** True when `def` is of kind `type`, with `def` narrowed: its `default` and `check` typed. */
export function isKind<K extends SettingKind["type"]>(
  def: AnySettingDef,
  type: K,
): def is SettingOfKind<K> {
  return def.kind.type === type;
}

/**
 * True when `v` is `min` plus a whole number of `step`s. The tolerance absorbs float noise
 * (0.8 + 7 × 0.05 is 1.1500000000000001) and nothing a user could type.
 */
function onStep(v: number, min: number, step: number): boolean {
  const n = (v - min) / step;
  return Math.abs(n - Math.round(n)) < 1e-9;
}

/** The zod schema of a setting: from its kind, plus its check (whose key is the issue message). */
export function schemaOf<D extends AnySettingDef>(def: D): z.ZodType<ValueOf<D>>;
export function schemaOf(def: AnySettingDef): z.ZodType {
  const kind = def.kind;
  let schema: z.ZodType;
  switch (kind.type) {
    case "boolean":
      schema = z.boolean();
      break;
    case "number":
      schema = z
        .number()
        .min(kind.min)
        .max(kind.max)
        .refine((v) => onStep(v, kind.min, kind.step), `not on a step of ${kind.step}`);
      break;
    case "enum": {
      const values = kind.options.map((o) => o.value);
      schema = z.string().refine((v) => values.includes(v), "not one of the options");
      break;
    }
    case "string":
      schema = z.string().max(kind.maxLength);
      break;
    case "json": {
      // a plain-JS extension can still leave it out
      const own = (def as JsonSetting).schema as z.ZodType | undefined;
      if (own === undefined) throw new Error(`setting ${def.id}: a json kind needs a schema`);
      schema = own;
      break;
    }
  }
  // the wide union's check takes nothing; the schema above has already parsed the value
  const check = def.check as ((value: unknown) => string | undefined) | undefined;
  if (check === undefined) return schema;
  return schema.superRefine((value, ctx) => {
    const key = check(value);
    if (key !== undefined) ctx.addIssue({ code: "custom", message: key });
  });
}

/**
 * Checks a declaration and returns it. Throws on an id that isn't `<owner>.<section>.<name>`, a
 * `json` kind without a schema, and a default that fails its own kind or check.
 */
export function defineSetting(def: BooleanSetting): BooleanSetting;
export function defineSetting(def: NumberSetting): NumberSetting;
export function defineSetting(def: EnumSetting): EnumSetting;
export function defineSetting(def: StringSetting): StringSetting;
export function defineSetting<T>(def: JsonSetting<T>): JsonSetting<T>;
export function defineSetting(def: AnySettingDef): AnySettingDef;
export function defineSetting(def: AnySettingDef): AnySettingDef {
  if (!SETTING_ID.test(def.id))
    throw new Error(`setting id "${def.id}" is not <owner>.<section>.<name>`);
  const result = schemaOf(def).safeParse(def.default);
  if (!result.success)
    throw new Error(`setting ${def.id}: the default fails its own rules (${result.error.message})`);
  return def;
}

/**
 * The value to use. Absent: the default, not bad. Present but invalid: the default, and bad (the
 * stored value stays in its file until the user changes the setting). The only way a stored value
 * reaches a `check`.
 */
export function resolveValue<D extends AnySettingDef>(
  def: D,
  raw: unknown,
  present: boolean,
): { value: ValueOf<D>; bad: boolean } {
  const fallback = def.default as ValueOf<D>;
  if (!present) return { value: fallback, bad: false };
  const result = schemaOf(def).safeParse(raw);
  return result.success ? { value: result.data, bad: false } : { value: fallback, bad: true };
}

export function agentAccessOf(def: AnySettingDef): AgentAccess {
  return def.agent ?? "ask";
}

/** The owner prefix of a setting id: `kinetic` in `kinetic.appearance.uiScale`; a bare id is its own owner. */
export function ownerOf(id: string): string {
  const dot = id.indexOf(".");
  return dot === -1 ? id : id.slice(0, dot);
}
