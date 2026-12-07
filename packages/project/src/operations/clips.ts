/**
 * Shared parts of the clip operations: finding tracks and clips, copying the document along the
 * path of a change (every other object is shared, never changed), walking a clip's keyframed
 * values, and the rules every clip change must keep (spec §4.1): no overlap on a track, ids
 * unique, integer frames ≥ 0, keys in order (a locked track is the shared rule in `rules.ts`).
 */
import { BUILTIN_COMPONENTS, type PropDef } from "@kinetic/engine";
import { z } from "zod";
import { eachKeyframeId } from "../keyframe-ids.js";
import type { Problem } from "../problems.js";
import { audioClipSchema, visualClipSchema } from "../schema.js";
import { validateProject } from "../validate.js";
import { cachedCheck } from "./check-cache.js";
import type { OperationContext } from "./context.js";
import { closest, type Reason, type Refusal, schemaRefusal } from "./refusal.js";
import type { ProjectDoc } from "./types.js";

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An id in a payload. */
export const idField = z.string().min(1);

/** A frame in a payload: a whole number ≥ 0. A fraction is refused, never rounded. */
export const frameField = (name: string) =>
  z
    .number({ error: `${name} must be a whole number of frames (0 or more)` })
    .int({ error: `${name} must be a whole number of frames (0 or more)` })
    .min(0, { error: `${name} must be a whole number of frames (0 or more)` });

export interface Track extends Obj {
  id: string;
  kind: "visual" | "audio";
  clips: Obj[];
}

export interface ClipAt {
  track: Track;
  ti: number;
  clip: Obj;
  ci: number;
}

/** The tracks, if the document has a tracks array; the parts it can't read are skipped. */
export function tracksOf(doc: ProjectDoc): Track[] {
  const ts = doc.tracks;
  if (!Array.isArray(ts)) return [];
  return ts.filter(
    (t): t is Track =>
      isObj(t) &&
      typeof t.id === "string" &&
      (t.kind === "visual" || t.kind === "audio") &&
      Array.isArray(t.clips),
  );
}

export function findTrack(doc: ProjectDoc, id: string): { track: Track; ti: number } | undefined {
  const ts = Array.isArray(doc.tracks) ? (doc.tracks as unknown[]) : [];
  const ti = ts.findIndex((t) => isObj(t) && t.id === id);
  const track = ts[ti];
  if (ti < 0 || !isObj(track) || !Array.isArray(track.clips)) return undefined;
  if (track.kind !== "visual" && track.kind !== "audio") return undefined;
  return { track: track as Track, ti };
}

export function findClip(doc: ProjectDoc, id: string): ClipAt | undefined {
  const ts = Array.isArray(doc.tracks) ? (doc.tracks as unknown[]) : [];
  for (let ti = 0; ti < ts.length; ti++) {
    const t = ts[ti];
    if (!isObj(t) || !Array.isArray(t.clips)) continue;
    if (t.kind !== "visual" && t.kind !== "audio") continue;
    const ci = (t.clips as unknown[]).findIndex((c) => isObj(c) && c.id === id);
    if (ci >= 0) return { track: t as Track, ti, clip: t.clips[ci] as Obj, ci };
  }
  return undefined;
}

const trackName = (t: Track): string =>
  typeof t.name === "string" && t.name !== "" ? t.name : t.id;

/**
 * The refusal for a clip id `doc` doesn't hold: it names the clips there are, by track (the
 * closest few to `id` when there are many), so an agent can pick the right one without reading
 * the project. `field`: the payload member that named it.
 */
export function noClip(doc: ProjectDoc, id: string, field = "clip"): Refusal {
  const all = tracksOf(doc).flatMap((t) =>
    t.clips.filter(isObj).flatMap((c) => (typeof c.id === "string" ? [c.id] : [])),
  );
  const keep = closest(all, id);
  const groups = tracksOf(doc)
    .map((t) => ({
      t,
      ids: t.clips
        .filter(isObj)
        .flatMap((c) => (typeof c.id === "string" && keep.has(c.id) ? [c.id] : [])),
    }))
    .filter((g) => g.ids.length > 0);
  const list =
    groups.length === 0
      ? "The project has no clips."
      : `Clips ${groups.map((g) => `on track ${trackName(g.t)}: ${g.ids.join(", ")}`).join("; ")}.`;
  return {
    code: "clip.notFound",
    message: `There is no clip "${id}". ${list}`,
    field,
    accepted: groups.flatMap((g) => g.ids),
  };
}

