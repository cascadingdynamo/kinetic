/**
 * `list_settings` and `set_setting`: Kinetic's own settings, by the functions `kinetic settings`
 * runs on (agent-settings.ts), which hold every rule. Here are only the short form, the search and
 * the pages.
 */
import { say } from "@kinetic/engine";
import { isRefusal } from "@kinetic/project";
import { z } from "zod";
import { revisionOf } from "../../revision-of.js";
import { MAX_ANSWER, MAX_OLD_VALUE, sizeOf } from "../budgets.js";
import { cut } from "../items.js";
import { quote } from "../quote.js";
import { fixFor } from "../run-tool.js";
import { defineTool, SET_SETTING, type SettingsReader } from "../tool.js";

/** A longer value is given only for its setting alone. */
const MAX_LISTED_VALUE = 500;
/** What `more` takes, at most. */
const MORE = 300;

const project = z.string().optional();

const listInput = z.strictObject({
  project: project.describe(
    "The project's folder, for the values kept per project. May be left out while the server has one project.",
  ),
  query: z
    .string()
    .min(1)
    .optional()
    .describe("Only settings whose id or name has all of these words."),
  setting_id: z
    .string()
    .min(1)
    .optional()
    .describe("One setting, with everything about it: its id, as the list gives it."),
  cursor: z
    .string()
    .min(1)
    .optional()
    .describe("The next page: the cursor from `more`, with the same other arguments."),
});

const entry = z.strictObject({
  id: z.string(),
  name: z.string(),
  access: z.enum(["allowed", "ask", "blocked"]),
  value: z.unknown().optional(),
  no_value: z.enum(["blocked", "needs_project", "unreadable", "long"]).optional(),
  note: z.string().optional(),
  description: z.string().optional(),
  section: z.string().optional(),
  scope: z.string().optional(),
  accepted: z.unknown().optional(),
  default: z.unknown().optional(),
  stored: z.boolean().optional(),
  stored_is_unusable: z.literal(true).optional(),
  needs_restart: z.boolean().optional(),
});
const listOutput = z.strictObject({
  settings: z.array(entry),
  problems: z.array(z.string()).optional(),
  more: z.strictObject({ settings_left: z.int(), cursor: z.string(), how: z.string() }).optional(),
});

type Entry = Awaited<ReturnType<SettingsReader["list"]>>["settings"][number];
/** An agent took `blocked` on Agent Edits for its value: that editing is forbidden. */
const CLOSED =
  "These tools can't read or change this setting. That doesn't say what the user chose in it.";
const NO_VALUE = {
  blocked: "blocked",
  needsProject: "needs_project",
  unreadable: "unreadable",
} as const;

function shown(s: Entry, room: number): z.output<typeof entry> {
  const named = { id: s.id, name: s.title, access: s.access };
  if (s.noValue)
    return {
      ...named,
      no_value: NO_VALUE[s.noValue],
      ...(s.noValue === "blocked" ? { note: CLOSED } : {}),
    };
  return sizeOf(s.value) > room ? { ...named, no_value: "long" } : { ...named, value: s.value };
}

/** One setting with all there is to know. shortcut: a value over the larger budget isn't shown;
    give it in parts once a setting an agent needs holds that much. */
function whole(s: Entry): z.output<typeof entry> {
  const about = {
    ...(s.description ? { description: s.description } : {}),
    section: s.section,
    scope: s.scope,
    accepted: s.accepts,
    default: s.default,
    ...(s.stored === undefined ? {} : { stored: s.stored }),
    ...(s.bad ? { stored_is_unusable: true as const } : {}),
    needs_restart: s.applies === "restart",
  };
  return { ...shown(s, MAX_ANSWER.detailed - sizeOf(about) - MORE), ...about };
}

