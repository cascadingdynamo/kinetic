/**
 * An undo (or redo) that follows later whole-clip moves (#282). A move is one transform of a
 * clip, T_d: its start and every key d frames later (`shiftedClip`). It commutes with putting a
 * value back, so an undo that meets only later moves of a clip runs its own calls with every
 * frame they carry for that clip moved by d: the result is what the moves would have made had
 * those values been there. The history finds the moves in what later changes touched
 * (`shiftsOf`, `clashesWith` in touched.ts) and rebases the calls here.
 *
 * Every operation type is classified (`REBASE`): rebased (it carries frames of a clip, and they
 * move), frame-free (it carries none), "mention" (it isn't rebased: a call that names a moved
 * clip anywhere can't follow, so the history asks) or "never" (a whole document or a rate change:
 * it never follows a move). A guard test checks every registered type is here.
 *
 * Not undo-specific: forward edits are rebased too, so #248's replay of an agent's draft on the
 * user's latest version can reuse `rebaseCalls` and `shiftValueAt` (the "mention" refusals are the
 * undo's choice: taking out a clip someone moved since).
 */
import { isKeyed, isObj, type Obj, shiftedClip, shiftKeys } from "./operations/clips.js";
import type { OperationCall } from "./operations/types.js";

type Rebase = (p: Obj, clip: string, d: number) => Obj | null;
/** "takesOut": carries no frame, but takes out clips it doesn't name (a track's): it is left as it
    is, and the history never lets it pass a moved clip, as the clip's whole reach (`path: []`)
    never passes a move (`clashesWith`). */
type Rule = Rebase | "frameless" | "takesOut" | "mention" | "never";

/** Where a keyed value sits in a clip, by its path's first names: its length, else -1. */
function keyedBase(path: readonly string[]): number {
  if (path[0] === "props" || path[0] === "transform") return 2;
  if (path[0] === "modifiers" && path[2] === "props") return 4;
  return -1;
}

const shiftKey = (k: unknown, d: number): unknown =>
  isObj(k) && typeof k.frame === "number" ? { ...k, frame: k.frame + d } : k;

/**
 * `value`, which sits at `path` in a clip (as `touchedValues` names it), with every frame a
 * whole-clip move changes moved by `d`: the clip's start, each key of a keyframed value (props,
 * transform, modifier props: `shiftKeys`, as moveClip does), a key, a key's frame. Anything else
 * is returned as it is.
 */
export function shiftValueAt(path: readonly string[], value: unknown, d: number): unknown {
  if (d === 0) return value;
  if (path.length === 1 && path[0] === "from") return typeof value === "number" ? value + d : value;
  const base = keyedBase(path);
  if (base > 0 && path.length > base) {
    // inside a keyed value: its keys, one key, or one key's frame
    const rest = path.slice(base);
    if (rest[0] !== "keyframes") return value;
    if (rest.length === 1) return Array.isArray(value) ? value.map((k) => shiftKey(k, d)) : value;
    if (rest.length === 2) return shiftKey(value, d);
    if (rest.length === 3 && rest[2] === "frame")
      return typeof value === "number" ? value + d : value;
    return value;
  }
  // a value of the clip, or a container of values: moved as moveClip moves it, in place
  const [a, b, c, e] = path;
  if (path.length === 1 && (a === "props" || a === "transform")) {
    return isObj(value) ? (shiftKeys({ [a]: value }, d) as Obj)[a] : value;
  }
  if (path.length === 2 && (a === "props" || a === "transform")) {
    if (!isKeyed(value)) return value;
    return (shiftKeys({ [a]: { [b as string]: value } }, d)[a] as Obj)[b as string];
  }
  if (a === "modifiers") {
    if (path.length === 1)
      return Array.isArray(value)
        ? (shiftKeys({ modifiers: value }, d).modifiers as unknown)
        : value;
    const one = (m: unknown): unknown =>
      isObj(m) ? (shiftKeys({ modifiers: [m] }, d).modifiers as unknown[])[0] : m;
    if (path.length === 2) return one(value);
    if (path.length === 3 && c === "props")
      return isObj(value) ? (one({ id: b, props: value }) as Obj).props : value;
    if (path.length === 4 && c === "props")
      return isKeyed(value)
        ? ((one({ id: b, props: { [e as string]: value } }) as Obj).props as Obj)[e as string]
        : value;
  }
  return value;
}

