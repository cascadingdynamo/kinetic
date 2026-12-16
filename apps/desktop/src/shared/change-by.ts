/**
 * Who made a change (spec §4.3, Task 47): `you`, an agent by its name (`agent:<name>`, never one
 * "ai": the History shows which agent), an extension by its owner id (an action you started), or
 * another program (`outside`). Agents' changes and other programs' saves are on the `others`
 * track of the history; yours and your extensions' on `you`.
 */
import type { ProjectChangeBy } from "./bridge.js";

/** An agent's name: 1 to 64 letters, digits, spaces and `_ . : @ + -`, not starting or ending with
    a space. Shown in the History's tooltip and kept in crash reports' operation records. */
export const AGENT_NAME = /^[A-Za-z0-9_.:@+-](?:[A-Za-z0-9 _.:@+-]{0,62}[A-Za-z0-9_.:@+-])?$/;

/** `AGENT_NAME` in words, for a refusal of a name that isn't one. */
export const AGENT_NAME_RULE =
  "1 to 64 letters, digits, spaces or _ . : @ + -, not starting or ending with a space";

/** The name `kinetic apply` writes as when it is given none (`--as`). */
export const DEFAULT_AGENT = "kinetic apply";

/** Every `ChangeBy` main accepts from the page, as one pattern. */
export const CHANGE_BY = new RegExp(
  `^(you|outside|extension:[A-Za-z0-9_.-]{1,64}|agent:${AGENT_NAME.source.slice(1, -1)})$`,
);

/** `agent:<name>` for a valid name, else null. */
export function agentBy(name: string): `agent:${string}` | null {
  return AGENT_NAME.test(name) ? `agent:${name}` : null;
}

/** The agent's name in `by`, or undefined when an agent didn't make the change. */
export function agentOf(by: ProjectChangeBy | string): string | undefined {
  return by.startsWith("agent:") ? by.slice("agent:".length) : undefined;
}