export const listSettings = defineTool({
  name: "list_settings",
  owner: "kinetic",
  purpose: "See the settings",
  resource: "Kinetic's settings",
  access: "reads",
  description: [
    "Lists Kinetic's own settings with their values: how the app looks and works, not what is in a video.",
    "",
    "- Without arguments: every setting's id, name, value and `access`.",
    '- `query` narrows that list: {"query":"time"}.',
    '- `setting_id` gives one with what it does, the values it takes, its default and whether a value is stored: {"setting_id":"kinetic.editing.timeFormat"}. Do this before you change one.',
    "",
    "How to read the answer:",
    "- `access` is what these tools do: `allowed` reads and changes it, `ask` changes it only after Kinetic's question is answered with Allow Once, `blocked` gives its name only. It is about the setting, never about what the setting controls: `blocked` on Agent Edits doesn't mean that you may not edit. If the user limited edits or exports, those tools refuse or Kinetic asks the user.",
    "- `no_value` says why a value is missing. `blocked`: as above. `needs_project`: give `project`. `unreadable`: see `problems`. `long`: ask for it alone with `setting_id`; if it is missing there too, it is too long to show.",
    "- `more` is there when the list goes on: call list_settings again with the same arguments and its `cursor`.",
    "",
    "The video's own settings (size, frames per second) are in the project: use find.",
  ].join("\n"),
  input: listInput,
  output: listOutput,
  hints: { readOnly: true, destructive: false },
  example: { query: "time" },
  evals: ["set-the-play-range"],
  async run(given, { project, settings }) {
    const { query, cursor } = given;
    if (given.setting_id !== undefined && (query !== undefined || cursor !== undefined))
      return {
        code: "setting.idAlone",
        message: say`\`setting_id\` gives one setting, not the list. Give it without \`query\` and \`cursor\`.`,
        field: query === undefined ? "cursor" : "query",
        fix: say`Give \`setting_id\` without them, or leave it out to go through the list.`,
      };
    const found = await project(given.project);
    if (isRefusal(found) && given.project !== undefined) return found;
    const dir = typeof found === "string" ? found : undefined;
    const wrong = isRefusal(found) && found.code !== "project.needed" ? found : null;
    if (given.setting_id !== undefined) {
      const r = await settings.get(given.setting_id, dir);
      if (r.ok) return { settings: [whole(r.setting)] };
      return (r.refusal.code === "setting.needsProject" && wrong) || r.refusal;
    }
    const { settings: all, unreadable } = await settings.list(dir);
    const words = (query ?? "").toLowerCase().split(/\s+/);
    const list = all
      .filter((s) => words.every((w) => `${s.id} ${s.title}`.toLowerCase().includes(w)))
      .map((s) =>
        shown(
          wrong && s.noValue === "needsProject" ? { ...s, noValue: "unreadable" } : s,
          MAX_LISTED_VALUE,
        ),
      );
    // the cursor says where to go on, and in which list
    const id = revisionOf(Buffer.from(JSON.stringify(list.map((s) => s.id))));
    const [, of, from] = /^cur_([0-9a-f]{16})_(\d{1,9})$/.exec(cursor ?? "") ?? [];
    const start = Number(from ?? 0);
    if (cursor !== undefined && (of !== id || start >= list.length))
      return {
        code: "setting.cursorGone",
        message: say`${quote(cursor, 60)} doesn't fit this list. Use list_settings without it first.`,
        field: "cursor",
        fix: say`Call list_settings again without \`cursor\`, then go on from the cursor it gives.`,
      };
    const problems = [...unreadable, ...(wrong ? [wrong] : [])].map((r) =>
      cut(
        `${r.message} ${fixFor(r.code, { input: listInput }) ?? ("fix" in r ? r.fix : "")}`.trim(),
        700,
      ),
    );
    const head = problems.length > 0 ? { problems } : {};
    let used = sizeOf(head) + MORE;
    const rest = list.slice(start);
    const fits = rest.findIndex((s) => {
      used += sizeOf(s) + 1;
      return used > MAX_ANSWER.concise;
    });
    if (fits === -1) return { settings: rest, ...head };
    return {
      settings: rest.slice(0, fits),
      ...head,
      more: {
        settings_left: rest.length - fits,
        cursor: `cur_${id}_${start + fits}`,
        how: "Call list_settings again with the same arguments and this cursor. Or narrow the list with query.",
      },
    };
  },
});