/** Whether `payload` names `clip` anywhere (as a string value); a loop, never recursion (a
    payload may be as deep as a document). */
export function mentions(payload: unknown, clip: string): boolean {
  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const x = stack.pop();
    if (x === clip) return true;
    if (Array.isArray(x)) stack.push(...x);
    else if (isObj(x)) stack.push(...Object.values(x));
  }
  return false;
}

/** A moveClip payload `d` frames later. Its place (index, neighbours) goes: it was for the old start,
    so the call takes the place a move to the new start takes (moveClip's own default; #282 review
    I3). */
function shiftedMove(p: Obj, d: number): Obj {
  if (typeof p.from !== "number" || d === 0) return p;
  const { index: _, after: _a, before: _b, ...rest } = p;
  return { ...rest, from: p.from + d };
}

/** Whether a moveClips payload moves `clip`. */
const movesClip = (p: Obj, clip: string): boolean =>
  Array.isArray(p.clips) && p.clips.includes(clip);

/**
 * A moveClips payload when one of its clips moved since (or its start changed under it): the
 * same call without its places. Its `by` and `tracks` are relative to where each clip is, so
 * they need nothing: they commute with a later move. Its `indexes` are places in the tracks'
 * clips for the old starts (an undo's inverse always carries them), and they are one list for
 * all its clips (the schema takes one per clip or none), so they all go: each clip takes the
 * place a move there takes (moveClips' own default: where it is on its own track, in start
 * order on another), as `shiftedMove` drops moveClip's index (#282 review I3).
 */
function placelessMoves(p: Obj, clip: string): Obj {
  if (!movesClip(p, clip) || p.indexes === undefined) return p;
  const { indexes: _, ...rest } = p;
  return rest;
}

const onClip =
  (fn: (p: Obj, d: number) => Obj | null): Rebase =>
  (p, clip, d) =>
    p.clip === clip ? fn(p, d) : p;

