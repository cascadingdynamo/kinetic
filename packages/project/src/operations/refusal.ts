/**
 * One refusal shape for every agent-facing surface (Task 47): `kinetic apply` now, the extension
 * API and MCP later. A refused operation gives a `Refusal`:
 *
 * - `code`: stable, dotted, never translated (`clip.notFound`, `moveClip.badPayload`,
 *   `<type>.refused` for a plain reason); the UI may translate by code later.
 * - `message`: plain English for an agent, one or two sentences, no stack: what is wrong, the
 *   thing or field it is about, and what would work.
 * - `field`: the payload member at fault (`from`, `put.0.clip.from`), when there is one.
 * - `accepted`: what would be accepted there (the candidates, the nearest free frame, an example
 *   call), when the operation knows it. Never a call that undoes the user's own intent (a lock):
 *   those refusals tell the agent to ask the user instead.
 * - `track`: the id of the track the refusal is about, when the track itself refused (a locked
 *   track, `track.locked`); the app reads it to show that track's lock as the cause.
 * - `conflicts`: an agent write refused for values changed since its read
 *   (`conflict.changedSince`, `conflicts.ts`): each value with what it is now.
 *
 * `validate` and `check` may still answer a plain string: `asRefusal` wraps it as
 * `<type>.refused`. The shared helpers below give the full shape, so every operation that uses
 * them inherits it.
 */

import {
  capitalized,
  joined,
  named,
  pathText,
  type Quoted,
  quoted,
  type Sentence,
  say,
  sliced,
  zodSays,
} from "@kinetic/engine";
import type { z } from "zod";

export interface Refusal {
  code: string;
  /** Kinetic's words: project and agent text in it only `quoted` (`say`). */
  message: Sentence;
  field?: string;
  accepted?: unknown;
  track?: string;
  /** The two clip ids and track name for a localized overlap message. */
  overlap?: { moved: string; other: string; track: string };
  /** Each value changed since the agent's read that its write touches, with its value now. */
  conflicts?: Conflict[];
}

/** A value changed since an agent's read: where it is and what it is now (absent: gone, or no
    value to show: an order "#order", a place "#place", the whole project). */
export interface Conflict {
  clip?: string;
  path: string[];
  now?: unknown;
}

/** What `validate` and `check` answer: null (fine), a plain reason, or a full refusal. */
export type Reason = Sentence | Refusal | null;

export const isRefusal = (r: unknown): r is Refusal =>
  typeof r === "object" &&
  r !== null &&
  typeof (r as Refusal).code === "string" &&
  typeof (r as Refusal).message === "string";

/** True for a reason (a plain string or a refusal), as helpers that find a thing answer when
    they can't. */
export const isReason = (r: unknown): r is string | Refusal =>
  typeof r === "string" || isRefusal(r);

/** A reason as a refusal: a plain string becomes `<type>.refused`. */
export function asRefusal(type: string, r: Sentence | Refusal): Refusal {
  return typeof r === "string" ? { code: `${type}.refused`, message: r } : r;
}

/** The text of a reason (a refusal's message). */
export const reasonText = (r: Sentence | Refusal): Sentence =>
  typeof r === "string" ? r : r.message;

/**
 * A payload of the wrong shape: every issue, each named by where it is once (a message that
 * already starts with the member's name gets the whole path in its place: `put.0.from is bad`,
 * never `put.0.from: from is bad`). `field`: the first issue's place.
 */
export function schemaRefusal(type: string, err: z.ZodError): Refusal {
  const parts = err.issues.map((i) => {
    const path = i.path.map(String);
    const where = pathText(path);
    const last = path.at(-1);
    const said = zodSays(i);
    if (where === "") return said;
    // the message's own words after the member's name, which it starts with
    if (last !== undefined && said.startsWith(`${last} `))
      return say`${where}${sliced(said, last.length)}`;
    return say`${where}: ${said}`;
  });
  const first = err.issues[0] && pathText(err.issues[0].path);
  return {
    code: `${type}.badPayload`,
    message: say`Bad ${named(type)} payload: ${parts.length > 0 ? joined(parts, "; ") : "wrong shape"}`,
    ...(first ? { field: first } : {}),
  };
}

