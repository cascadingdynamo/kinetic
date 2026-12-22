import { z } from "zod";
import type {
  AgentAccess,
  AnySettingDef,
  BooleanSetting,
  EnumSetting,
  JsonSetting,
  NumberKind,
  NumberSetting,
  SettingKind,
  StringSetting,
  ValueOf,
} from "./types.js";

/** `<owner>.<section>.<name>`, lower-case owner (plan Global Constraints, ADR 0007). */
const SETTING_ID = /^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+){2,}$/;

/** An "Ask before…" setting's id ends in `.askBefore<Name>` (see `defineAskSetting`). */
const ASK_SETTING_ID = /^[a-z][a-z0-9-]*\.[a-zA-Z0-9-]+\.askBefore[A-Z][a-zA-Z0-9]*$/;

/** Whether `id` is an "Ask before…" setting's. */
export function isAskSettingId(id: string): boolean {
  return ASK_SETTING_ID.test(id);
}

/** Whether `id` has the shape of a setting id (`<owner>.<section>.<name>`). */
export function isSettingId(id: string): boolean {
  return SETTING_ID.test(id);
}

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
 * The step index of `v` (`v` = `min` + n × `step`), or undefined when `v` is off the steps. The
 * tolerance is the float error of computing `n` (0.8 + 7 × 0.05 is 1.1500000000000001), a few
 * units in the last place of `v` and `min` measured in steps: a range of 10⁹ steps still works,
 * and an off-step value is refused even in a huge range (5e11 + 0.4 with step 1).
 */
function stepIndex(v: number, kind: NumberKind): number | undefined {
  const n = (v - kind.min) / kind.step;
  const whole = Math.round(n);
  const floatError = (4 * Number.EPSILON * (Math.abs(v) + Math.abs(kind.min))) / kind.step;
  return Math.abs(n - whole) < 1e-9 + floatError ? whole : undefined;
}

/** `v` moved exactly onto its step, rounded to the step's decimals: 1.2000000000000002 → 1.2. */
function snap(v: number, kind: NumberKind): number {
  const n = stepIndex(v, kind);
  if (n === undefined) return v;
  const exact = kind.min + n * kind.step;
  const decimals = Math.max(decimalsOf(kind.min), decimalsOf(kind.step));
  return Math.min(kind.max, Number(exact.toFixed(Math.min(decimals, 20))));
}

function decimalsOf(x: number): number {
  const [mantissa = "", exponent] = String(x).split("e");
  const places = (mantissa.split(".")[1] ?? "").length - Number(exponent ?? 0);
  return Math.max(0, places);
}

/** Throws when a number kind can't work: a step that isn't above 0, bad bounds, an unreachable max. */
function checkNumberKind(id: string, kind: NumberKind): void {
  if (!(kind.step > 0) || !Number.isFinite(kind.step))
    throw new Error(`setting ${id}: step must be above 0 (got ${kind.step})`);
  if (!Number.isFinite(kind.min) || !Number.isFinite(kind.max))
    throw new Error(`setting ${id}: min and max must be numbers (got ${kind.min}, ${kind.max})`);
  if (kind.min > kind.max)
    throw new Error(`setting ${id}: min is above max (${kind.min} > ${kind.max})`);
  if (stepIndex(kind.max, kind) === undefined)
    throw new Error(
      `setting ${id}: max ${kind.max} is not on a step of ${kind.step} from ${kind.min}`,
    );
}

/** The most a string setting's value may take as JSON, in UTF-8 bytes, escapes included: main's
    cap for an extension's value (`MAX_VALUE_BYTES` in `apps/desktop/src/main/settings.ts`). */
export const MAX_STRING_VALUE_BYTES = 64 * 1024;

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
        .refine((v) => stepIndex(v, kind) !== undefined, `not on a step of ${kind.step}`);
      break;
    case "enum": {
      const values = kind.options.map((o) => o.value);
      schema = z.string().refine((v) => values.includes(v), "not one of the options");
      break;
    }
    case "string":
      // measured as main stores it too: an escaped character takes up to 6 bytes
      schema = z
        .string()
        .max(kind.maxLength)
        .refine(
          (v) => new TextEncoder().encode(JSON.stringify(v)).length <= MAX_STRING_VALUE_BYTES,
          `longer than ${MAX_STRING_VALUE_BYTES / 1024} KiB as JSON`,
        );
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