/** The refusal for a track id `doc` doesn't hold: it names the tracks there are (id and name). */
export function noTrack(doc: ProjectDoc, id: string, field = "track"): Refusal {
  const all = tracksOf(doc);
  const keep = closest(
    all.map((t) => t.id),
    id,
  );
  const shown = all.filter((t) => keep.has(t.id));
  const named = (t: Track) => (trackName(t) === t.id ? t.id : `${t.id} (${trackName(t)})`);
  return {
    code: "track.notFound",
    message: `There is no track "${id}". ${
      shown.length === 0 ? "The project has no tracks." : `Tracks: ${shown.map(named).join(", ")}.`
    }`,
    field,
    accepted: shown.map((t) => t.id),
  };
}

/** The refusal when `t` is locked, or null (`trackLockProblem` gives it for every operation). */
export function lockedProblem(t: Track): Refusal | null {
  return t.locked === true
    ? {
        code: "track.locked",
        message: `Track "${trackName(t)}" is locked. Unlock it to change its clips.`,
      }
    : null;
}

/**
 * The start nearest to `wanted` where a clip `duration` long fits among `others` (spans of the
 * track's other clips, `end` exclusive), never before 0; an earlier one wins a tie.
 */
export function nearestFreeStart(
  others: readonly { from: number; end: number }[],
  duration: number,
  wanted: number,
): number {
  const spans = [...others].sort((a, b) => a.from - b.from);
  let best = Number.NaN;
  const consider = (lo: number, hi: number) => {
    // a clip may start anywhere in lo..hi (hi: last start that still fits)
    if (hi < lo) return;
    const at = Math.min(Math.max(wanted, lo), hi);
    if (Number.isNaN(best) || Math.abs(at - wanted) < Math.abs(best - wanted)) best = at;
    else if (Math.abs(at - wanted) === Math.abs(best - wanted) && at < best) best = at;
  };
  let free = 0;
  for (const s of spans) {
    consider(free, s.from - duration);
    free = Math.max(free, s.end);
  }
  consider(free, Number.MAX_SAFE_INTEGER);
  return best;
}

/** A clip's place on its track: its id, first frame and the frame after its last. */
export interface ClipSpan {
  id: string;
  from: number;
  end: number;
}

/**
 * What an overlap refusal says would work, for the operation that caused it: the payload member
 * to change (`field`), the value that fits (`accepted`) and a sentence naming it. `moved` is the
 * changed clip, `others` the rest of its track.
 */
export type OverlapFix = (
  moved: ClipSpan,
  others: readonly ClipSpan[],
) => { field?: string; accepted: number; says: string };

/** An overlap fixed by starting the clip elsewhere: `field` names its start (moveClip, addClip). */
export const startElsewhere =
  (field?: string | ((moved: ClipSpan) => string | undefined)): OverlapFix =>
  (moved, others) => {
    const free = nearestFreeStart(others, moved.end - moved.from, moved.from);
    const f = typeof field === "function" ? field(moved) : field;
    return {
      ...(f !== undefined ? { field: f } : {}),
      accepted: free,
      says: `The nearest free start is frame ${free}.`,
    };
  };

/**
 * An overlap fixed by trimming less (trimClip's `frame`): an end no later than the next clip's
 * start, or a start no earlier than the previous clip's end.
 */
export const trimLess =
  (edge: "start" | "end"): OverlapFix =>
  (moved, others) => {
    if (edge === "end") {
      const next = Math.min(...others.filter((o) => o.end > moved.from).map((o) => o.from));
      return { field: "frame", accepted: next, says: `The latest end that fits is frame ${next}.` };
    }
    const prev = Math.max(0, ...others.filter((o) => o.from < moved.end).map((o) => o.end));
    return {
      field: "frame",
      accepted: prev,
      says: `The earliest start that fits is frame ${prev}.`,
    };
  };

/** The document with the clips of the tracks at the given indices replaced. */
export function withClips(doc: ProjectDoc, changes: ReadonlyMap<number, Obj[]>): ProjectDoc {
  const ts = doc.tracks as unknown[];
  return {
    ...doc,
    tracks: ts.map((t, i) => {
      const clips = changes.get(i);
      return clips ? { ...(t as Obj), clips } : t;
    }),
  };
}

/** Where a keyframed value sits in a clip. */
export type Place =
  | { in: "props"; name: string }
  | { in: "transform"; name: string }
  | { in: "modifier"; index: number; name: string };

export interface Keyed extends Obj {
  keyframes: Obj[];
}

