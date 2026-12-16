/**
 * The conflict rule for agent writes (#248 Layer 1; spec 2026-12-15-overlapping-edits, §1). An
 * agent writes from what it read (its base). Its write is refused where it would overwrite a
 * value changed since that read by anyone but the request itself (`changedSince`,
 * `conflictRefusal`); a whole-clip move since the read is followed instead (`followMoves`). The
 * one place that diffs a base: `kinetic apply` uses it now, the MCP server later.
 */
import { CURRENT_SCHEMA_VERSION, migrate } from "./migrate.js";
import type { Conflict, Refusal } from "./operations/refusal.js";
import type { OperationCall, ProjectDoc } from "./operations/types.js";
import { mentions, rebaseCalls } from "./shift.js";
import {
  clashing,
  isShiftMarker,
  MAX_TOUCHED,
  SHIFT,
  shiftsOf,
  type Touched,
  touchedValues,
  touchesOverlap,
} from "./touched.js";

type Value = Exclude<Touched, { file: string }>;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isValue = (t: Touched): t is Value => !("file" in t);

/**
 * `doc` in the current format, as `now` is (a base read before an upgrade); null when it can't
 * be upgraded. shortcut: a v1 base gets fresh key ids, so its keys all count as changed (the
 * safe direction); match ids by place if a v1 base between read and write is ever seen.
 */
function upgraded(doc: ProjectDoc): ProjectDoc | null {
  const v = doc.schemaVersion;
  if (typeof v !== "number" || v >= CURRENT_SCHEMA_VERSION) return doc;
  const m = migrate(doc);
  return "problem" in m || !isObj(m.json) ? null : m.json;
}

/** True when `own` holds `t` or a value around it (same clip, a prefix of its path); never the
    whole project (`MAX_TOUCHED`'s cap), which would hide every change. */
function covered(t: Value, own: readonly Touched[]): boolean {
  return own.some(
    (o) =>
      isValue(o) &&
      o.clip === t.clip &&
      (o.clip !== undefined || o.path.length > 0) &&
      o.path.length <= t.path.length &&
      o.path.every((p, i) => p === t.path[i]),
  );
}

/** Every value touched from `a` to `b`, uncapped: the cap applies to what is left of it. */
const allTouched = (a: ProjectDoc, b: ProjectDoc) => touchedValues(a, b, Number.POSITIVE_INFINITY);

/**
 * The values changed between the agent's `base` and `now`, leaving out those only the request
 * itself changed (`own.touched`, up to its last write `own.last`; kept with `nextOwn`): every
 * value it touched that changed again since `own.last` still counts. A base in an older format is
 * upgraded first, so only real changes count; one that can't be is the whole project. More than
 * `MAX_TOUCHED` values left is the whole project.
 */
export function changedSince(
  base: ProjectDoc,
  now: ProjectDoc,
  own?: { touched: readonly Touched[]; last: ProjectDoc },
): Touched[] {
  const from = upgraded(base);
  if (from === null) return [{ path: [] }];
  const all = allTouched(from, now);
  let out = all;
  if (own) {
    const last = upgraded(own.last);
    if (last === null) return [{ path: [] }];
    const key = (t: Touched) => JSON.stringify(t);
    out = all.filter((t) => !isShiftMarker(t) && (!isValue(t) || !covered(t, own.touched)));
    const seen = new Set(out.map(key));
    for (const t of allTouched(last, now)) if (!isShiftMarker(t) && !seen.has(key(t))) out.push(t);
    // moves once per clip: base to now, less the request's own (markers of two diffs would add up)
    const mine = shiftsOf(own.touched);
    for (const [clip, d] of shiftsOf(all)) {
      const left = d - (mine.get(clip) ?? 0);
      if (left !== 0) out.push({ clip, path: [SHIFT, String(left)] });
    }
  }
  return out.filter((t) => !isShiftMarker(t)).length > MAX_TOUCHED ? [{ path: [] }] : out;
}

/**
 * The request's own values after a write that passed (`planned`: what it touched on `now`, best
 * uncapped), from those before it (`own`, up to its last write `last`): those changed by anyone
 * since `last` are no longer its own, so a later write of the request to one still conflicts.
 * The request's ledger keeps this, not `own` plus `planned`.
 */
