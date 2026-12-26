/**
 * The values a change touched (spec §4.3, plan Task 18): the history keeps them with each entry,
 * so an Undo on one track can tell whether the other track changed one of the same values since.
 *
 * A clip is named by its id wherever it sits (`clip`), with the path inside it: `["from"]`,
 * `["props", "size"]`, `["transform", "x", "keyframes", "k_1", "value"]`. A clip added or removed
 * touches the whole clip (`path: []`); one moved to another track touches its `"#place"` only, not
 * its values; one that enters or leaves a track also touches `["tracks", <track>, "clips", <clip>]`,
 * so the track's own path holds it. Anything else is named by its path from the top (`["settings", "fps"]`,
 * `["tracks", "t_1", "name"]`). The items of a list with ids are named by id; a list without ids
 * is one value. A key order that changed touches the object's `"#order"`. A change that touched
 * more than `MAX_TOUCHED` values touches the whole project (`{ path: [] }`). Code files are
 * named by file (`{ file }`); the Code panel's entries use that form.
 */
import { FRAME_FIELD_PATHS, FRAME_PROP_PATHS } from "./frame-values.js";
import { eachKeyed } from "./operations/clips.js";
import { sameDocument } from "./operations/self-check.js";
import type { ProjectDoc } from "./operations/types.js";

export type Touched = { clip?: string; path: string[] } | { file: string };

/** More touched values than this make one "the whole project" (a conflict with anything). */
export const MAX_TOUCHED = 256;

