/** What the draft review dialog shows and sends (#401), apart from React so it can be tested. */
import { sameDocument } from "@kinetic/project";
import type { DraftChoice, DraftReview } from "../../shared/bridge.js";
import { isObj } from "../../shared/names-before.js";
import { currentLocale } from "../../shared/strings/index.js";

export type RowKind = "take" | "both" | "blocked" | "unchanged";
export interface Row {
  index: number;
  kind: RowKind;
  /** "take": goes in; "both": the agent's value is taken (else yours stays). */
  on: boolean;
  /** Blocked: the row left out before it that alone keeps it out, when replay found one. */
  needs?: number;
  current?: unknown;
  proposed?: unknown;
}

/** One row per proposed call, in order. */
export function rowsOf(review: DraftReview): Row[] {
  return review.steps.map(({ change }, index): Row => {
    if (change.status === "conflict")
      return {
        index,
        kind: "both",
        on: false,
        current: change.field.current,
        proposed: change.field.proposed,
      };
    if (change.status === "selected" && change.field)
      return {
        index,
        kind: "both",
        on: true,
        current: change.field.current,
        proposed: change.field.proposed,
      };
    if (change.status === "selected") return { index, kind: "take", on: true };
    if (change.status === "skipped") return { index, kind: "take", on: false };
    if (change.status === "blocked")
      return {
        index,
        kind: "blocked",
        on: false,
        ...(change.needs === undefined ? {} : { needs: change.needs }),
      };
    return { index, kind: "unchanged", on: false };
  });
}

export const rateOf = (doc: unknown) =>
  isObj(doc) && isObj(doc.settings) && typeof doc.settings.fps === "number"
    ? doc.settings.fps
    : undefined;

/**
 * The call each row names, and the frame rate its frames are at. For a change that goes in: the one
 * that is written, as a move can shift its frames. Else the proposed one, as the draft had the
 * project. `doc`: the project now.
 */
export function namedCalls({ steps, calls }: DraftReview, doc: unknown) {
  const fps = rateOf(doc) ?? 30;
  // one for each change that goes in, in order
  const writes = [...calls];
  let now = fps;
  return steps.map(({ call, change, names }) => {
    const written = change.status === "selected" ? writes.shift() : undefined;
    const row = { call: written ?? call, fps: written ? now : (rateOf(names) ?? fps) };
    if (written?.type === "updateSettings") now = rateOf({ settings: written.payload }) ?? now;
    return row;
  });
}

/**
 * `doc` without the ids of what the draft adds itself: the creator can have given the same id to
 * something of theirs since, and a row's names must not be of that. An id Kinetic makes is new, so
 * only the calls' own count.
 */
export function withoutAdded(doc: unknown, steps: DraftReview["steps"]): unknown {
  const ids = new Set<string>();
  const add = (kind: string, item: unknown) => {
    if (isObj(item) && typeof item.id === "string") ids.add(`${kind}/${item.id}`);
  };
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  for (const { call } of steps) {
    const p = isObj(call.payload) ? call.payload : {};
    if (call.type === "addClip") add("clip", p.clip);
    if (call.type === "addAsset") add("asset", p.asset);
    if (call.type === "addModifier") add(`modifier/${p.clip}`, p.modifier);
    if (call.type === "addTrack") {
      add("track", p.track);
      for (const clip of list(isObj(p.track) ? p.track.clips : [])) add("clip", clip);
    }
  }
  if (ids.size === 0 || !isObj(doc)) return doc;
  const without = (kind: string, v: unknown) =>
    list(v)
      .filter(isObj)
      .map((x) => (ids.has(`${kind}/${x.id}`) ? { ...x, id: undefined } : x));
  return {
    ...doc,
    assets: without("asset", doc.assets),
    tracks: without("track", doc.tracks).map((track) => ({
      ...track,
      clips: without("clip", track.clips).map((clip) => ({
        ...clip,
        modifiers: without(`modifier/${clip.id}`, clip.modifiers),
      })),
    })),
  };
}

/** The choices after the creator turned row `index` on or off. */
export function choose(
  review: DraftReview,
  choices: readonly DraftChoice[],
  index: number,
  on: boolean,
) {
  const next = review.steps.map((_, i) => choices[i] ?? null);
  const change = review.steps[index]?.change;
  if (!change) return next;
  if (change.status === "conflict" || (change.status === "selected" && change.field))
    next[index] = on ? (change.field ?? null) : null;
  else next[index] = on ? null : "skip";
  return next;
}

/** When each draft was last written: the time, with the date when it isn't today, the seconds when
    two drafts of one agent would read the same, and a number when they still do. `said`: what was
    said of each while the list is open, which stays. */
