/**
 * What an agent may do, by category (#103): the one fixed list and the one gate. Every agent path
 * (the CLI today) asks `agentAccess` before it acts; the app's own UI never does. Only Kinetic
 * adds a category, with the first action that needs it: an entry in `CATEGORIES` makes its
 * setting, and the action names it (`access` in main/cli-commands.ts). A guard rail, not a
 * security boundary: an agent with a shell can change the files itself (docs/guide/ax.md).
 */
import { joined, quoted, type Sentence, say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import { defineSetting, resolveValue } from "./settings/define.js";
import type { AgentAccess, EnumSetting } from "./settings/types.js";
import { en, type StringKey } from "./strings/index.js";

const CATEGORIES = {
  editing: {
    title: "settings.agents.editing.title",
    description: "settings.agents.editing.description",
    since: "0.32.0",
    default: "allowed",
  },
  exporting: {
    title: "settings.agents.exporting.title",
    description: "settings.agents.exporting.description",
    since: "0.32.0",
    default: "allowed",
  },
  // asked beside another category, when that one's file lies outside the project. It covered saving
  // only at first: an "allowed" from then counts as Ask First, and Allowed has a new value
  outsideFiles: {
    title: "settings.agents.outsideFiles.title",
    description: "settings.agents.outsideFiles.description",
    since: "0.35.0",
    default: "ask",
    allowed: "readAndSave",
    replaced: { allowed: "ask" },
  },
} as const satisfies Record<
  string,
  {
    title: StringKey;
    description: StringKey;
    since: string;
    default: AgentAccess;
    /** What Allowed is stored as, where that isn't "allowed". */
    allowed?: string;
    replaced?: Readonly<Record<string, AgentAccess>>;
  }
>;

type Entry = { title: StringKey; description: StringKey; since: string; default: AgentAccess };
export type AgentAccessCategory = keyof typeof CATEGORIES;
export const AGENT_ACCESS_CATEGORIES = Object.keys(CATEGORIES) as AgentAccessCategory[];

/** The Settings section that holds the categories, and how agents' requests run (#401). */
export const AGENTS_SECTION = "agents";

const optionsOf = (allowed: string): { value: string; title: StringKey }[] => [
  { value: allowed, title: "settings.agents.access.allowed" },
  { value: "ask", title: "settings.agents.access.ask" },
  { value: "blocked", title: "settings.agents.access.blocked" },
];

/** Each category's setting, made from its entry. */
export const AGENT_ACCESS_SETTINGS = Object.fromEntries(
  AGENT_ACCESS_CATEGORIES.map((category) => {
    const { allowed = "allowed", ...entry }: { allowed?: string } & Entry = CATEGORIES[category];
    const def = defineSetting({
      // never rename a category: what the user stored is under the old id, so a renamed one would
      // read as not set, which is its default
      id: `kinetic.agents.${category}`,
      section: AGENTS_SECTION,
      scope: "user",
      kind: { type: "enum", options: optionsOf(allowed) },
      keywords: ["ai", "access", "permission"],
      applies: "live",
      // an agent never changes its own access
      agent: "blocked",
      ...entry,
    });
    return [category, def];
  }),
) as Record<AgentAccessCategory, EnumSetting>;

/** The user's stored settings by id, or why they can't be told (`settings.json is damaged`).
    `busy`: only for now, another program holds the file. */
export type StoredSettings =
  | { values: Readonly<Record<string, unknown>> }
  | { problem: Sentence; busy?: true };

/** What each access setting holds once Kinetic can't tell what the user chose: no choice of theirs,
    so agents are refused and its row shows none chosen until they choose again. */
const CHOOSE_AGAIN = "choose again";

/**
 * `values` for use in place of settings Kinetic lost (a damaged file's backup or defaults): the
 * user may have allowed less since, so every choice must be made again. Blocked stays: nothing is
 * stricter.
 */
export function chooseAgain(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const next = { ...values };
  for (const { id } of Object.values(AGENT_ACCESS_SETTINGS))
    if (next[id] !== ("blocked" satisfies AgentAccess)) next[id] = CHOOSE_AGAIN;
  return next;
}

export const isAccessSetting = (id: string): boolean =>
  Object.values(AGENT_ACCESS_SETTINGS).some((s) => s.id === id);

/** Whether an access setting in `values` holds something that is no choice: agents are refused. */
export const accessUnset = (values: Readonly<Record<string, unknown>>): boolean =>
  Object.values(AGENT_ACCESS_SETTINGS).some(
    (s) => resolveValue(s, values[s.id], Object.hasOwn(values, s.id)).bad,
  );

/** A refusal with what to do about it. */
export type AccessRefusal = Refusal & { fix: Sentence };

/** The gate's answer; anything but "allowed" comes with the refusal to give the agent. */
export type AccessAnswer =
  | { access: "allowed" }
  | { access: "ask" | "blocked"; refusal: AccessRefusal };

/**
 * Whether an agent may do what needs `categories`, one or several: one answer, the strictest of
 * them, whose refusal names every one that says so. No value is the default; a value Kinetic
 * doesn't know, or settings that can't be read, is blocked: a guess could let an agent do what the
 * user turned off.
 */
export function agentAccess(
  categories: AgentAccessCategory | readonly AgentAccessCategory[],
  stored: StoredSettings,
): AccessAnswer {
  const asked = [categories].flat();
  if (asked.length === 0) throw new Error("agentAccess was asked about no category");
  const named = (rows: readonly AgentAccessCategory[]) =>
    say`${joined(
      rows.map((c) => quoted(en[CATEGORIES[c].title].text)),
      " and ",
    )} in Settings > Agents`;
  const refuse = (
    access: "ask" | "blocked",
    code: string,
    message: Sentence,
    fix: Sentence,
  ): AccessAnswer => ({ access, refusal: { code: `agentAccess.${code}`, message, fix } });
  if ("problem" in stored && stored.busy)
    return refuse(
      "blocked",
      "unreadable",
      say`Can't read ${named(asked)} for now: ${stored.problem}.`,
      say`Try again in a moment. If it stays so, tell the user which file is held.`,
    );
  const it = (rows: readonly unknown[]) => (rows.length > 1 ? "them" : "it");
  if ("problem" in stored)
    return refuse(
      "blocked",
      "unreadable",
      say`Can't read ${named(asked)}: ${stored.problem}. Only Kinetic itself repairs it.`,
      say`Ask the user to open Kinetic, then to set ${it(asked)} again in Settings > Agents.`,
    );
  const levels = asked.map((category) => {
    const def = AGENT_ACCESS_SETTINGS[category];
    const raw = stored.values[def.id];
    const { value, bad } = resolveValue(def, raw, Object.hasOwn(stored.values, def.id));
    const level = bad ? "unreadable" : value === "ask" || value === "blocked" ? value : "allowed";
    return { category, raw, level } as const;
  });
  const at = (level: AgentAccess | "unreadable") => levels.filter((l) => l.level === level);
  const names = (rows: typeof levels) => named(rows.map((r) => r.category));
  const are = (rows: typeof levels) => (rows.length > 1 ? "are" : "is");
  const [blocked, unreadable, ask] = [at("blocked"), at("unreadable"), at("ask")];
  if (blocked.length > 0)
    return refuse(
      "blocked",
      "blocked",
      say`${names(blocked)} ${are(blocked)} Blocked: only the user can change that.`,
      say`Tell the user. Don't work around it.`,
    );
  if (unreadable.length > 0)
    return refuse(
      "blocked",
      "unreadable",
      unreadable.every((r) => r.raw === CHOOSE_AGAIN)
        ? say`${names(unreadable)} must be set again: Kinetic repaired its settings and can't tell what the user chose.`
        : say`${names(unreadable)} ${unreadable.length > 1 ? "hold values" : "holds a value"} Kinetic doesn't know. Only the user can set ${it(unreadable)} again.`,
      say`Ask the user to set ${it(unreadable)} again in Settings > Agents.`,
    );
  if (ask.length > 0)
    return refuse(
      "ask",
      "ask",
      say`${names(ask)} ${are(ask)} Ask First: only the user lets an agent do this.`,
      say`Ask the user: they do it themselves in Kinetic, or set ${it(ask)} to Allowed there. A yes in the chat is not enough.`,
    );
  return { access: "allowed" };
}