/** Each operation type, and how its payload follows a move of a clip (see the file's comment). */
export const REBASE: Readonly<Record<string, Rule>> = {
  // carries frames of a clip: moved
  restoreValue: onClip((p, d) =>
    Object.hasOwn(p, "value") && Array.isArray(p.path)
      ? { ...p, value: shiftValueAt(p.path.map(String), p.value, d) }
      : p,
  ),
  addModifier: onClip((p, d) => ({
    ...p,
    modifier: shiftValueAt(
      ["modifiers", String(isObj(p.modifier) ? p.modifier.id : "")],
      p.modifier,
      d,
    ),
  })),
  moveClip: onClip((p, d) => shiftedMove(p, d)),
  // the Timeline's multi-move: relative by and tracks, so a moved clip's undo keeps them and
  // only drops the places (`placelessMoves`). Not "frameless" (its places are for the old
  // starts) nor "mention" (every undo of a Timeline move would ask).
  moveClips: (p, clip) => placelessMoves(p, clip),
  trimClip: onClip((p, d) => (typeof p.frame === "number" ? { ...p, frame: p.frame + d } : p)),
  restoreMembers: (p, clip, d) => {
    if (!Array.isArray(p.restore)) return p;
    return {
      ...p,
      restore: p.restore.map((r) => {
        if (!isObj(r) || !isObj(r.target) || r.target.clip !== clip || !Array.isArray(r.members))
          return r;
        // a modifier's own members (enabled) hold no frames
        if (r.target.modifier !== undefined) return r;
        return {
          ...r,
          members: r.members.map((m) =>
            isObj(m) && Object.hasOwn(m, "value") && typeof m.name === "string"
              ? { ...m, value: shiftValueAt([m.name], m.value, d) }
              : m,
          ),
        };
      }),
    };
  },
  replaceClips: (p, clip, d) => {
    // taking the clip out takes its move with it: never followed
    if (Array.isArray(p.remove) && p.remove.includes(clip)) return null;
    if (!Array.isArray(p.put)) return p;
    return {
      ...p,
      // a clip put back at another start takes the place a move there would (`replaceClips`
      // without an index): the place it had was for its old start (#282 review I3)
      put: p.put.map((x) => {
        if (!isObj(x) || !isObj(x.clip) || x.clip.id !== clip) return x;
        const { index: _, after: _a, before: _b, ...rest } = x;
        return { ...rest, clip: shiftedClip(x.clip, d) };
      }),
    };
  },
  addClip: (p, clip, d) =>
    isObj(p.clip) && p.clip.id === clip ? { ...p, clip: shiftedClip(p.clip, d) } : p,
  // the undo of a change that took clips and their muted checks out (#15): its call (addClip,
  // addTrack or replaceClips) carries the clips' frames and follows a move by its own rule; the
  // `checks` it puts back hold no frame
  restoreRemoved: (p, clip, d) => {
    if (!isObj(p.call) || typeof p.call.type !== "string") return p;
    const out = rebaseCalls([p.call as unknown as OperationCall], new Map([[clip, d]]));
    return out === null ? null : { ...p, call: out[0] };
  },
  restoreValues: (p, clip, d) => {
    if (!Array.isArray(p.values)) return p;
    return {
      ...p,
      values: p.values.map((v) =>
        isObj(v) && v.clip === clip && Object.hasOwn(v, "value") && Array.isArray(v.path)
          ? { ...v, value: shiftValueAt(v.path.map(String), v.value, d) }
          : v,
      ),
    };
  },
  // no frames of a clip
  setProjectPref: "frameless",
  restorePref: "frameless",
  setClipMeta: "frameless",
  setClipGroup: "frameless",
  // an audio clip's volume (a plain number, never keyed) and its asset (#304)
  setAudioClip: "frameless",
  // takes its clips out (an added track's undo, #282 review I1)
  removeTrack: "takesOut",
  reorderTracks: "frameless",
  setTrackMeta: "frameless",
  removeModifier: "frameless",
  moveModifier: "frameless",
  setModifierEnabled: "frameless",
  addAsset: "frameless",
  removeAsset: "frameless",
  restoreAsset: "frameless",
  muteCheck: "frameless",
  unmuteCheck: "frameless",
  // forward edits (an undo never holds them; #248's replay of a draft will): their frame moves
  setKeyframe: onClip((p, d) => (typeof p.frame === "number" ? { ...p, frame: p.frame + d } : p)),
  setAnimated: onClip((p, d) => (typeof p.frame === "number" ? { ...p, frame: p.frame + d } : p)),
  splitClip: onClip((p, d) => (typeof p.at === "number" ? { ...p, at: p.at + d } : p)),
  // a static value, a key by its id: no frame
  setProp: "frameless",
  removeKeyframe: "frameless",
  // takes the moved clip out, or makes a whole track holding clips: never followed (an undo asks)
  removeClip: "mention",
  addTrack: "mention",
  // a whole document, a rate change: every frame of every clip
  replaceDocument: "never",
  restoreTiming: "never",
  updateSettings: "never",
};

/**
 * `calls` with every frame they carry of each clip in `shifts` moved by its frames (`shiftsOf`),
 * or null when one of them can't follow a move of a clip it names (the history then asks).
 * Unchanged (the same calls) when `shifts` is empty.
 */
