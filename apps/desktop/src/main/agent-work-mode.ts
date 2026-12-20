/**
 * How an agent's request runs (#401): straight into the project, or as a draft the creator reviews.
 * The one decision for every agent path. An agent may always ask for a draft; only the creator
 * lets a request edit directly while their default is Prepare Draft. A request keeps the mode it
 * started in. Whatever can't be told never becomes a direct edit.
 */
import { type Sentence, say } from "@kinetic/engine";
import type { AccessRefusal, StoredSettings } from "../shared/agent-access.js";
import { coreSetting, WORK_MODE_ID } from "../shared/settings/core.js";
import { resolveValue } from "../shared/settings/define.js";

export { WORK_MODE_ID };
export type WorkMode = "direct" | "draft";

const refuse = (code: string, message: Sentence, fix: Sentence): AccessRefusal => ({
  code: `workMode.${code}`,
  message,
  fix,
});

/** For a write a draft can't hold: a setting kept in project.json. */
export const SETTING_NOT_IN_DRAFT: AccessRefusal = refuse(
  "settingNotInDraft",
  say`A setting kept in project.json can't join a draft, and this request is one.`,
  say`Ask the user to change it in Kinetic.`,
);

/** For a way in that can't prepare a draft yet: the command line. */
export const NO_DRAFT_HERE: AccessRefusal = refuse(
  "noDraftHere",
  say`The user chose Prepare Draft in Settings > Agents, and the command line can't prepare a draft.`,
  say`Make the change with the edit tool of Kinetic's MCP server, or ask the user to choose Edit Directly there.`,
);

/** `asked`: the agent's `mode`. `bound`: the mode the request already runs in. */
export function workModeOf({
  asked,
  stored,
  bound,
}: {
  asked?: WorkMode;
  stored: StoredSettings;
  bound?: WorkMode;
}): { mode: WorkMode } | AccessRefusal {
  if (bound && asked && asked !== bound)
    return refuse(
      "bound",
      bound === "draft"
        ? say`This request is a draft: it can't edit directly.`
        : say`This request already edited directly: it can't become a draft.`,
      bound === "draft"
        ? say`Send the edit without \`mode\` to add it to the draft.`
        : say`Use a new request_id for a draft.`,
    );
  if (bound) return { mode: bound };
  if (asked === "draft") return { mode: "draft" };
  const def = coreSetting(WORK_MODE_ID, "enum");
  const value =
    "values" in stored
      ? resolveValue(def, stored.values[WORK_MODE_ID], Object.hasOwn(stored.values, WORK_MODE_ID))
      : { value: undefined, bad: true };
  if (value.bad)
    return refuse(
      "unreadable",
      say`Kinetic can't tell whether the user chose Edit Directly or Prepare Draft in Settings > Agents.`,
      say`Send the edit with \`mode\` "draft", or ask the user to choose Agent Work again there.`,
    );
  if (asked === "direct" && value.value === "draft")
    return refuse(
      "creatorOnly",
      say`The user chose Prepare Draft in Settings > Agents: only they can let a request edit directly.`,
      say`Send the edit without \`mode\` to prepare a draft. Or ask the user to choose Edit Directly there.`,
    );
  return { mode: asked ?? (value.value as WorkMode) };
}