export function draftTimes(
  drafts: readonly { agent: string; id: string; saved: number }[],
  now = Date.now(),
  said = new Map<string, string>(),
) {
  const today = new Date(now).toDateString();
  const say = (saved: number, second?: "2-digit") =>
    new Intl.DateTimeFormat(currentLocale(), {
      ...(new Date(saved).toDateString() === today ? {} : { month: "short", day: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
      ...(second ? { second } : {}),
    })
      .format(saved)
      // some versions of the language data have a narrow space before AM and PM
      .replace(/\u202f/g, " ");
  const read = drafts.map((d) => `${d.agent}/${say(d.saved)}`);
  const listed = drafts.map((d, i) => {
    const time = say(d.saved, read.filter((r) => r === read[i]).length > 1 ? "2-digit" : undefined);
    return { agent: d.agent, time, key: JSON.stringify([d.agent, d.id, d.saved, time]) };
  });
  return listed.map(({ agent, time, key }) => {
    const taken = listed.flatMap((d) => (d.agent === agent ? (said.get(d.key) ?? []) : []));
    let words = time;
    for (let n = 2; taken.includes(words); n++) words = `${time} (${n})`;
    if (!said.has(key)) said.set(key, words);
    return said.get(key) ?? words;
  });
}

/** What is on screen of a draft. */
export interface Look {
  review: DraftReview;
  /** The choices `review` was made for, and the creator's newest, which may still be reviewed. */
  choices: DraftChoice[];
  wanted: DraftChoice[];
  /** How often it changed, not by their choice alone, since they last said that they looked. */
  changed: number;
  /** What it was made of (`madeOf`) when it was first shown or last changed. */
  made: string;
}

/** The draft, project and components a review, or what is drawn of one, was made of. */
export const madeOf = (r: Pick<DraftReview, "revision" | "project" | "components">) =>
  `${r.revision}/${r.project}/${r.components}`;

/** All a review offers and writes, by row. Not why a change is blocked: it stays out either way, and
    turning another row can add a reason. Of a row just `turned`, not whether it is on. */
function shownOf(review: DraftReview, turned: (index: number) => boolean) {
  const { interrupted, applied, maybeApplied, steps } = review;
  const rows = rowsOf(review);
  // one for each change that goes in, in order
  const writes = [...review.calls];
  const shown = steps.map(({ call, change }, i) => {
    const written = change.status === "selected" ? writes.shift() : null;
    return turned(i)
      ? { call, row: { ...unexplained(rows[i]), on: null } }
      : { call, change: change.status === "blocked" ? { status: "blocked" } : change, written };
  });
  return { interrupted, applied, maybeApplied, shown };
}

const unexplained = (row: Row | undefined) => ({ ...row, needs: null });

/** How many rows went on and off from `before` to `now`, without the ones just `turned`. */
export function othersMoved(before: DraftReview, now: DraftReview, turned: readonly number[]) {
  const was = rowsOf(before);
  const moved = rowsOf(now).filter((r, i) => !turned.includes(i) && r.on !== was[i]?.on);
  const on = moved.filter((r) => r.on).length;
  return { on, off: moved.length - on };
}

/** Whether `now`, the answer to `choices`, is what is on screen but for the rows these turned. */
export function onlyTurned(look: Look, now: DraftReview, choices: readonly DraftChoice[]) {
  const turned = (i: number) => (look.choices[i] ?? null) !== (choices[i] ?? null);
  return sameDocument(shownOf(look.review, turned), shownOf(now, turned));
}

/**
 * `choices` made on `seen` as they hold for `now`, the answer to them for another version of the
 * project or the draft; the same array when they all do. A call that isn't the one they saw is a new
 * change, without a choice. A proposed value taken over the current one counts for that comparison
 * only.
 */
export function carried(
  seen: DraftReview,
  now: DraftReview,
  choices: DraftChoice[],
): DraftChoice[] {
  const rows = rowsOf(now);
  const holds = (choice: DraftChoice, i: number) =>
    sameDocument(seen.steps[i]?.call, now.steps[i]?.call) && (choice === "skip" || rows[i]?.on);
  return choices.every((c, i) => c === null || holds(c, i))
    ? choices
    : choices.map((c, i) => (holds(c, i) ? c : null));
}

/** How many changes go in, how many are dropped, and how many meet the creator's own edits. */
export function countsOf(rows: readonly Row[]) {
  const kept = rows.filter((r) => (r.kind === "take" || r.kind === "both") && r.on).length;
  const offered = rows.filter((r) => r.kind !== "unchanged").length;
  const both = rows.filter((r) => r.kind === "both").length;
  return { kept, dropped: offered - kept, both };
}