export const isKeyed = (v: unknown): v is Keyed =>
  isObj(v) && Array.isArray(v.keyframes) && v.keyframes.every(isObj);

/** Copies an object, mapping its values (an own "__proto__" key stays data). */
function mapValues(o: Obj, fn: (k: string, v: unknown) => unknown): Obj {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(k, v)]));
}

/**
 * The clip with every keyframed value (props, transform, modifier props) passed through `fn`;
 * everything else is shared as it is.
 */
export function mapKeyed(clip: Obj, fn: (v: Keyed, at: Place) => Keyed): Obj {
  const out: Obj = { ...clip };
  if (isObj(clip.props))
    out.props = mapValues(clip.props, (name, v) => (isKeyed(v) ? fn(v, { in: "props", name }) : v));
  if (isObj(clip.transform))
    out.transform = mapValues(clip.transform, (name, v) =>
      isKeyed(v) ? fn(v, { in: "transform", name }) : v,
    );
  if (Array.isArray(clip.modifiers))
    out.modifiers = clip.modifiers.map((m, index) =>
      isObj(m) && isObj(m.props)
        ? {
            ...m,
            props: mapValues(m.props, (name, v) =>
              isKeyed(v) ? fn(v, { in: "modifier", index, name }) : v,
            ),
          }
        : m,
    );
  return out;
}

/**
 * The clip's keys, every keyframed value's, `delta` frames later (earlier when negative): what a
 * whole-clip move does to them (moveClip), and what an undo that follows a move does to the
 * values it puts back (`shift.ts`, #282). A key without a number frame stays as it is.
 */
export function shiftKeys(clip: Obj, delta: number): Obj {
  if (delta === 0) return clip;
  return mapKeyed(clip, (v) => ({
    ...v,
    keyframes: v.keyframes.map((k) =>
      typeof k.frame === "number" ? { ...k, frame: k.frame + delta } : k,
    ),
  }));
}

/** The clip moved whole by `delta` frames: its start and every key (spec §7.1). */
export function shiftedClip(clip: Obj, delta: number): Obj {
  return { ...shiftKeys(clip, delta), from: Number(clip.from) + delta };
}

/** Calls `fn` on every keyframed value of the clip. */
export function eachKeyed(clip: Obj, fn: (v: Keyed, at: Place) => void): void {
  mapKeyed(clip, (v, at) => {
    fn(v, at);
    return v;
  });
}

/** Every id the document holds (assets, tracks, clips, modifiers, keyframes): ids to avoid. */
export function takenIds(doc: ProjectDoc): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (isObj(v) && typeof v.id === "string") out.add(v.id);
  };
  if (Array.isArray(doc.assets)) doc.assets.forEach(add);
  for (const t of tracksOf(doc)) {
    add(t);
    for (const c of t.clips) {
      if (!isObj(c)) continue;
      add(c);
      if (Array.isArray(c.modifiers)) c.modifiers.forEach(add);
      eachKeyed(c, (v) => {
        v.keyframes.forEach(add);
      });
    }
  }
  return out;
}

/** The zod issues in plain words, each with where it is once (`schemaRefusal`'s wording). */
function issueText(err: z.ZodError): string {
  return schemaRefusal("clip", err).message.replace(/^Bad clip payload: /, "");
}

/**
 * Why the document after a clip change breaks a rule, or null. `clips` are the clips the change
 * made or changed (their shape, keys and asset are checked), `tracks` the tracks it changed
 * (checked for overlap). Ids are checked across the whole project.
 */