export function rebaseCalls(
  calls: readonly OperationCall[],
  shifts: ReadonlyMap<string, number>,
): OperationCall[] | null {
  if (shifts.size === 0) return [...calls];
  const out: OperationCall[] = [];
  for (const call of calls) {
    const rule = REBASE[call.type];
    if (rule === "never") return null;
    let p = call.payload;
    for (const [clip, d] of shifts) {
      if (rule === "frameless" || rule === "takesOut") break;
      if (rule === undefined || rule === "mention") {
        if (mentions(p, clip)) return null;
        continue;
      }
      const next = isObj(p) ? rule(p, clip, d) : p;
      if (next === null) return null;
      p = next;
    }
    out.push(p === call.payload ? call : { ...call, payload: p });
  }
  return out;
}

/**
 * The clips a move of which can make `rebaseCalls(calls, …)` null: "all" when a call follows no
 * move ("never"); else, of the strings its payloads hold, the ones a move of which it refuses
 * ("mention": it names them; a rule: tried with a one-frame move, as no rule's refusal depends on
 * the frames). What a history checks first, so it tries `rebaseCalls` only against the moves
 * that could refuse it (#282 fix round 2).
 */
export function unfollowableClips(calls: readonly OperationCall[]): "all" | Set<string> {
  const out = new Set<string>();
  for (const call of calls) {
    const rule = REBASE[call.type];
    if (rule === "never") return "all";
    if (rule === "frameless" || rule === "takesOut") continue;
    const p = call.payload;
    const named = new Set<string>();
    const stack: unknown[] = [p];
    while (stack.length > 0) {
      const x = stack.pop();
      if (typeof x === "string") named.add(x);
      else if (Array.isArray(x)) stack.push(...x);
      else if (isObj(x)) stack.push(...Object.values(x));
    }
    for (const x of named)
      if (rule === undefined || rule === "mention" || (isObj(p) && rule(p, x, 1) === null))
        out.add(x);
  }
  return out;
}

/**
 * The operation types that can take a clip out of the project: none of them may be "frameless"
 * in `REBASE`. A second guard only: what keeps an undo or redo from following a move of a clip it
 * takes out is the whole-clip rule in `clashesWith` (a clip's whole reach, `path: []`, never
 * passes a move), whatever the call's type. This list is checked by running each type's one
 * `about.example` on `exampleProject()` (shift.test.ts), so a type whose example happens not to
 * take a clip out is missed here; internal types are listed by hand.
 */
export const TAKES_CLIPS_OUT: ReadonlySet<string> = new Set([
  "removeClip",
  "removeTrack",
  "replaceClips",
  // its call can be a replaceClips that takes clips out
  "restoreRemoved",
  "replaceDocument",
  "splitClip",
]);

/**
 * Whether every call of `calls` that names `clip` is a moveClip of it, or a moveClips moving it:
 * all they do to the clip is relative to where it is (its keys move with its start), so a change
 * of its start made under them (another track's undo) is followed by moving their start by the
 * same frames (`moveStartsBy`), whatever else changed. A moveClips is relative already (`by`),
 * so it is carried with no start to move, only its places dropped.
 */
export function movesOnly(calls: readonly OperationCall[], clip: string): boolean {
  return calls.every(
    (c) =>
      !mentions(c.payload, clip) ||
      (c.type === "moveClip" && isObj(c.payload) && c.payload.clip === clip) ||
      (c.type === "moveClips" && isObj(c.payload) && movesClip(c.payload, clip)),
  );
}

/** `calls` with each moveClip of a clip in `starts` moved by its frames, and each moveClips
    moving one without its places (`movesOnly`). */
export function moveStartsBy(
  calls: readonly OperationCall[],
  starts: ReadonlyMap<string, number>,
): OperationCall[] {
  return calls.map((c) => {
    if (!isObj(c.payload)) return c;
    if (c.type === "moveClips") {
      let p = c.payload;
      for (const [clip, d] of starts) if (d !== 0) p = placelessMoves(p, clip);
      return p === c.payload ? c : { ...c, payload: p };
    }
    if (c.type !== "moveClip") return c;
    const d = starts.get(String(c.payload.clip)) ?? 0;
    return d === 0 ? c : { ...c, payload: shiftedMove(c.payload, d) };
  });
}
