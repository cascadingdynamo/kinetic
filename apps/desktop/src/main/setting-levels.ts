/**
 * What a setting's own level (`agentAccessOf`) refuses an agent: for `kinetic settings` and the
 * tools like it (agent-settings.ts), and for a `setProjectPref` among an agent's edits (#406,
 * cli-apply.ts). The operation itself asks nothing, as the app uses it too.
 */
import type { Refusal } from "@kinetic/project";
import { CORE_SECTIONS, CORE_SETTINGS } from "../shared/settings/core.js";
import { agentAccessOf } from "../shared/settings/define.js";
import type { AnySettingDef } from "../shared/settings/types.js";
import { en } from "../shared/strings/index.js";

/** The shared `Refusal`, always with what to do about it. */
export interface SettingsRefusal extends Refusal {
  fix: string;
  /** The system's error code when the disk refused the write. */
  errno?: string;
}

/** English words of a strings key (agents read English); any other text as it is. */
export const english = (key: string): string =>
  Object.hasOwn(en, key) ? en[key as keyof typeof en].text : key;

export const sectionOf = (def: AnySettingDef) => CORE_SECTIONS.find((s) => s.id === def.section);

export function blocked(def: AnySettingDef): SettingsRefusal {
  return {
    code: "setting.blocked",
    message: `${def.id} ("${english(def.title)}") is closed to agents: it can't be read or changed here.`,
    field: "id",
    fix: "Leave it alone. Only the user reads and changes it, in Kinetic.",
  };
}

function askFirst(def: AnySettingDef): SettingsRefusal {
  const title = english(def.title);
  const section = sectionOf(def);
  const where = section
    ? `${section.tab === "project" ? "Project" : "App"} tab, ${english(section.title)}`
    : def.section;
  // a json setting has no row in the dialog
  const how =
    def.kind.type === "json"
      ? `they change "${title}" in Kinetic itself (it has no row in Settings)`
      : `they change "${title}" in Settings (${where})`;
  return {
    code: "setting.askFirst",
    message: `Only the user changes ${def.id} ("${title}"): an agent may read it, not write it.`,
    field: "id",
    fix: `Ask the user. If they agree, ${how}.`,
  };
}

/** Why an agent may not write `def`, or null. */
export function writeRefusal(def: AnySettingDef): SettingsRefusal | null {
  const access = agentAccessOf(def);
  if (access === "blocked") return blocked(def);
  return access === "allowed" ? null : askFirst(def);
}

/** The same for the setting `id`. shortcut: an extension's setting is known only in the app's
    window, so its level isn't asked here; read it from the extension once one marks a project
    setting "ask" or "blocked" */
export function prefRefusal(id: string): SettingsRefusal | null {
  const def = CORE_SETTINGS.find((d) => d.id === id);
  return def ? writeRefusal(def) : null;
}