export function clipRulesProblem(
  doc: ProjectDoc,
  clips: ReadonlySet<string>,
  tracks: ReadonlySet<string>,
  overlap: OverlapFix = startElsewhere(),
): Reason {
  const ids = new Set<string>();
  const keyIds = new Set<string>();
  const taken = (id: string) => `The id "${id}" is already used in this project`;
  if (Array.isArray(doc.assets))
    for (const a of doc.assets) {
      if (!isObj(a) || typeof a.id !== "string") continue;
      if (ids.has(a.id)) return taken(a.id);
      ids.add(a.id);
    }
  const assets = new Map(
    (Array.isArray(doc.assets) ? doc.assets : []).filter(isObj).map((a) => [a.id, a]),
  );
  for (const t of tracksOf(doc)) {
    if (ids.has(t.id)) return taken(t.id);
    ids.add(t.id);
    for (const c of t.clips) {
      if (!isObj(c)) return `A clip on track "${t.id}" is not an object`;
      if (typeof c.id === "string") {
        if (ids.has(c.id)) return taken(c.id);
        ids.add(c.id);
      }
      let keyProblem: string | null = null;
      const mine = typeof c.id === "string" && clips.has(c.id);
      // the ids validation counts, by the same walk (an audio clip holds no keys)
      if (t.kind !== "audio")
        eachKeyframeId(c, (id) => {
          if (typeof id !== "string" || id === "") return;
          if (keyIds.has(id)) keyProblem ??= `The keyframe id "${id}" is already used`;
          keyIds.add(id);
        });
      if (mine)
        eachKeyed(c, (v) => {
          let prev = Number.NEGATIVE_INFINITY;
          for (const k of v.keyframes) {
            if (typeof k.id !== "string" || k.id === "")
              keyProblem ??= `A key of clip "${String(c.id)}" has no id`;
            const f = k.frame;
            if (typeof f !== "number" || !Number.isInteger(f))
              keyProblem ??= `A key of clip "${String(c.id)}" is not at a whole frame`;
            else if (f < 0)
              keyProblem ??= `A key of clip "${String(c.id)}" would be before frame 0`;
            else if (f <= prev)
              keyProblem ??= `The keys of clip "${String(c.id)}" are not in frame order`;
            if (typeof f === "number") prev = f;
          }
        });
      if (keyProblem) return keyProblem;
      if (!mine) continue;
      const r = (t.kind === "visual" ? visualClipSchema : audioClipSchema).safeParse(c);
      if (!r.success) {
        const other = t.kind === "visual" ? "an audio" : "a visual";
        const wrongKind =
          t.kind === "visual" ? "asset" in c && !("component" in c) : "component" in c;
        if (wrongKind)
          return `Clip "${String(c.id)}" is ${other} clip and track "${trackName(t)}" is ${t.kind === "visual" ? "a visual" : "an audio"} track`;
        return `Clip "${String(c.id)}": ${issueText(r.error)}`;
      }
      if (t.kind === "audio") {
        const a = assets.get(c.asset);
        if (!a)
          return `Clip "${String(c.id)}" uses asset "${String(c.asset)}", which is not in the project`;
        if (a.type !== "audio") return `Asset "${String(c.asset)}" is not audio`;
      }
    }
    if (!tracks.has(t.id)) continue;
    const byStart = t.clips
      .filter(isObj)
      .map((c) => ({
        id: String(c.id),
        from: Number(c.from),
        end: Number(c.from) + Number(c.duration),
      }))
      .sort((a, b) => a.from - b.from);
    for (let i = 1; i < byStart.length; i++) {
      const a = byStart[i - 1];
      const b = byStart[i];
      if (a && b && b.from < a.end) {
        const [moved, other] = clips.has(b.id) ? [b, a] : [a, b];
        const fix = overlap(
          moved,
          byStart.filter((x) => x !== moved),
        );
        return {
          code: "clip.overlap",
          message: `Clip "${moved.id}" would overlap clip "${other.id}" on track "${trackName(t)}". ${fix.says}`,
          ...(fix.field !== undefined ? { field: fix.field } : {}),
          accepted: fix.accepted,
        };
      }
    }
  }
  return null;
}

/** Why a clip's `from` or `duration` is not a whole number of frames (from ≥ 0, duration ≥ 1). */
export function clipFramesProblem(clip: Obj): string | null {
  const whole = (v: unknown, min: number) =>
    typeof v === "number" && Number.isInteger(v) && v >= min;
  if (!whole(clip.from, 0)) return "from must be a whole number of frames (0 or more)";
  if (!whole(clip.duration, 1)) return "duration must be a whole number of frames (1 or more)";
  return null;
}

/** Where a clip starting at `from` goes in `clips`: before the first clip that starts later. */
export function startOrderIndex(clips: readonly Obj[], from: number): number {
  const i = clips.findIndex((c) => Number(c.from) > from);
  return i < 0 ? clips.length : i;
}

/** The index past the end of a track's clips, as a refusal. */
export const indexProblem = (index: number, t: Track, length: number): string =>
  `index ${index} is past the end of track "${trackName(t)}" (${length} clips)`;

/**
 * The components validation knows: the table when there is one, then the built-ins, which win a
 * name both have (main checks project.json against the built-ins alone, so a project component
 * named like one must not let a change through that main would refuse to write).
 */
export function registryOf(ctx: OperationContext): Map<string, { props: Record<string, PropDef> }> {
  return new Map<string, { props: Record<string, PropDef> }>([
    ...(ctx.components ?? []),
    ...BUILTIN_COMPONENTS,
  ]);
}

