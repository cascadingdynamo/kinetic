import type { z } from "zod";

/**
 * Where a setting lives (ADR 0009): `user` (settings.json, follows the user), `machine`
 * (machine.json, this computer only), `project` (project.json's `prefs`, travels with the project
 * and changes as an undoable operation) and `project-local` (`<project>/.kinetic/prefs.json`, this
 * computer's view of one project).
 */
export type Scope = "user" | "machine" | "project" | "project-local";

/** How far an agent may change a setting. Declared only: nothing enforces it yet. */
export type AgentAccess = "allowed" | "ask" | "blocked";

/** The Settings dialog's tabs. */
export type Tab = "app" | "project";

/**
 * What a setting holds, as data: it decides the control, the validation and the generated doc.
 * `json` has no control: it is shown nowhere and needs its own `schema`.
 */
export type SettingKind =
  | { type: "boolean" }
  | { type: "number"; min: number; max: number; step: number; unit?: "%" | "MB" }
  | { type: "enum"; options: readonly { value: string; title: string }[] }
  | { type: "string"; maxLength: number }
  | { type: "json" };

/**
 * One setting. `title`, `description`, each enum option's `title` and what `check` returns are
 * strings keys (docs/guide/strings.md), never text.
 */
export interface SettingDef<T = unknown> {
  /** `<owner>.<section>.<name>`. */
  id: string;
  /** The id of the section it shows in. */
  section: string;
  scope: Scope;
  kind: SettingKind;
  default: T;
  title: string;
  description?: string;
  /** More words that find it in Settings search. */
  keywords?: readonly string[];
  /** A strings key for the error line when the value is wrong, or undefined when it is fine. */
  check?: (value: T) => string | undefined;
  /** When a change takes effect; default "live". */
  applies?: "live" | "restart";
  /** Default "ask". */
  agent?: AgentAccess;
  /** The version that added it. */
  since: string;
  /** Only for the `json` kind. */
  schema?: z.ZodType<T>;
}

/** A section of the Settings dialog. */
export interface SectionDef {
  id: string;
  /** A strings key. */
  title: string;
  tab: Tab;
  /** Sort order within its tab, lowest first. */
  order: number;
}