/** Each option has a value of its own and either a `title` (a strings key) or a `name`. */
function checkEnumKind(id: string, kind: EnumSetting["kind"]): void {
  const seen = new Set<string>();
  for (const o of kind.options) {
    if (seen.has(o.value)) throw new Error(`setting ${id}: the option "${o.value}" is there twice`);
    seen.add(o.value);
    const title = typeof o.title === "string" && o.title !== "";
    const name = typeof o.name === "string" && o.name !== "";
    if (title === name)
      throw new Error(
        `setting ${id}: the option "${o.value}" needs a title key or a name, not both`,
      );
  }
}

/**
 * Checks a declaration and returns it. Throws on an id that isn't `<owner>.<section>.<name>`, a
 * `json` kind without a schema, an enum option that is there twice or has neither or both of
 * `title` and `name`, and a default that fails its own kind or check.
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
  if (isKind(def, "number")) checkNumberKind(def.id, def.kind);
  if (isKind(def, "enum")) checkEnumKind(def.id, def.kind);
  const result = schemaOf(def).safeParse(def.default);
  if (!result.success)
    throw new Error(`setting ${def.id}: the default fails its own rules (${result.error.message})`);
  return def;
}

declare const askBrand: unique symbol;
/**
 * A setting made by `defineAskSetting` and nothing else: a boolean typed with a brand that only
 * that function can give, so `confirmEdit` takes it without checking an id string at run time.
 */
export type AskSetting = BooleanSetting & { readonly [askBrand]: true };

/**
 * The "Ask before <name>" setting of a confirmation that offers "Don't ask again": a user
 * boolean, default true, in the settings section `section` of the area that asks (a guard test checks that the code that
 * names it with `askSetting:` lives in that area), with the id
 * `<owner>.<section>.askBefore<Name>`. Only `confirmEdit` (ui/look/kit/confirm.tsx) takes it, and
 * a guard test fails for one no `confirmEdit` names. `title` is the setting's strings key.
 */
export function defineAskSetting(args: {
  owner: string;
  section: string;
  /** UpperCamel: "DeleteClips". */
  name: string;
  title: string;
  since: string;
  description?: string;
}): AskSetting {
  const { owner, section, name, title, since, description } = args;
  return defineSetting({
    id: `${owner}.${section}.askBefore${name}`,
    section,
    scope: "user",
    kind: { type: "boolean" },
    default: true,
    title,
    since,
    ...(description !== undefined ? { description } : {}),
  } as BooleanSetting) as AskSetting;
}

/** The option that a stored value of an older meaning counts as now (`EnumSetting.replaced`). */
export function replacedValue(def: AnySettingDef, raw: unknown): string | undefined {
  if (!isKind(def, "enum") || typeof raw !== "string" || !def.replaced) return undefined;
  return Object.hasOwn(def.replaced, raw) ? def.replaced[raw] : undefined;
}

/**
 * The value to use. Absent: the default, not bad. Present but invalid: the default, and bad (the
 * stored value stays in its file until the user changes the setting). The only way a stored value
 * reaches a `check`. A number is snapped exactly onto its step (1.2000000000000002 → 1.2); the
 * schema stays a plain check, with no transform.
 */
export function resolveValue<D extends AnySettingDef>(
  def: D,
  raw: unknown,
  present: boolean,
): { value: ValueOf<D>; bad: boolean } {
  const fallback = def.default as ValueOf<D>;
  if (!present) return { value: fallback, bad: false };
  const result = schemaOf(def).safeParse(replacedValue(def, raw) ?? raw);
  if (!result.success) return { value: fallback, bad: true };
  // a number within the step tolerance is stored as it came, and used exactly on its step
  const value = isKind(def, "number") ? snap(result.data as number, def.kind) : result.data;
  return { value: value as ValueOf<D>, bad: false };
}

/** Whether its row offers a reset button (`rowReset`). */
export function hasRowReset(def: AnySettingDef): boolean {
  return def.rowReset !== false;
}

export function agentAccessOf(def: AnySettingDef): AgentAccess {
  return def.agent ?? "ask";
}

/** The owner prefix of a setting id: `kinetic` in `kinetic.appearance.uiScale`; a bare id is its own owner. */
export function ownerOf(id: string): string {
  const dot = id.indexOf(".");
  return dot === -1 ? id : id.slice(0, dot);
}