/** The id of the clip a problem is about: its clipId, or the clip its path points into. */
function problemClip(doc: ProjectDoc, x: Problem): string | undefined {
  if (x.clipId !== undefined) return x.clipId;
  const [a, ti, b, ci] = x.path;
  if (a !== "tracks" || b !== "clips" || typeof ti !== "number" || typeof ci !== "number")
    return undefined;
  const t = (doc.tracks as unknown[] | undefined)?.[ti];
  const c = isObj(t) && Array.isArray(t.clips) ? t.clips[ci] : undefined;
  return isObj(c) && typeof c.id === "string" ? c.id : undefined;
}

/**
 * The document with only the given clips on its tracks (every track, asset, setting and other
 * member kept): what validation needs to judge those clips. A clip's own checks (its shape, props,
 * keys, transform, modifiers, asset) don't look at other clips; the checks that do (ids unique
 * across the project, overlap on a track) are `clipRulesProblem`'s, which runs first over the
 * whole document.
 */
export function withOnlyClips(doc: ProjectDoc, clips: ReadonlySet<string>): ProjectDoc {
  if (!Array.isArray(doc.tracks)) return doc;
  return {
    ...doc,
    tracks: doc.tracks.map((t) =>
      isObj(t) && Array.isArray(t.clips)
        ? {
            ...t,
            clips: t.clips.filter((c) => isObj(c) && typeof c.id === "string" && clips.has(c.id)),
          }
        : t,
    ),
  };
}

/** A validation error about one clip: its code, message, place inside the clip, and the clip. */
interface ClipError {
  code: string;
  message: string;
  /** The path inside the clip (after `tracks, i, clips, j`). */
  inner: (string | number)[];
  clip: string;
}

/**
 * The validation errors (as `validateProject` reports them, with the built-ins and the component
 * table) about the given clips. A component that isn't known is not counted: main doesn't build
 * components, the render worker reports it. Only those clips are validated (`withOnlyClips`), so
 * the cost follows the change, not the project (spec §4 budgets); `ctx.checkScope: "document"`
 * validates the whole document instead (the equivalence test compares the two).
 */
function clipErrors(
  doc: ProjectDoc,
  clips: ReadonlySet<string>,
  ctx: OperationContext,
): ClipError[] {
  const scope = ctx.checkScope ?? "touched";
  return cachedCheck(doc, `clips:${scope}:${JSON.stringify([...clips].sort())}`, () =>
    clipErrorsNow(doc, clips, ctx),
  );
}

function clipErrorsNow(
  doc: ProjectDoc,
  clips: ReadonlySet<string>,
  ctx: OperationContext,
): ClipError[] {
  const judged = ctx.checkScope === "document" ? doc : withOnlyClips(doc, clips);
  const out: ClipError[] = [];
  for (const x of validateProject(judged, registryOf(ctx), ctx.modifiers).problems) {
    if (x.severity !== "error" || x.code === "unknown-component") continue;
    const id = problemClip(judged, x);
    if (id === undefined || !clips.has(id)) continue;
    out.push({ code: x.code, message: x.message, inner: x.path.slice(4), clip: id });
  }
  return out;
}

/**
 * Why the document after a clip change breaks a rule, or null: the rules every clip change keeps
 * (`clipRulesProblem`), then that the clips it made or changed have no validation error they
 * didn't have before (a prop of the wrong type, a misspelt keyframe key, an easing that doesn't
 * exist...). A file with errors refuses every later change, its undo too, so such a change is
 * refused here (hard rule 3). `sources`: the clips the changed ones came from, whose errors were
 * already there (a split's new half keeps its clip's errors). `overlap`: what an overlap's refusal
 * says would work, for the calling operation (default: the nearest free start, no field).
 */
export function clipResultProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  clips: ReadonlySet<string>,
  tracks: ReadonlySet<string>,
  ctx: OperationContext,
  o: { sources?: ReadonlySet<string>; overlap?: OverlapFix } = {},
): Reason {
  const sources = o.sources ?? clips;
  const rules = clipRulesProblem(after, clips, tracks, o.overlap);
  if (rules) return rules;
  const now = clipErrors(after, clips, ctx);
  if (now.length === 0) return null;
  const had = new Set(clipErrors(before, sources, ctx).map((x) => `${x.code}\0${x.message}`));
  const added = now.find((x) => !had.has(`${x.code}\0${x.message}`));
  if (!added) return null;
  const where = added.inner.join(".");
  return `Clip "${added.clip}": ${added.message}${where ? ` (at ${where})` : ""}`;
}
