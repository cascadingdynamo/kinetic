import type { z } from "zod";

/**
 * Where a setting lives (ADR 0009): `user` (settings.json, follows the user), `machine`
 * (machine.json, this computer only), `project` (project.json's `prefs`, travels with the project
 * and changes as an undoable operation) and `project-local` (`<project>/.kinetic/prefs.json`, this
 * computer's view of one project).
 */
export type Scope = "user" | "machine" | "project" | "project-local";

/**
 * How far an agent may go with a setting, enforced by `main/agent-settings.ts` (`kinetic settings`,
 * later the MCP tools): `allowed` is read and written, `ask` is read but only the user changes it,
 * `blocked` is neither read nor written.
 */
export type AgentAccess = "allowed" | "ask" | "blocked";

/** The Settings dialog's tabs. */
export type Tab = "app" | "project";

export type BooleanKind = { type: "boolean" };
/**
 * A number from `min` to `max` on `step` (counted from `min`). `unit: "%"` means the value is a
 * fraction shown times 100 (1.25 shows as 125%); `"MB"` is shown as is.
 */
export type NumberKind = {
  type: "number";
  min: number;
  max: number;
  step: number;
  unit?: "%" | "MB";
};
/**
 * One option of an enum: its `title` is a strings key, or, for a name that is the same in every
 * language (a language's own name, "Deutsch"), `name` is shown as is and never translated.
 */
export type EnumOption =
  | { value: string; title: string; name?: never }
  | { value: string; name: string; title?: never };
/** One of `options`. */
export type EnumKind = { type: "enum"; options: readonly EnumOption[] };
export type StringKind = { type: "string"; maxLength: number };
/** Any JSON, checked by the setting's own `schema`. It has no control: shown nowhere. */
export type JsonKind = { type: "json" };

/** What a setting holds, as data: it decides the control, the validation and the generated doc. */
export type SettingKind = BooleanKind | NumberKind | EnumKind | StringKind | JsonKind;

/**
 * What every setting declares. `title` and `description` are strings keys (docs/guide/strings.md),
 * never text.
 */
interface SettingBase {
  /** `<owner>.<section>.<name>`. */
  id: string;
  /** The id of the section it shows in. */
  section: string;
  scope: Scope;
  title: string;
  description?: string;
  /** More words that find it in Settings search. */
  keywords?: readonly string[];
  /** When a change takes effect; default "live". */
  applies?: "live" | "restart";
  /**
   * For `applies: "restart"`: which process reads it once at its start, and so which start its
   * value waits for. "page" (default; every extension setting): the window's page, which a page
   * reload starts again (the language). "main": the main process, which only a restart of the app
   * starts again (Output's limits).
   */
  appliesIn?: "page" | "main";
  /** Default "ask". */
  agent?: AgentAccess;
  /**
   * `false`: the row has no reset button, because "the default" is not a neutral choice for
   * this setting (the language is individual: a button offering English would be wrong for
   * someone who doesn't read it). Reset All and Reset {section} still reset it. Default true.
   */
  rowReset?: boolean;
  /**
   * Whether extensions may read it (`api.settings.get`). Every Kinetic setting is readable except
   * those agents may not touch (`agent: "blocked"`); `"read"` opts such a one in.
   */
  extensions?: "read";
  /** The version that added it. */
  since: string;
}

/**
 * A strings key for the error line when the value is wrong, or undefined when it is fine. It gets
 * a value its kind already accepted: never call it directly, use `resolveValue`.
 */
type Check<T> = (value: T) => string | undefined;

export interface BooleanSetting extends SettingBase {
  kind: BooleanKind;
  default: boolean;
  check?: Check<boolean>;
}
export interface NumberSetting extends SettingBase {
  kind: NumberKind;
  default: number;
  check?: Check<number>;
}
export interface EnumSetting extends SettingBase {
  kind: EnumKind;
  default: string;
  /**
   * Stored values from an older Kinetic whose meaning has changed, each with the option it counts
   * as now. The new meaning gets a value of its own, so what is stored says by itself which
   * meaning was chosen.
   */
  replaced?: Readonly<Record<string, string>>;
  check?: Check<string>;
}
export interface StringSetting extends SettingBase {
  kind: StringKind;
  default: string;
  check?: Check<string>;
}
/** A json setting refines in its `schema`, so it has no `check`. */
export interface JsonSetting<T = unknown> extends SettingBase {
  kind: JsonKind;
  default: T;
  schema: z.ZodType<T>;
  check?: never;
}

/**
 * Any setting. Narrow it on `kind.type` with `isKind` to reach the typed `default` and `check`;
 * on the wide union `check` takes nothing a file could hold.
 */
export type AnySettingDef =
  | BooleanSetting
  | NumberSetting
  | EnumSetting
  | StringSetting
  | JsonSetting;

/** The value a setting holds. */
export type ValueOf<D extends AnySettingDef> = D extends JsonSetting<infer T> ? T : D["default"];

/** A section of the Settings dialog. */
export interface SectionDef {
  id: string;
  /** A strings key. */
  title: string;
  tab: Tab;
  /** Sort order within its tab, lowest first. */
  order: number;
  /** Commands it offers, by id: a button each, under its settings (ADR 0018). Kinetic's own
      sections only. */
  actions?: readonly string[];
}