type Obj = Record<string, unknown>;
type Out = Exclude<Touched, { file: string }>[];

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The ids of a list whose items are all objects with a string id, each once; else null. */
function idsOf(items: readonly unknown[]): string[] | null {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const id = isObj(item) ? item.id : undefined;
    if (typeof id !== "string" || seen.has(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** True when the ids both lists hold come in a different order. */
function reordered(a: readonly string[], b: readonly string[]): boolean {
  const inB = new Set(b);
  const inA = new Set(a);
  const x = a.filter((k) => inB.has(k));
  const y = b.filter((k) => inA.has(k));
  return x.some((k, i) => k !== y[i]);
}

function push(out: Out, path: string[], clip: string | undefined): void {
  out.push(clip === undefined ? { path } : { clip, path });
}

function diffValue(a: unknown, b: unknown, path: string[], clip: string | undefined, out: Out) {
  if (Object.is(a, b)) return;
  if (isObj(a) && isObj(b)) return diffObject(a, b, path, clip, out);
  if (Array.isArray(a) && Array.isArray(b)) {
    const ia = idsOf(a);
    const ib = ia && idsOf(b);
    if (ia && ib) return diffById(a as Obj[], b as Obj[], ia, ib, path, clip, out);
    if (sameDocument(a, b)) return;
  }
  push(out, path, clip);
}

function diffObject(a: Obj, b: Obj, path: string[], clip: string | undefined, out: Out): void {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  for (const k of ka) {
    if (!Object.hasOwn(b, k)) push(out, [...path, k], clip);
    else diffValue(a[k], b[k], [...path, k], clip, out);
  }
  for (const k of kb) if (!Object.hasOwn(a, k)) push(out, [...path, k], clip);
  if (reordered(ka, kb)) push(out, [...path, "#order"], clip);
}

function diffById(
  a: readonly Obj[],
  b: readonly Obj[],
  ia: string[],
  ib: string[],
  path: string[],
  clip: string | undefined,
  out: Out,
): void {
  const byId = new Map(b.map((item, i) => [ib[i] as string, item]));
  const had = new Set(ia);
  a.forEach((item, i) => {
    const id = ia[i] as string;
    const next = byId.get(id);
    if (next === undefined) push(out, [...path, id], clip);
    else diffValue(item, next, [...path, id], clip, out);
  });
  for (const id of ib) if (!had.has(id)) push(out, [...path, id], clip);
  if (reordered(ia, ib)) push(out, [...path, "#order"], clip);
}

interface Placed {
  clip: Obj;
  track: string;
}

/** The clips of the tracks that changed, by id (a track the same object on both sides is skipped). */
function clipsOf(tracks: readonly Obj[], ids: readonly string[], skip: Set<string>) {
  const clips = new Map<string, Placed>();
  tracks.forEach((track, i) => {
    const id = ids[i] as string;
    if (skip.has(id) || !Array.isArray(track.clips)) return;
    for (const c of track.clips) {
      if (isObj(c) && typeof c.id === "string") clips.set(c.id, { clip: c, track: id });
    }
  });
  return clips;
}

/** Tracks with ids: their own members by path, their clips by clip id wherever they moved. */
function diffTracks(a: Obj[], b: Obj[], ia: string[], ib: string[], out: Out): void {
  const before = new Map(a.map((t, i) => [ia[i] as string, t]));
  const after = new Map(b.map((t, i) => [ib[i] as string, t]));
  const unchanged = new Set<string>();
  for (const [id, t] of before) if (after.get(id) === t) unchanged.add(id);
  for (const id of ia) if (!after.has(id)) out.push({ path: ["tracks", id] });
  for (const id of ib) if (!before.has(id)) out.push({ path: ["tracks", id] });
  for (const [id, t] of before) {
    const next = after.get(id);
    if (next === undefined || next === t) continue;
    const { clips: _a, ...restA } = t;
    const { clips: _b, ...restB } = next;
    diffObject(restA, restB, ["tracks", id], undefined, out);
    const ca = Array.isArray(t.clips) ? idsOf(t.clips) : null;
    const cb = Array.isArray(next.clips) ? idsOf(next.clips) : null;
    if (ca && cb && reordered(ca, cb)) out.push({ path: ["tracks", id, "clips", "#order"] });
    else if ((!ca || !cb) && !sameDocument(t.clips, next.clips))
      out.push({ path: ["tracks", id, "clips"] });
  }
  if (reordered(ia, ib)) out.push({ path: ["tracks", "#order"] });
  const was = clipsOf(a, ia, unchanged);
  const now = clipsOf(b, ib, unchanged);
  // a clip that enters or leaves a track touches that track's clips too, by the clip's id: the
  // track's own path holds it (an added track's undo takes the clips put in it since with it), and
  // two different clips on one track stay apart
  const member = (track: string, id: string) => out.push({ path: ["tracks", track, "clips", id] });
  for (const [id, x] of was) {
    const y = now.get(id);
    if (y === undefined) {
      out.push({ clip: id, path: [] });
      member(x.track, id);
      continue;
    }
    if (x.track !== y.track) {
      out.push({ clip: id, path: ["#place"] });
      member(x.track, id);
      member(y.track, id);
    }
    diffValue(x.clip, y.clip, [], id, out);
  }
  for (const [id, y] of now) {
    if (was.has(id)) continue;
    out.push({ clip: id, path: [] });
    member(y.track, id);
  }
}

/**
 * What changed from `before` to `after`: each value touched, as above. Empty when nothing changed,
 * key order included (a no-op). `cap`: more values than this are the whole project.
 */
export function touchedValues(
  before: ProjectDoc,
  after: ProjectDoc,
  cap: number = MAX_TOUCHED,
): Touched[] {
  const out = changedValues(before, after);
  if (out.length > cap) return [{ path: [] }];
  return out.length === 0 ? out : [...out, ...shiftMarkers(before, after)];
}

// ---- whole-clip moves (#282) ----

/**
 * The name of a whole-clip move among the values a change touched: `{ clip, path: ["#shift",
 * "<d>"] }`, beside the clip's `from` and key frames it changed. It says the change moved that
 * clip's start and every key it has by the same d frames, its length and content time unchanged:
 * the transform moveClip makes. An undo of an earlier change follows it (its calls rebased by d,
 * `shift.ts`) instead of asking (`clashesWith`).
 */
export const SHIFT = "#shift";

export const isShiftMarker = (t: Touched): boolean => !isFile(t) && t.path[0] === SHIFT;

/** The whole-clip moves among `touched`, by clip: their frames added up (two nudges, one entry). */
export function shiftsOf(touched: readonly Touched[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of touched) {
    if (isFile(t) || t.clip === undefined || t.path[0] !== SHIFT) continue;
    const d = Number(t.path[1]);
    if (Number.isInteger(d)) out.set(t.clip, (out.get(t.clip) ?? 0) + d);
  }
  for (const [c, d] of out) if (d === 0) out.delete(c);
  return out;
}

/** Each key of the clip by id, with its frame; null when a key has no id (it can't be followed). */
function keyFrames(clip: Obj): Map<string, unknown> | null {
  const out = new Map<string, unknown>();
  let ok = true;
  eachKeyed(clip, (v) => {
    for (const k of v.keyframes) {
      if (typeof k.id !== "string") ok = false;
      else out.set(k.id, k.frame);
    }
  });
  return ok ? out : null;
}

/** The clip's members a move never changes: a change to one is not a move. */
const KEPT_BY_MOVE = ["duration", "offset", "contentLength"] as const;

/**
 * How many frames `b` is `a` moved whole (start and every key it has on both sides, by the same
 * whole number, length and content time unchanged); undefined when it is not such a move.
 */
function clipShift(a: Obj, b: Obj): number | undefined {
  if (!Number.isInteger(a.from) || !Number.isInteger(b.from)) return undefined;
  const d = (b.from as number) - (a.from as number);
  if (d === 0) return undefined;
  for (const m of KEPT_BY_MOVE) if (!sameDocument(a[m], b[m])) return undefined;
  const ka = keyFrames(a);
  const kb = keyFrames(b);
  if (!ka || !kb) return undefined;
  for (const [id, f] of ka) {
    if (!kb.has(id)) continue;
    const g = kb.get(id);
    if (typeof f !== "number" || typeof g !== "number" || g - f !== d) return undefined;
  }
  return d;
}

function clipsById(doc: ProjectDoc): Map<string, Obj> {
  const out = new Map<string, Obj>();
  for (const t of Array.isArray(doc.tracks) ? doc.tracks : [])
    if (isObj(t) && Array.isArray(t.clips))
      for (const c of t.clips) if (isObj(c) && typeof c.id === "string") out.set(c.id, c);
  return out;
}

/**
 * Each key of the clip moved by the same frames between `a` and `b` (keys by id, both sides):
 * those frames; undefined when no key is on both sides; null when they moved apart (or one has no
 * id or frame).
 */
function keysMovedBy(a: Obj, b: Obj): number | null | undefined {
  const ka = keyFrames(a);
  const kb = keyFrames(b);
  if (!ka || !kb) return null;
  let by: number | undefined;
  for (const [id, f] of ka) {
    if (!kb.has(id)) continue;
    const g = kb.get(id);
    if (typeof f !== "number" || typeof g !== "number") return null;
    if (by !== undefined && g - f !== by) return null;
    by = g - f;
  }
  return by;
}

const offsetOf = (c: Obj): unknown => c.offset ?? 0;

/**
 * For the conflict rule only (never the history, which undoes a move by its start): a marker for
 * each clip `after` holds whose start changed without one whole-clip move (`shiftMarkers`) yet
 * whose keys an agent's frames must follow. Moved and trimmed (#395): its keys and its content's
 * start (`from - offset`, a start trim keeps it) moved by the same frames, the marker of that move.
 * Else, when its keys or content moved, `["#shift", "?"]`: a move no call can follow
 * (`staleCalls`). Keys that stayed, or no keys and content that stayed (a trim), need none.
 */
export function trimmedMoveMarkers(before: ProjectDoc, after: ProjectDoc): Touched[] {
  if (!sameDocument(fpsOf(before), fpsOf(after))) return [];
  const was = clipsById(before);
  const out: Touched[] = [];
  for (const [id, b] of clipsById(after)) {
    const a = was.get(id);
    if (a === undefined || a === b || sameDocument(a.from, b.from)) continue;
    if (clipShift(a, b) !== undefined) continue;
    const keys = keysMovedBy(a, b);
    const ints = [a.from, b.from, offsetOf(a), offsetOf(b)].every(Number.isInteger);
    const content = ints
      ? (b.from as number) -
        (offsetOf(b) as number) -
        ((a.from as number) - (offsetOf(a) as number))
      : null;
    if (keys === 0 || (keys === undefined && content === 0)) continue;
    const by = keys !== null && keys !== undefined && keys === content ? String(keys) : "?";
    out.push({ clip: id, path: [SHIFT, by] });
  }
  return out;
}

const fpsOf = (doc: ProjectDoc): unknown => (isObj(doc.settings) ? doc.settings.fps : undefined);

/** A marker for each clip `after` holds moved whole from `before`; none across a rate change
    (it retimes every frame by a factor: never a move). */
function shiftMarkers(before: ProjectDoc, after: ProjectDoc): Touched[] {
  if (!sameDocument(fpsOf(before), fpsOf(after))) return [];
  const was = clipsById(before);
  const out: Touched[] = [];
  for (const [id, b] of clipsById(after)) {
    const a = was.get(id);
    if (a === undefined || a === b) continue;
    const d = clipShift(a, b);
    if (d !== undefined) out.push({ clip: id, path: [SHIFT, String(d)] });
  }
  return out;
}

/** A key's frame inside a clip, where a whole-clip move changes it (moveClip's keyed values). */
export function isKeyFrameLeaf(p: readonly string[]): boolean {
  const base =
    p[0] === "props" || p[0] === "transform"
      ? 2
      : p[0] === "modifiers" && p[2] === "props"
        ? 4
        : -1;
  return base > 0 && p.length === base + 3 && p[base] === "keyframes" && p[base + 2] === "frame";
}

/** A value a clip's move made (its start, a key's frame, the marker), when `shifts` moved it. */
function movedBy(t: Touched, shifts: ReadonlyMap<string, number>): boolean {
  if (isFile(t) || t.clip === undefined || !shifts.has(t.clip)) return false;
  const p = t.path;
  return p[0] === SHIFT || (p.length === 1 && p[0] === "from") || isKeyFrameLeaf(p);
}

/**
 * Whether flipping a change whose reach is `reach` would take back part of a later change that
 * touched `later`: a value of one overlaps a value of the other (`touchesOverlap`), except a
 * value the later change's whole-clip move made, met by a value of that very clip (never "any
 * clip" or the whole project). Those the flip follows instead, its calls moved by the same
 * frames (`rebaseCalls`, which may still refuse). A whole clip (added, taken out: `path: []`) and
 * a clip's place never pass: the move goes with the clip (#282 review I1).
 *
 * `carried`: clips the flip's calls move only relative to where they are (`movesOnly`, a whole-
 * clip move's undo) and that `later` changed under them (another track's undo, made after the
 * flip's entry yet with the other track's entry older): any value of such a clip passes too but
 * its whole and its place, since the calls follow its start wherever it went (`moveStartsBy`).
 */
export function clashesWith(
  reach: readonly Touched[],
  later: readonly Touched[],
  carried?: ReadonlySet<string>,
): boolean {
  return clashing(reach, later, carried).length > 0;
}

/** The values of `later` that clash with `reach`, as `clashesWith` decides. */
export function clashing(
  reach: readonly Touched[],
  later: readonly Touched[],
  carried?: ReadonlySet<string>,
): Touched[] {
  const shifts = shiftsOf(later);
  const passes = (x: Touched, y: Touched): boolean => {
    if (isFile(x) || isFile(y) || x.clip === undefined || x.clip !== y.clip) return false;
    if (x.path.length === 0 || y.path.length === 0) return false;
    if (movedBy(y, shifts)) return true;
    return carried?.has(y.clip) === true && y.path[0] !== "#place" && x.path[0] !== "#place";
  };
  return later.filter((y) => reach.some((x) => overlaps(x, y) && !passes(x, y)));
}

/**
 * How many frames each clip's start moved from `before` to `after` (clips in both, a whole number
 * of frames either side), whatever else changed: what a whole-clip move's undo follows under it
 * (`moveStartsBy`).
 */
export function startShifts(before: ProjectDoc, after: ProjectDoc): Map<string, number> {
  const was = clipsById(before);
  const out = new Map<string, number>();
  for (const [id, b] of clipsById(after)) {
    const a = was.get(id);
    if (!a || !Number.isInteger(a.from) || !Number.isInteger(b.from)) continue;
    const d = (b.from as number) - (a.from as number);
    if (d !== 0) out.set(id, d);
  }
  return out;
}

/**
 * The values of two changes that become one entry (merged nudges). A clip keeps its move marker
 * only when no part changed its start or a key's frame without one: a key moved by hand would
 * otherwise pass as part of the move.
 */
export function mergeTouched(a: readonly Touched[], b: readonly Touched[]): Touched[] {
  const parts = [a, b].map((t) => ({ t, shifts: shiftsOf(t) }));
  const drop = new Set<string>();
  for (const { shifts } of parts)
    for (const c of shifts.keys())
      for (const other of parts)
        if (
          !other.shifts.has(c) &&
          other.t.some((t) => movedBy(t, new Map([[c, 1]])) && !isShiftMarker(t))
        )
          drop.add(c);
  return [...a, ...b].filter(
    (t) => !(isShiftMarker(t) && !isFile(t) && t.clip !== undefined && drop.has(t.clip)),
  );
}

/** The markers by id, a project without the list as one without markers: so adding the first one or
    removing the last touches that marker alone. A list that comes or goes empty is all of it. */
function diffMarkers(a: unknown, b: unknown, out: Out): void {
  const [x, y] = [a ?? [], b ?? []];
  if (Array.isArray(x) && Array.isArray(y) && x.length + y.length > 0)
    diffValue(x, y, ["markers"], undefined, out);
  else if (a === undefined || b === undefined) {
    if (a !== b) out.push({ path: ["markers"] });
  } else diffValue(a, b, ["markers"], undefined, out);
}

/**
 * Every value that differs from `before` to `after`, named as `touchedValues` names them, with no
 * cap: what a value-by-value undo puts back (`restoreTimingCall`).
 */
export function changedValues(
  before: ProjectDoc,
  after: ProjectDoc,
): Exclude<Touched, { file: string }>[] {
  if (before === after) return [];
  const out: Out = [];
  const ta = before.tracks;
  const tb = after.tracks;
  const ia = Array.isArray(ta) ? idsOf(ta) : null;
  const ib = Array.isArray(tb) ? idsOf(tb) : null;
  const byId = ia && ib && ta !== tb;
  const { tracks: _a, markers: ma, ...restA } = before;
  const { tracks: _b, markers: mb, ...restB } = after;
  if (!byId && ta !== undefined) Object.assign(restA, { tracks: ta });
  if (!byId && tb !== undefined) Object.assign(restB, { tracks: tb });
  diffObject(restA, restB, [], undefined, out);
  diffMarkers(ma, mb, out);
  if (byId) diffTracks(ta as Obj[], tb as Obj[], ia, ib, out);
  // only "tracks" or "markers" itself moved among the top keys (the rest's order diffObject saw)
  if (
    reordered(Object.keys(before), Object.keys(after)) &&
    !reordered(Object.keys(restA), Object.keys(restB))
  )
    out.push({ path: ["#order"] });
  return out;
}

const isFile = (t: Touched): t is { file: string } => "file" in t;

/**
 * In a reach (never in what a change touched): any clip id, or any one member name or list id but
 * not a "#" one ("#order", "#place": an order or a place isn't a value inside).
 */
const ANY = "#any";

const sameName = (a: string, b: string): boolean =>
  a === b || (a === ANY && !b.startsWith("#")) || (b === ANY && !a.startsWith("#"));

const sameClip = (a: string | undefined, b: string | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && (a === ANY || b === ANY));

function overlaps(x: Touched, y: Touched): boolean {
  if (isFile(x) || isFile(y)) return isFile(x) && isFile(y) && x.file === y.file;
  if (
    (x.clip === undefined && x.path.length === 0) ||
    (y.clip === undefined && y.path.length === 0)
  )
    return true;
  if (!sameClip(x.clip, y.clip)) return false;
  const n = Math.min(x.path.length, y.path.length);
  for (let i = 0; i < n; i++) if (!sameName(x.path[i] as string, y.path[i] as string)) return false;
  return true;
}

export const FPS: Exclude<Touched, { file: string }> = { path: ["settings", "fps"] };

/**
 * Every frame value of a project, as a reach: the rate, each member the schema marks
 * (`FRAME_FIELD_PATHS`), each prop that may count frames (`FRAME_PROP_PATHS`), and each clip that
 * enters or leaves a track (a clip's timing is in it). A clip's members are named inside any clip.
 */
const FRAME_REACH: readonly Touched[] = Object.freeze(
  (() => {
    const out: Touched[] = [FPS, { path: ["tracks", ANY, "clips"] }];
    for (const f of [...FRAME_FIELD_PATHS, ...FRAME_PROP_PATHS]) {
      const parts = f.split(".").map((k) => (k === "*" ? ANY : k));
      if (parts[0] === "tracks" && parts[2] === "clips")
        out.push({ clip: ANY, path: parts.slice(4) });
      else out.push({ path: parts });
    }
    return out;
  })(),
);

/** True when each of `values` sits inside (or is) a value of `reach`: a later change that
    touches it then touches `reach` too. */
export function touchesCover(reach: readonly Touched[], values: readonly Touched[]): boolean {
  return values.every((t) =>
    reach.some((r) => {
      if (isFile(r) || isFile(t)) return isFile(r) && isFile(t) && r.file === t.file;
      if (r.clip === undefined && r.path.length === 0) return true;
      if (r.clip !== t.clip && !(r.clip === ANY && t.clip !== undefined)) return false;
      return (
        r.path.length <= t.path.length && r.path.every((k, i) => sameName(k, t.path[i] as string))
      );
    }),
  );
}

/** True when a value of `a` is a value of `b`, or holds one or sits inside one. */
export function touchesOverlap(a: readonly Touched[], b: readonly Touched[]): boolean {
  return a.some((x) => b.some((y) => overlaps(x, y)));
}

/** A kept edit can outlive unsaved rate changes, which have no entry to compare against. */
export function undoFrameRate(
  doc: ProjectDoc | undefined,
  reach?: readonly Touched[],
): number | undefined {
  const fps = doc && fpsOf(doc);
  return typeof fps === "number" && (!reach || touchesOverlap(reach, [FPS])) ? fps : undefined;
}

/** Undo and Redo also depend on the units of any frame they restore, even a removed clip's (#275). */
export function undoFootprint(
  touched: readonly Touched[],
  calls: readonly { type: string; payload: unknown }[],
): Touched[] {
  const reach = [...touched, ...undoReach(calls)];
  if (!touchesOverlap(reach, [FPS]) && touchesOverlap(reach, FRAME_REACH)) reach.push(FPS);
  return reach;
}

/**
 * What running `calls` (an entry's undo, or while undone its redo) puts back whole, beyond the
 * values it names leaf by leaf: a restored value at its path (`restoreValue` writes the whole
 * value there, every key of an animated prop or every member of an object), every frame value
 * of the project for a frame rate change's undo or redo (`restoreTiming`), each value a
 * `restoreValues` puts back, a moved clip's place, each track (including its clips), clip,
 * modifier or asset restored, each clip `replaceClips` takes out, the project's `checks`
 * (`restoreRemoved`), each member a `restoreMembers` puts back, a pref, the place of each
 * neighbour a put-back item goes next to (`besides`), the order a reorder's undo puts back,
 * and the whole project for a whole document (`replaceDocument`). A later change to anything here is
 * taken back by running them, so the history asks first (plan Task 18, fix round 1). Calls of
 * other operations reach what their change touched, which the entry already names: a batch's
 * undo keeps to what the whole batch changed (`netUndo`, operations/index.ts).
 */
export function undoReach(calls: readonly { type: string; payload: unknown }[]): Touched[] {
  const out: Touched[] = [];
  for (const c of calls) {
    const p = (isObj(c.payload) ? c.payload : {}) as Obj;
    switch (c.type) {
      case "replaceDocument":
        return [{ path: [] }];
      case "restoreValue":
        if (typeof p.clip === "string" && Array.isArray(p.path))
          out.push({ clip: p.clip, path: p.path.map(String) });
        break;
      case "replaceClips": {
        const ids = [
          ...(Array.isArray(p.remove) ? p.remove : []),
          ...(Array.isArray(p.put)
            ? p.put.map((x) => (isObj(x) && isObj(x.clip) ? x.clip.id : undefined))
            : []),
        ];
        for (const id of ids) if (typeof id === "string") out.push({ clip: id, path: [] });
        for (const x of Array.isArray(p.put) ? p.put : [])
          if (isObj(x)) out.push(...besides(["tracks", x.track, "clips"], x));
        break;
      }
      case "addTrack":
        // A batch can take out a track and put it back, leaving only part of it in the net change.
        if (isObj(p.track)) {
          if (typeof p.track.id === "string") out.push({ path: ["tracks", p.track.id] });
          if (Array.isArray(p.track.clips))
            for (const clip of p.track.clips)
              if (isObj(clip) && typeof clip.id === "string") out.push({ clip: clip.id, path: [] });
        }
        out.push(...besides(["tracks"], p));
        break;
      case "addClip":
        if (isObj(p.clip) && typeof p.clip.id === "string") out.push({ clip: p.clip.id, path: [] });
        out.push(...besides(["tracks", p.track, "clips"], p));
        break;
      case "reorderTracks":
        // an order put back whole: one reordered since is taken back; an item put in or taken out
        // since is not (the undo of its removal asks in turn, by its neighbours, `besides`)
        out.push({ path: ["tracks", "#order"] });
        break;
      case "moveModifier":
      case "addModifier": {
        if (typeof p.clip !== "string") break;
        const place = besides(["modifiers"], p);
        if (typeof p.modifier === "string") {
          out.push({ clip: p.clip, path: ["modifiers", p.modifier, "#place"] });
          if (!place.length) out.push({ clip: p.clip, path: ["modifiers", "#order"] });
        }
        if (isObj(p.modifier) && typeof p.modifier.id === "string")
          out.push({ clip: p.clip, path: ["modifiers", p.modifier.id] });
        for (const t of place) out.push({ ...t, clip: p.clip });
        break;
      }
      case "addMarker":
        // not `besides`: markers have no order, so where it goes back depends on no other
        if (isObj(p.marker) && typeof p.marker.id === "string")
          out.push({ path: ["markers", p.marker.id] });
        break;
      case "restoreRemoved":
        // the clips its call puts back, and the project's checks member whole
        if (isObj(p.call)) out.push(...undoReach([p.call as { type: string; payload: unknown }]));
        out.push({ path: ["checks"] });
        break;
      case "restoreMembers":
        for (const r of Array.isArray(p.restore) ? p.restore : []) {
          if (!isObj(r)) continue;
          const at = memberBase(r.target);
          if (!at) continue;
          for (const m of Array.isArray(r.members) ? r.members : [])
            if (isObj(m) && typeof m.name === "string")
              out.push({ ...at, path: [...at.path, m.name] });
        }
        break;
      case "restoreValues":
        for (const v of Array.isArray(p.values) ? p.values : [])
          if (isObj(v) && Array.isArray(v.path))
            out.push(
              typeof v.clip === "string"
                ? { clip: v.clip, path: v.path.map(String) }
                : { path: v.path.map(String) },
            );
        break;
      case "trimClip":
        // Either edge sets the duration even if another trim in the batch cancelled its
        // change. The start edge also sets the first frame.
        if (typeof p.clip === "string") {
          out.push({ clip: p.clip, path: ["duration"] });
          if (p.edge === "start") out.push({ clip: p.clip, path: ["from"] });
        }
        break;
      case "moveClip":
        // it always names the clip's track: one moved to another track since goes back (#282);
        // and it puts the start back whole (a later move it follows, `clashesWith`)
        if (typeof p.clip === "string" && typeof p.track === "string")
          out.push(
            { clip: p.clip, path: ["#place"] },
            { clip: p.clip, path: ["from"] },
            ...besides(["tracks", p.track, "clips"], p),
          );
        break;
      case "moveClips":
        // its places, and without them its clips' places now, are places in the tracks its
        // clips were on: one moved to another track since would be put at a place meant for
        // another track (and moved relative to it), so it asks, as moveClip's track does (#282)
        if (Array.isArray(p.clips))
          for (const id of p.clips)
            if (typeof id === "string") out.push({ clip: id, path: ["#place"] });
        if (Array.isArray(p.places))
          for (const place of p.places)
            if (isObj(place)) out.push(...besides(["tracks", place.track, "clips"], place));
        break;
      case "restoreTiming":
        for (const v of Array.isArray(p.values) ? p.values : [])
          if (isObj(v) && Array.isArray(v.path))
            out.push(
              typeof v.clip === "string"
                ? { clip: v.clip, path: v.path.map(String) }
                : { path: v.path.map(String) },
            );
        // a rate change changes the meaning of every frame value, not only the ones it rewrote
        // (review r3 R-I1): a later timing change anywhere makes the history ask first
        out.push(...FRAME_REACH);
        break;
      case "restoreAsset": {
        const ids = new Set<string>();
        for (const a of Array.isArray(p.assets) ? p.assets : [])
          if (isObj(a) && isObj(a.asset) && typeof a.asset.id === "string") {
            ids.add(a.asset.id);
            out.push(...besides(["assets"], a));
          }
        for (const id of ids) out.push({ path: ["assets", id] });
        break;
      }
      case "setProjectPref":
      case "restorePref":
        if (typeof p.id === "string") out.push({ path: ["prefs", p.id] });
        break;
    }
  }
  return out;
}

/**
 * The place of each neighbour a put-back names (`neighbours.ts`) in the list at `list`, and the
 * list's order: a neighbour taken out or moved away since, or the list reordered, leaves the place
 * ambiguous, so the history asks.
 */
function besides(list: readonly unknown[], p: Obj): Touched[] {
  if (list.some((k) => typeof k !== "string")) return [];
  const at = list as string[];
  // Unusable ids force a repair to depend on the original list's positions (#259).
  if (p.repairIndex !== undefined) return [{ path: at }];
  const ids = [p.after, p.before].filter((id): id is string => typeof id === "string");
  // the list reordered since: which side of a neighbour each item belongs is lost too
  return ids.length === 0
    ? []
    : [{ path: [...at, "#order"] }, ...ids.map((id) => ({ path: [...at, id, "#place"] }))];
}

/** Where a `restoreMembers` target's members sit, as `touchedValues` names them. */
function memberBase(t: unknown): { clip?: string; path: string[] } | null {
  if (t === "settings") return { path: ["settings"] };
  if (t === "project") return { path: [] };
  if (!isObj(t)) return null;
  if (typeof t.clip === "string" && typeof t.modifier === "string")
    return { clip: t.clip, path: ["modifiers", t.modifier] };
  if (typeof t.clip === "string") return { clip: t.clip, path: [] };
  if (typeof t.track === "string") return { path: ["tracks", t.track] };
  if (typeof t.asset === "string") return { path: ["assets", t.asset] };
  if (typeof t.marker === "string") return { path: ["markers", t.marker] };
  return null;
}
