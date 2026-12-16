/**
 * What an agent may do, by category (#103): the one fixed list and the one gate. Every agent path
 * (the CLI today) asks `agentAccess` before it acts; the app's own UI never does. Only Kinetic
 * adds a category, with the first action that needs it: an entry in `CATEGORIES` makes its
 * setting, and the action names it (`access` in main/cli-commands.ts). A guard rail, not a
 * security boundary: an agent with a shell can change the files itself (docs/guide/ax.md).
 */
import type { Refusal } from "@kinetic/project";
import { defineSetting, resolveValue } from "./settings/define.js";
import type { AgentAccess, EnumSetting } from "./settings/types.js";
import { en, type StringKey } from "./strings/index.js";

const CATEGORIES = {
  editing: {
    title: "settings.agents.editing.title",
    description: "settings.agents.editing.description",
    since: "0.32.0",
  },
  exporting: {
    title: "settings.agents.exporting.title",
    description: "settings.agents.exporting.description",
    since: "0.32.0",
  },
} as const satisfies Record<string, { title: StringKey; description: StringKey; since: string }>;

export type AgentAccessCategory = keyof typeof CATEGORIES;
export const AGENT_ACCESS_CATEGORIES = Object.keys(CATEGORIES) as AgentAccessCategory[];

/** The Settings section that holds the categories and nothing else. */
export const AGENTS_SECTION = "agents";

const OPTIONS: { value: AgentAccess; title: StringKey }[] = [
  { value: "allowed", title: "settings.agents.access.allowed" },
  { value: "ask", title: "settings.agents.access.ask" },
  { value: "blocked", title: "settings.agents.access.blocked" },
];

/** Each category's setting, made from its entry. */
export const AGENT_ACCESS_SETTINGS = Object.fromEntries(
  AGENT_ACCESS_CATEGORIES.map((category) => [
    category,
    defineSetting({
      // never rename a category: what the user stored is under the old id, so a renamed one would
      // read as not set, which is Allowed
      id: `kinetic.agents.${category}`,
      section: AGENTS_SECTION,
      scope: "user",
      kind: { type: "enum", options: OPTIONS },
      default: "allowed",
      keywords: ["ai", "access", "permission"],
      applies: "live",
      // an agent never changes its own access
      agent: "blocked",
      ...CATEGORIES[category],
    }),
  ]),
) as Record<AgentAccessCategory, EnumSetting>;

/** The user's stored settings by id, or why they can't be told (`settings.json is damaged`). */
export type StoredSettings = { values: Readonly<Record<string, unknown>> } | { problem: string };

/** The gate's answer; anything but "allowed" comes with the refusal to give the agent. */
export type AccessAnswer = { access: "allowed" } | { access: "ask" | "blocked"; refusal: Refusal };

/**
 * Whether an agent may do what `category` covers. No value is the default; a value Kinetic doesn't
 * know, or settings that can't be read, is blocked: a guess could let an agent do what the user
 * turned off.
 */
export function agentAccess(category: AgentAccessCategory, stored: StoredSettings): AccessAnswer {
  const def = AGENT_ACCESS_SETTINGS[category];
  const setting = `"${en[CATEGORIES[category].title].text}" in Settings > Agents`;
  const refuse = (access: "ask" | "blocked", code: string, message: string): AccessAnswer => ({
    access,
    refusal: { code: `agentAccess.${code}`, message },
  });
  if ("problem" in stored)
    return refuse(
      "blocked",
      "unreadable",
      `Can't read ${setting}: ${stored.problem}. Ask the user to open Kinetic, which repairs the file or says what to fix.`,
    );
  const { value, bad } = resolveValue(
    def,
    stored.values[def.id],
    Object.hasOwn(stored.values, def.id),
  );
  if (bad)
    return refuse(
      "blocked",
      "unreadable",
      `${setting} holds a value Kinetic doesn't know. Ask the user to set it again.`,
    );
  switch (value as AgentAccess) {
    case "allowed":
      return { access: "allowed" };
    case "ask":
      return refuse(
        "ask",
        "ask",
        `${setting} is Ask First. Ask the user: they can do this themselves in Kinetic, or change the setting to Allowed.`,
      );
    case "blocked":
      return refuse(
        "blocked",
        "blocked",
        `${setting} is Blocked: the user doesn't let agents do this. Only they can change it. Tell them, and don't work around it.`,
      );
  }
}