const setInput = z.strictObject({
  setting_id: z.string().min(1).describe("The setting's id, as list_settings gives it."),
  value: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.null(),
      z.array(z.unknown()),
      z.record(z.string(), z.unknown()),
    ])
    .optional()
    .describe("The new value, one that fits `accepted` in list_settings."),
  reset: z.literal(true).optional().describe("true, in place of `value`: back to the default."),
  project: project.describe(
    "The project's folder, for a setting kept per project. May be left out while the server has one project.",
  ),
  read_id: z
    .string()
    .optional()
    .describe("Only for a setting with the scope `project`: the newest `read_id` a find gave you."),
  request_id: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "Only for a setting with the scope `project`: the name you gave the user's request in `edit`, so that History undoes them as one.",
    ),
});

const setOutput = z.strictObject({
  setting: z.strictObject({ id: z.string(), name: z.string() }),
  old_value: z.unknown().optional(),
  no_old_value: z.literal("long").optional(),
  old_was_default: z.boolean(),
  new_value: z.unknown().optional(),
  no_new_value: z.literal("long").optional(),
  written: z.boolean(),
  restart: z.boolean(),
  note: z.string().optional(),
});

export const setSetting = defineTool({
  name: SET_SETTING,
  owner: "kinetic",
  purpose: "Change a setting",
  resource: "Kinetic's settings",
  // the setting decides, in the function that writes it
  access: () => null,
  description: [
    "Changes one of Kinetic's own settings, or resets it to its default. Only when the user asked for it: most settings hold for every project. For the video's own settings (size, frames per second) use edit.",
    "",
    '- Read it first with list_settings: {"setting_id":"kinetic.editing.timeFormat"} says what it does and which values it takes.',
    "- Give `value`, or `reset: true`.",
    "- Where `access` is `ask`, Kinetic asks first, and refuses when your app can't show its question. Where it is `blocked`, this tool changes nothing.",
    "- The answer has `old_value`: tell the user what it was. Undo in Kinetic doesn't bring it back, except for a setting with the scope `project`. To put it back, set it again, or reset it when `old_was_default` is true. `no_old_value` and `no_new_value` say `long` where one was too long to give.",
    "- `restart` is true when the change waits until Kinetic is started again. `note` says when it shows.",
  ].join("\n"),
  input: setInput,
  output: setOutput,
  hints: { readOnly: false, destructive: true },
  example: { setting_id: "kinetic.editing.timeFormat", value: "frames" },
  evals: ["set-the-play-range"],
  async run({ setting_id, value, reset, project, read_id, request_id }, { can }) {
    if (!can.setting) throw new Error("set_setting was given no power to set one");
    if ((value === undefined) === (reset === undefined))
      return {
        code: "setting.valueOrReset",
        message: say`Give a new \`value\`, or \`reset: true\` for the default: one of the two.`,
        field: "value",
        fix: say`Give exactly one of \`value\` and \`reset\`.`,
      };
    const r = await can.setting(setting_id, reset ? null : { value }, {
      project,
      readId: read_id,
      request: request_id,
    });
    if (isRefusal(r)) return r;
    return {
      setting: { id: r.setting.id, name: r.setting.title },
      ...(sizeOf(r.before.value) > MAX_OLD_VALUE
        ? { no_old_value: "long" as const }
        : { old_value: r.before.value }),
      old_was_default: !r.before.stored,
      ...(sizeOf(r.setting.value) > MAX_LISTED_VALUE
        ? { no_new_value: "long" as const }
        : { new_value: r.setting.value }),
      written: r.written,
      restart: r.restart,
      ...(r.note ? { note: r.note } : {}),
    };
  },
});