/** How far apart two names are (edits), for listing the closest candidates first. */
export function editDistance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++)
      row[j] = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + (x[i - 1] === y[j - 1] ? 0 : 1),
      );
    prev = row;
  }
  return prev[y.length] as number;
}

/**
 * The refusal for a name that isn't there (`what`: "key", "asset", "modifier type"...): the
 * message names what there is instead (the closest few), `accepted` holds them.
 */
export function notFound(
  code: string,
  what: Sentence,
  id: string,
  names: readonly string[],
  o: { field: string; owner?: Sentence | Quoted; plural?: Sentence; subject?: Sentence },
): Refusal {
  const keep = closest(names, id);
  const shown = names.filter((n) => keep.has(n));
  const plural = o.plural ?? say`${what}s`;
  const subject =
    o.subject ??
    (o.owner
      ? say`${o.owner} has no ${what} ${quoted(id)}.`
      : say`There is no ${what} ${quoted(id)}.`);
  const list =
    shown.length === 0
      ? say`There are no ${plural}.`
      : say`${capitalized(plural)}: ${joined(shown.map(quoted), ", ")}.`;
  return { code, message: say`${subject} ${list}`, field: o.field, accepted: shown };
}

/** The default rules of the refusal lint (owner: exceptions allowed, each with a written and
    counted reason on the documented refusal). */
export const REFUSAL_RULES = ["length", "names", "fix"] as const;
export type RefusalRule = (typeof REFUSAL_RULES)[number];

/** About how long a refusal may be: an agent reads every word of it. */
export const MAX_REFUSAL_LENGTH = 200;

const STACK = /\n\s+at |\bat .+\(.+:\d+:\d+\)/;
const CODE = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;
/** A message that says what would work: a candidate list, a range, or an instruction. */
const FIX =
  /\b(use|give|change|unlock|remove|animate|make|add|move|set|split|name each|instead|first|must|only|expected|one of|like|at least|at most|between|inside|nearest|fix)\b|\d+ to \d+/i;

/**
 * The refusal lint (Task 47). `hard`: what no refusal may do (no code, a stack trace, a `field`
 * that is not a member of the payload: its first part, among `fields`), each in
 * words. `defaults`: the default rules it breaks (`REFUSAL_RULES`): longer than
 * `MAX_REFUSAL_LENGTH`, names neither a quoted thing nor a field (`fields`: the payload's
 * members), says nothing of what would work (no `accepted`, no instruction or range).
 */
export function refusalLint(
  r: Refusal,
  fields: readonly string[],
): { hard: string[]; defaults: RefusalRule[] } {
  const hard: string[] = [];
  if (!CODE.test(r.code)) hard.push("it has no code");
  if (STACK.test(r.message)) hard.push("it shows a stack trace");
  // a field names a member of the payload (its first part: `put.0.clip.from` is `put`)
  const field = r.field?.split(".")[0];
  const fieldOk = field !== undefined && fields.includes(field);
  if (r.field !== undefined && !fieldOk && fields.length > 0)
    hard.push(`its field ${quoted(r.field)} is not a member of the payload`);
  const defaults: RefusalRule[] = [];
  if (r.message.length > MAX_REFUSAL_LENGTH) defaults.push("length");
  const names =
    fieldOk ||
    /"[^"]+"/.test(r.message) ||
    fields.some((f) => new RegExp(`\\b${f}\\b`).test(r.message));
  if (!names) defaults.push("names");
  if (r.accepted === undefined && !FIX.test(r.message)) defaults.push("fix");
  return { hard, defaults };
}

/** At most this many candidates are named in a refusal (the closest to the name asked). */
export const MAX_CANDIDATES = 8;

/** The `MAX_CANDIDATES` names closest to `wanted`, in their own order. */
export function closest(names: readonly string[], wanted: string): Set<string> {
  if (names.length <= MAX_CANDIDATES) return new Set(names);
  const ranked = names
    .map((n, i) => ({ n, i, d: editDistance(n, wanted) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .slice(0, MAX_CANDIDATES);
  return new Set(ranked.map((r) => r.n));
}
