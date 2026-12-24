/**
 * The conflict rule for agent writes (#248 Layer 1; spec 2026-12-15-overlapping-edits, §1). An
 * agent writes from what it read (its base). Its write is refused where it would overwrite a
 * value changed since that read by anyone but the request itself (`changedSince`,
 * `conflictRefusal`); a whole-clip move since the read is followed instead (`followMoves`). The
 * one place that diffs a base: `kinetic apply` uses it now, the MCP server later.
 */
import {
  capitalized,
  joined,
  type PropDef,
  type Quoted,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import { countsFrames, FRAME_FIELD_PATHS } from "./frame-values.js";
import { CURRENT_SCHEMA_VERSION, migrate } from "./migrate.js";
import { isKeyed, mapKeyed, registryOf } from "./operations/clips.js";
import type { OperationContext } from "./operations/context.js";
import type { Conflict, Refusal } from "./operations/refusal.js";
import type { OperationCall, ProjectDoc } from "./operations/types.js";
import { mentions, rebaseCalls } from "./shift.js";
import {
  clashing,
  FPS,
  isKeyFrameLeaf,
  isShiftMarker,
  MAX_TOUCHED,
  mergeTouched,
  shiftsOf,
  type Touched,
  touchedValues,
  touchesOverlap,
  trimmedMoveMarkers,
} from "./touched.js";

export type Value = Exclude<Touched, { file: string }>;
export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isValue = (t: Touched): t is Value => !("file" in t);

/**
 * `doc` in the current format, as `now` is (a base read before an upgrade); null when it can't
 * be upgraded. A v1 base gets fresh key ids; with `now`, each key takes the id of the key at its
 * place there (same clip, value and index, same frame), so a key nobody edited isn't "now gone".
 */
export function upgraded(doc: ProjectDoc, now?: ProjectDoc): ProjectDoc | null {
  const v = doc.schemaVersion;
  if (typeof v !== "number" || v >= CURRENT_SCHEMA_VERSION) return doc;
  const m = migrate(doc);
  if ("problem" in m || !isObj(m.json)) return null;
  return v < 2 && now ? keyIdsOf(m.json, now) : m.json;
}

/** `doc` with each key's id that of the key at its place in `now` (`upgraded`). */
function keyIdsOf(doc: ProjectDoc, now: ProjectDoc): ProjectDoc {
  const clips = new Map<unknown, Obj>();
  for (const t of Array.isArray(now.tracks) ? now.tracks : [])
    for (const c of isObj(t) && Array.isArray(t.clips) ? t.clips : [])
      if (isObj(c)) clips.set(c.id, c);
  const tracks = Array.isArray(doc.tracks) ? doc.tracks : [];
  return {
    ...doc,
    tracks: tracks.map((t) =>
      !isObj(t) || !Array.isArray(t.clips)
        ? t
        : {
            ...t,
            clips: t.clips.map((c) => {
              const there = isObj(c) ? clips.get(c.id) : undefined;
              if (!isObj(c) || !there) return c;
              return mapKeyed(c, (value, at) => {
                const host =
                  at.in === "modifier"
                    ? (Array.isArray(there.modifiers) ? there.modifiers : []).find(
                        (m) =>
                          isObj(m) &&
                          Array.isArray(c.modifiers) &&
                          m.id === (c.modifiers[at.index] as Obj | undefined)?.id,
                      )?.props
                    : there[at.in];
                const keyed = isObj(host) ? host[at.name] : undefined;
                if (!isKeyed(keyed)) return value;
                const keyframes = value.keyframes.map((k, i) => {
                  const w = keyed.keyframes[i];
                  return w && typeof w.id === "string" && Object.is(w.frame, k.frame)
                    ? { ...k, id: w.id }
                    : k;
                });
                return { ...value, keyframes };
              });
            }),
          },
    ),
  };
}

/**
 * What changed from a read (`from`, in the current format) to `now` as the conflict rule counts
 * it, with no limit: each value (`touchedValues`), a container made since (an object or a list
 * with ids, but a clip or a track) by its members, as two writers may each add one (#404), and a
 * clip moved and trimmed by its move (`trimmedMoveMarkers`, #395).
 */
export function changesFrom(from: ProjectDoc, now: ProjectDoc): Touched[] {
  const touched = touchedValues(from, now, Number.POSITIVE_INFINITY);
  if (touched.length === 0) return touched;
  return [...touched.flatMap((t) => membersIfNew(from, now, t)), ...trimmedMoveMarkers(from, now)];
}

/** `[t]`, or each member of the value at `t` when `from` had none there (`changesFrom`). */
export function membersIfNew(from: ProjectDoc, now: ProjectDoc, t: Touched): Touched[] {
  if (!isValue(t) || isShiftMarker(t) || t.path.length === 0) return [t];
  if ((t.clip === undefined && t.path[0] === "tracks") || t.path.some((p) => p.startsWith("#")))
    return [t];
  if (valueAt(from, t) !== undefined) return [t];
  // a new item of a list stays one value: a followed move would pass its frame (`clashing`)
  if (Array.isArray(valueAt(now, { ...t, path: t.path.slice(0, -1) }))) return [t];
  const v = valueAt(now, t);
  const ids = Array.isArray(v) ? v.map((x) => (isObj(x) ? x.id : undefined)) : [];
  const names = isObj(v)
    ? Object.keys(v)
    : ids.every((id) => typeof id === "string") && new Set(ids).size === ids.length
      ? (ids as string[])
      : [];
  return names.length === 0 ? [t] : names.map((k) => ({ ...t, path: [...t.path, k] }));
}

const isRate = (t: Value) => t.clip === undefined && t.path.join(".") === "settings.fps";
const WHOLE: Touched[] = [{ path: [] }];
const isWhole = (t: Touched) => isValue(t) && t.clip === undefined && t.path.length === 0;
/** The track list as one value: on one side it was broken, so no clip can be told apart. */
const isTrackList = (t: Touched) =>
  isValue(t) && t.clip === undefined && t.path.length === 1 && t.path[0] === "tracks";

/**
 * The values others changed since the agent's read. One write: from what it read (`seen`) to
 * `now`. A step of a request: from what the request last left (`seen`) to `now`, plus those others
 * changed before that (`theirs`, what this gave at the step before; the request's ledger keeps
 * it). So a value stays changed until the agent reads again, also when it was put back, and the
 * request's own writes are in no part of it. A `seen` in an older format is upgraded first, so
 * only real changes count; one that can't be, one whose track list was broken (it showed no clip,
 * #449), or more than `MAX_TOUCHED` values, is the whole project.
 */
export function changedSince(
  seen: ProjectDoc,
  now: ProjectDoc,
  theirs: readonly Touched[] = [],
): Touched[] {
  const from = upgraded(seen, now);
  if (from === null || theirs.some(isWhole)) return WHOLE;
  // uncapped: the cap applies to all of it, below
  const all = addChanged(theirs, changesFrom(from, now));
  if (all.some(isTrackList)) return WHOLE;
  let values = all.filter((t) => !isShiftMarker(t));
  // a frame rate change rewrites frames everywhere, and the rate alone stops every edit that
  // carries some (`withFrameRate`): past the cap it stands for them, so other edits still pass
  if (values.length > MAX_TOUCHED && touchesOverlap(values, [FPS]))
    values = values.filter((t) => !isValue(t) || !isFrame(t));
  if (values.length > MAX_TOUCHED) return WHOLE;
  return [...values, ...all.filter(isShiftMarker)];
}

/** What others changed in two parts, the first `theirs`, as one list with no limit: each value
    once, but every marker of a whole-clip move, as the moves of one clip add up (`shiftsOf`). */
export function addChanged(theirs: readonly Touched[], since: readonly Touched[]): Touched[] {
  const merged = mergeTouched(theirs, since);
  // a clip moved whole in one part and in pieces in the other can't be followed
  const kept = new Set(merged);
  const pieces = unfollowed([...theirs, ...since].filter((t) => !kept.has(t)));
  const named = new Map(
    [...merged, ...pieces].filter((t) => !isShiftMarker(t)).map((t) => [JSON.stringify(t), t]),
  );
  return [...named.values(), ...merged.filter(isShiftMarker)];
}

/** `changed` with each clip moved whole counted as changed whole: no edit of it follows. A move
    no frame could follow (`trimmedMoveMarkers`) already stops each call with one (`staleCalls`). */
export function unfollowed(changed: readonly Touched[]): Touched[] {
  return changed.map((t) => (isShiftMarker(t) && !isUnfollowable(t) ? { ...t, path: [] } : t));
}

export const isUnfollowable = (t: Touched): boolean =>
  isShiftMarker(t) && isValue(t) && t.path[1] === "?";

/** The frame members of project.json outside its clips, and those of a clip itself. */
const PROJECT_FRAMES = FRAME_FIELD_PATHS.map((f) => f.split(".")).filter((p) => p[0] !== "tracks");
/** Whether `path` is inside `frame`, a member of `PROJECT_FRAMES` ("*": any item), or holds it. */
const towards = (path: readonly string[], frame: readonly string[]): boolean =>
  path.every((k, i) => k === frame[i] || (frame[i] === "*" && !k.startsWith("#")));
const CLIP_FRAMES = new Set(
  FRAME_FIELD_PATHS.map((f) => f.split(".")).flatMap((p) =>
    p[0] === "tracks" && p.length === 5 ? p.slice(4) : [],
  ),
);

/** Whether `t` is one frame: the project's length, a marker's, a clip's start, length or offset,
    a key's. */
export const isFrame = (t: Touched): boolean =>
  isValue(t) &&
  (t.clip === undefined
    ? t.path.length > 0 &&
      PROJECT_FRAMES.some((p) => p.length === t.path.length && towards(t.path, p))
    : (t.path.length === 1 && CLIP_FRAMES.has(t.path[0] as string)) || isKeyFrameLeaf(t.path));

/** Whether a value has keys in it (a loop, never recursion: a value may be very deep). */
function hasKeys(value: unknown): boolean {
  const stack = [value];
  while (stack.length > 0) {
    const x = stack.pop();
    if (isObj(x) && Array.isArray(x.keyframes)) return true;
    if (Array.isArray(x) || isObj(x)) for (const v of Object.values(x)) stack.push(v);
  }
  return false;
}

/** Whether the value at `t` in `doc` carries frames: a whole clip, a frame, keys, or a prop that
    counts frames (any number when the component isn't known). A clip that enters or leaves a
    track is touched whole too, so a track's path says nothing. */
function carriesFrames(doc: ProjectDoc, t: Value, ctx: OperationContext): boolean {
  if (isFrame(t)) return true;
  const p = t.path;
  if (t.clip === undefined) return PROJECT_FRAMES.some((f) => towards(p, f));
  const clip = valueAt(doc, { clip: t.clip, path: [] });
  if (!isObj(clip)) return false;
  // a key itself, or a list of them
  const keys = p.lastIndexOf("keyframes");
  if (p.length === 0 || (keys >= 2 && p.length <= keys + 2)) return true;
  if (hasKeys(valueAt(doc, t))) return true;
  const counts = (props: unknown, defs: Record<string, PropDef> | undefined, name?: string) =>
    isObj(props) &&
    Object.entries(props).some(([k, v]) => {
      if (name !== undefined && k !== name) return false;
      const d = defs?.[k];
      return defs ? d !== undefined && countsFrames(d) : typeof v === "number";
    });
  if (p[0] === "props")
    return counts(clip.props, registryOf(ctx)?.get(String(clip.component))?.props, p[1]);
  if (p[0] !== "modifiers" || !Array.isArray(clip.modifiers)) return false;
  if (p[2] !== undefined && p[2] !== "props") return false;
  return clip.modifiers.some(
    (m) =>
      isObj(m) &&
      (p[1] === undefined || m.id === p[1]) &&
      counts(m.props, ctx.modifiers.get(String(m.type))?.props, p[3]),
  );
}

/**
 * `planned` (what a write touches) with the frame rate when any of it carries frames in `docs`
 * (the documents before and after the write): a frame means another time once the rate changed,
 * also one the change left as it was (a start at 0). `undoFootprint` does this for an undo, which
 * may take every prop for frames; here an edit of a text or a colour must still pass.
 */
export function withFrameRate(
  planned: readonly Touched[],
  docs: readonly ProjectDoc[],
  ctx: OperationContext,
): Touched[] {
  const frames = planned.some((t) => isValue(t) && docs.some((d) => carriesFrames(d, t, ctx)));
  return frames ? [...planned, FPS] : [...planned];
}

/** The value at a touched place in `doc` (list items by id); undefined when it isn't there. */
export function valueAt(doc: ProjectDoc, t: Value): unknown {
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
function place(c: Value): Sentence | Quoted {
  // a key is named by its prop: its id says nothing to whoever was shown its frame
  const keys = c.path.indexOf("keyframes", 2);
  const key = keys > 0 ? "a key of " : "";
  // cut so the longest message stays under MAX_REFUSAL_LENGTH
  const path = cut((keys > 0 ? c.path.slice(0, keys) : c.path).join("."), 28);
  const clip = c.clip === undefined ? "" : cut(c.clip, 20);
  if (c.clip === undefined) return path === "" ? say`the project` : quoted(path);
  return path === ""
    ? say`clip ${quoted(clip)}`
    : say`${key}${quoted(path)} of clip ${quoted(clip)}`;
}

/** No value to show: an order or a place ("#order", "#place"), or the whole project. */
export const noValue = (t: Value) =>
  (t.clip === undefined && t.path.length === 0) || t.path.some((p) => p.startsWith("#"));

/** What a value is now, in words; nothing where it has none (`noValue`). */
function nowText(c: Conflict): Sentence {
  if (noValue(c)) return say``;
  if (c.now === undefined) return say` (now gone)`;
  const now =
    typeof c.now === "number"
      ? c.now
      : quoted(
          typeof c.now === "string"
            ? cut(c.now, 20)
            : cut(JSON.stringify(c.now) ?? String(c.now), 20),
        );
  return say` (now ${now})`;
}

/**
 * The warning of a write that passed though others changed something since the read (`changed`,
 * of `changedSince`), or null when they changed nothing: what it left is not all the agent has
 * seen, so it is no base for a next write. Names a few of the values.
 */
export function unseenWarning(
  changed: readonly Touched[],
  advice: Sentence = say`Read the project again before you give another base.`,
): Sentence | null {
  const places = changed.filter((t): t is Value => isValue(t) && !isShiftMarker(t)).map(place);
  if (places.length === 0) return null;
  const more = places.length - NAMED;
  const names = say`${joined(places.slice(0, NAMED), ", ")}${more > 0 ? say` and ${more} more` : ""}`;
  return say`Others changed ${names} since your read. ${advice}`;
}

/**
 * The warning of a write whose calls followed clips others moved (`moved`, of `followMoves`), or
 * null when none did. Each later step follows them too until the agent reads again, so frames it
 * already moved itself would move twice: it says which frames to use.
 */
export function movedWarning(moved: ReadonlyMap<string, number> = new Map()): Sentence | null {
  if (moved.size === 0) return null;
  const each = [...moved].map(
    ([clip, d]) =>
      say`clip ${quoted(cut(clip, 20))} moved ${Math.abs(d)} frames ${d > 0 ? "later" : "earlier"}`,
  );
  const more = each.length - NAMED;
  const names = say`${joined(each.slice(0, NAMED), ", ")}${more > 0 ? say` and ${more} more moved` : ""}`;
  return say`Since your read ${names}; your changes followed. Keep using the frames you read, or read the project again.`;
}

/** How many values or clips a warning names. */
const NAMED = 3;

/** A clip's start and length: a whole-clip move since the read is not followed into these. */
const TIMING = new Set(["from", "duration"]);

const READ_AGAIN = "Read the project again; use that read as your base.";

/** What a refusal says of `conflicts`: the first, what it is now, and how many there are. */
export function changedWords(
  conflicts: readonly Conflict[],
  what: Sentence = say`changed since your read`,
): Sentence {
  const [first] = conflicts;
  if (first === undefined) return say``;
  const lead = say`${place(first)} ${what}${nowText(first)}`;
  return conflicts.length === 1
    ? say`${capitalized(lead)}.`
    : say`${conflicts.length} values you write ${what}; first ${place(first)}${nowText(first)}.`;
}

/** The values of `changed` that a planned write (`planned`) would replace, or that say what the
    props it writes belong to, the frame rate first: it is why the frames beside it changed. The one
    rule, whoever words the refusal. */
export function clashOf(changed: readonly Touched[], planned: readonly Touched[]): Value[] {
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
  // props are another thing once the component or the modifier's type they belong to changed (#432)
  const swapped = changed.filter(
    (t) =>
      isValue(t) &&
      t.clip !== undefined &&
      ((t.path.length === 1 && t.path[0] === "component") ||
        (t.path.length === 3 && t.path[0] === "modifiers" && t.path[2] === "type")) &&
      planned.some(
        (w) =>
          isValue(w) &&
          w.clip === t.clip &&
          w.path[t.path.length - 1] === "props" &&
          t.path.slice(0, -1).every((k, i) => k === w.path[i]),
      ),
  );
  // by clip and path: a start or length that also changed on its own is in both lists
  const all = [...timing, ...swapped, ...clashing(planned, changed)].filter(isValue);
  const clash = [...all.filter(isRate), ...all.filter((t) => !isRate(t))];
  return [...new Map(clash.map((t) => [JSON.stringify([t.clip, t.path]), t])).values()].filter(
    (t) => !isShiftMarker(t),
  );
}

/**
 * The refusal for a planned write (`planned`: what it touches on `now`) that overlaps a value
 * changed since the read (`changedSince`), or null when it overlaps none. It names every such
 * value with what it is now (`conflicts`). Never an `accepted` call: that would undo whoever
 * changed the value. Nor the current revision: given as a base without a read, it would pass over
 * the changes this refusal doesn't name.
 */
export function conflictRefusal(
  changed: readonly Touched[],
  planned: readonly Touched[],
  now: ProjectDoc,
): Refusal | null {
  const conflicts: Conflict[] = clashOf(changed, planned).map((t) => ({
    ...(t.clip === undefined ? {} : { clip: t.clip }),
    path: t.path,
    ...(noValue(t) ? {} : { now: valueAt(now, t) }),
  }));
  if (conflicts.length === 0) return null;
  return {
    code: "conflict.changedSince",
    message: say`${changedWords(conflicts)} ${READ_AGAIN}`,
    conflicts,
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
): { clip?: string; path: string[] }[] {
  const moves = shiftsOf(changed);
  const timing = changed.filter(
    (t): t is Value => isValue(t) && t.path.length === 1 && TIMING.has(t.path[0] as string),
  );
  const clips = new Set(moves.keys());
  for (const t of timing) if (t.clip !== undefined) clips.add(t.clip);
  const out: { clip?: string; path: string[] }[] = [];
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
  // a clip moved in a way no frame can follow (`trimmedMoveMarkers`): a call carrying one is stale
  for (const t of changed)
    if (isUnfollowable(t) && isValue(t) && t.clip !== undefined) {
      const rebased = rebaseCalls(calls, new Map([[t.clip, 1]]));
      const carries =
        rebased === null || rebased.some((c, i) => JSON.stringify(c) !== JSON.stringify(calls[i]));
      if (carries && !out.some((o) => o.clip === t.clip && o.path[0] === "from"))
        out.push({ clip: t.clip, path: ["from"] });
    }
  if (out.length > 0 && changed.some((t) => isValue(t) && isRate(t))) out.push(FPS);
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
 * or never handed out): never checked, never written. With `request`, a step of that request with
 * no base or last write Kinetic still has (`base` unused).
 */
export function baseUnknownRefusal(base: string, request?: string): Refusal {
  const what =
    request === undefined
      ? say`Revision ${quoted(cut(base, 20))} is not one Kinetic kept`
      : say`Kinetic keeps no base for request ${quoted(cut(request, 20))}`;
  return {
    code: "conflict.baseUnknown",
    message: say`${what}, so your write can't be checked. ${READ_AGAIN}`,
  };
}

/** The refusal for a step of `request` based on a read it was never given and that is older than
    its last step: the request has moved on since, so it is no new read. Never written. */
export function baseOlderRefusal(request: string): Refusal {
  return {
    code: "conflict.baseUnknown",
    message: say`This read may be from before the last step of request ${quoted(cut(request, 20))}, so your write can't be checked. ${READ_AGAIN}`,
  };
}
