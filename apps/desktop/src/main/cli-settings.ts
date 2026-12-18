/** `kinetic settings`: the command line's side of `agent-settings.ts` (text in, text or JSON out). */
import { fileNamed, quoted } from "@kinetic/engine";
import type { AnySettingDef } from "../shared/settings/types.js";
import {
  type AgentSettingsOptions,
  getSetting,
  listSettings,
  type Refused,
  resetSetting,
  type SettingEntry,
  type SettingsRefusal,
  type SettingWritten,
  setSetting,
} from "./agent-settings.js";

/** What the command prints: `json` (its own fields), or the `refusal`, and either as `text`. */
export type SettingsOutput = { text: string } & (
  | { ok: true; json: Record<string, unknown> }
  | { ok: false; refusal: SettingsRefusal }
);

/** A typed value: text and choices as they are, anything else as JSON (text that isn't JSON stays
    text, which the setting's schema then refuses). */
export function valueFromText(def: AnySettingDef | undefined, text: string): unknown {
  if (def?.kind.type === "string" || def?.kind.type === "enum") return text;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

const NO_VALUE = {
  blocked: "(closed to agents)",
  needsProject: "(needs --project <dir>)",
  unreadable: "(its file can't be read)",
} as const;

const shown = (v: { value?: unknown; stored?: boolean }) =>
  `${JSON.stringify(v.value)}${v.stored ? "" : " (default)"}`;

function line(s: SettingEntry): string {
  const value = s.noValue
    ? NO_VALUE[s.noValue]
    : `${shown(s)}${s.bad ? " (the stored value can't be used)" : ""}`;
  return `${s.id} = ${value}\n  ${s.title}, in ${s.section}; ${s.scope}, agents: ${s.access}`;
}

const refusalText = (r: SettingsRefusal) =>
  [
    `Refused (${r.code}): ${r.message}`,
    ...(r.accepted === undefined ? [] : [`Accepted: ${JSON.stringify(r.accepted)}`]),
    `Fix: ${r.fix}`,
  ].join("\n");

const refused = ({ refusal }: Refused): SettingsOutput => ({
  ok: false,
  refusal,
  text: refusalText(refusal),
});

function written(r: SettingWritten): SettingsOutput {
  const { setting, note, restart, change, before } = r;
  const snapshot = change ? { snapshot: change.snapshot ?? null } : {};
  const text = [line(setting), r.written ? `Before: ${shown(before)}` : "Nothing had to change."];
  if (note) text.push(note);
  if (change?.snapshot)
    text.push(
      "path" in change.snapshot
        ? `Snapshot before the change: ${fileNamed(change.snapshot.path)}`
        : `No snapshot was taken: ${quoted(change.snapshot.notTaken)}`,
    );
  return {
    ok: true,
    json: { setting, before, written: r.written, restart, ...(note ? { note } : {}), ...snapshot },
    text: text.join("\n"),
  };
}

/** Runs `settings <action> [<id>] [<value>]` (already parsed by the command table). */
export async function runSettings(
  pos: Record<string, string>,
  o: AgentSettingsOptions,
): Promise<SettingsOutput> {
  const id = pos.id ?? "";
  switch (pos.action) {
    case "list": {
      const { settings, unreadable } = await listSettings(o);
      return {
        ok: true,
        json: { settings, unreadable },
        text: [...settings.map(line), ...unreadable.map(refusalText)].join("\n"),
      };
    }
    case "get": {
      const r = await getSetting(id, o);
      return r.ok ? { ok: true, json: { setting: r.setting }, text: line(r.setting) } : refused(r);
    }
    default: {
      const def = o.settings.find((d) => d.id === id);
      const r =
        pos.action === "set"
          ? await setSetting(id, valueFromText(def, pos.value ?? ""), o)
          : await resetSetting(id, o);
      return r.ok ? written(r) : refused(r);
    }
  }
}