export function nextOwn(
  own: readonly Touched[],
  last: ProjectDoc,
  now: ProjectDoc,
  planned: readonly Touched[],
): Touched[] {
  const was = upgraded(last);
  const since = was === null ? [{ path: [] }] : allTouched(was, now);
  // shortcut: a coarse own value (a clip the request added) is dropped whole when anyone changes
  // inside it, so its later writes there are refused until a read; keep the rest if that bites.
  // a move the request made stays its own: `changedSince` takes it off the clip's moves since base
  return [...own.filter((o) => isShiftMarker(o) || !touchesOverlap([o], since)), ...planned];
}

/** The value at a touched place in `doc` (list items by id); undefined when it isn't there. */
function valueAt(doc: ProjectDoc, t: Value): unknown {
  let at: unknown = doc;
  if (t.clip !== undefined) {
    at = undefined;
    for (const track of Array.isArray(doc.tracks) ? doc.tracks : [])
      for (const c of isObj(track) && Array.isArray(track.clips) ? track.clips : [])
        if (isObj(c) && c.id === t.clip) at = c;
  }
  for (const p of t.path) {
    if (Array.isArray(at)) at = at.find((x) => isObj(x) && x.id === p);
    else if (isObj(at) && Object.hasOwn(at, p)) at = at[p];
    else return undefined;
  }
  return at;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Where a value is, in words: `"props.opacity" of clip "title"`. */
function place(c: Conflict): string {
  // cut so the longest message stays under MAX_REFUSAL_LENGTH
  const path = cut(c.path.join("."), 28);
  const clip = c.clip === undefined ? "" : cut(c.clip, 20);
  if (c.clip === undefined) return path === "" ? "the project" : `"${path}"`;
  return path === "" ? `clip "${clip}"` : `"${path}" of clip "${clip}"`;
}

/** No value to show: an order or a place ("#order", "#place"), or the whole project. */
const noValue = (t: Value) =>
  (t.clip === undefined && t.path.length === 0) || t.path.some((p) => p.startsWith("#"));

/** What a value is now, in words; nothing where it has none (`noValue`). */
function nowText(c: Conflict): string {
  if (noValue(c)) return "";
  if (c.now === undefined) return " (now gone)";
  return ` (now ${cut(JSON.stringify(c.now) ?? String(c.now), 20)})`;
}

/** A clip's start and length: a whole-clip move since the read is not followed into these. */
const TIMING = new Set(["from", "duration"]);

/**
 * The refusal for a planned write (`planned`: what it touches on `now`) that overlaps a value
 * changed since the read (`changedSince`), or null when it overlaps none. It names every such
 * value with what it is now (`conflicts`) and the current `revision`, to read again from. Never
 * an `accepted` call: that would undo whoever changed the value.
 */
export function conflictRefusal(
  changed: readonly Touched[],
  planned: readonly Touched[],
  now: ProjectDoc,
  revision: string,
): Refusal | null {
  // a value a followed whole-clip move made passes for a value of that clip (`clashing`), but
  // the clip's start and length don't: a planned move or trim would add to the user's move
  const moves = shiftsOf(changed);
  const timing = planned.filter(
    (t): t is Value =>
      isValue(t) &&
      t.clip !== undefined &&
      moves.has(t.clip) &&
      t.path.length === 1 &&
      TIMING.has(t.path[0] as string),
  );
  // by clip and path: a start or length that also changed on its own is in both lists
  const all = [...timing, ...clashing(planned, changed)].filter(isValue);
  const conflicts: Conflict[] = [
    ...new Map(all.map((t) => [JSON.stringify([t.clip, t.path]), t])).values(),
  ]
    .filter((t) => !isShiftMarker(t))
    .map((t) => ({
      ...(t.clip === undefined ? {} : { clip: t.clip }),
      path: t.path,
      ...(noValue(t) ? {} : { now: valueAt(now, t) }),
    }));
  const first = conflicts[0];
  if (first === undefined) return null;
  const what = `${place(first)} changed since your read${nowText(first)}`;
  const lead =
    conflicts.length === 1
      ? `${what.charAt(0).toUpperCase()}${what.slice(1)}.`
      : `${conflicts.length} values you write changed since your read; first ${place(first)}${nowText(first)}.`;
  return {
    code: "conflict.changedSince",
    message: `${lead} Read the project again; use its revision as your base.`,
    conflicts,
    revision,
  };
}

/** Which of `clip`'s start and length the call was decided from, when it places the clip: a move
    in time from its start, a trim or a split from both. A move that only changes tracks, none. */
function placedFrom(c: OperationCall, clip: string): readonly string[] {
  const p = c.payload;
  if (!isObj(p)) return [];
  if (c.type === "moveClips")
    return Array.isArray(p.clips) && p.clips.includes(clip) && (p.by ?? 0) !== 0 ? ["from"] : [];
  if (p.clip !== clip) return [];
  if (c.type === "moveClip") return p.from === undefined ? [] : ["from"];
  return c.type === "trimClip" || c.type === "splitClip" ? ["from", "duration"] : [];
}

/**
 * The starts and lengths among `changed` that `calls` were decided from and can't follow, for
 * `conflictRefusal`; empty when every call can go on (`followMoves`). A move, trim or split of a
 * clip whose start (or, for the last two, length) changed is stale: following would add the two
 * changes together (owner, 2026-12-15). So is a call that can't be rebased over a move of a clip
 * it names. Read from the calls, before planning, so a stale call never meets an overlap at a
 * place nobody asked for.
 */
export function staleCalls(
  calls: readonly OperationCall[],
  changed: readonly Touched[],
): { clip: string; path: string[] }[] {
  const moves = shiftsOf(changed);
  const timing = changed.filter(
    (t): t is Value => isValue(t) && t.path.length === 1 && TIMING.has(t.path[0] as string),
  );
  const clips = new Set(moves.keys());
  for (const t of timing) if (t.clip !== undefined) clips.add(t.clip);
  const out: { clip: string; path: string[] }[] = [];
  for (const clip of clips) {
    const placed = new Set(calls.flatMap((c) => placedFrom(c, clip)));
    const d = moves.get(clip);
    const stuck =
      d !== undefined &&
      calls.some((c) => mentions(c.payload, clip)) &&
      rebaseCalls(calls, new Map([[clip, d]])) === null;
    for (const name of TIMING) {
      const moved =
        (name === "from" && d !== undefined) ||
        timing.some((t) => t.clip === clip && t.path[0] === name);
      if (moved && (placed.has(name) || (stuck && name === "from")))
        out.push({ clip, path: [name] });
    }
  }
  return out;
}

/**
 * `calls` following each whole-clip move among `changed` of a clip they name (`rebaseCalls`),
 * with those moves (`moved`: clip → frames, for the result's warning); null when a call can't
 * follow one (`staleCalls`), which counts as a conflict.
 */
export function followMoves(
  calls: readonly OperationCall[],
  changed: readonly Touched[],
): { calls: OperationCall[]; moved: Map<string, number> } | null {
  if (staleCalls(calls, changed).length > 0) return null;
  const moved = new Map(
    [...shiftsOf(changed)].filter(([clip]) => calls.some((c) => mentions(c.payload, clip))),
  );
  const out = rebaseCalls(calls, moved);
  return out === null ? null : { calls: out, moved };
}

/**
 * The refusal for a write based on a revision (`base`) whose copy Kinetic no longer has (pruned,
 * or never handed out): never checked, never written; `revision` is the current one. With
 * `request`, a step of that request with no base or last write Kinetic still has (`base` unused).
 */
export function baseUnknownRefusal(base: string, revision: string, request?: string): Refusal {
  const what =
    request === undefined
      ? `Revision "${cut(base, 20)}" is not one Kinetic kept`
      : `Kinetic keeps no base for request "${cut(request, 20)}"`;
  return {
    code: "conflict.baseUnknown",
    message: `${what}, so your write can't be checked. Read the project again; use its revision as your base.`,
    revision,
  };
}
