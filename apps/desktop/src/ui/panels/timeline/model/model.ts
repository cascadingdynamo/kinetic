/**
 * The Timeline's model of a project document: its tracks in order, each track's clips sorted by
 * start with an index for windowing, each clip's keys with the row of the value they key, and
 * every clip edge and key sorted by frame for snapping. Built once per document change. Windowing,
 * hit-testing and snapping are sub-linear in the number of clips; a drag's legality (edits.ts)
 * is linear in the clips of the track it lands on, still well inside a pointer move's budget at
 * 5000 clips on one track (timeline-budget.test.ts).
 *
 * It reads a document as the operations do: what it can't read (a clip without an id or with a
 * fractional frame, a track of an unknown kind) is left out, never thrown over.
 */
import { eachKeyframeId } from "@kinetic/project";
import type { FrameRange } from "./frames.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isWhole = (v: unknown, min: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min;

/** A key as the Timeline draws it: a diamond at `frame` on row `row` of its clip. */
export interface KeyMark {
  readonly id: string;
  readonly frame: number;
  /** The index in its clip's `rows` of the value it keys. */
  readonly row: number;
}

export interface ClipBox {
  readonly id: string;
  /** Its track's index in `TimelineModel.tracks`. */
  readonly track: number;
  readonly from: number;
  /** The frame after its last. */
  readonly end: number;
  /**
   * Its animated values, one row each when the clip is expanded, in the order validation walks
   * them (transform, props, modifiers), as the operations' value path (`["props", name]`,
   * `["transform", key]`, `["modifiers", modifierId, "props", name]`).
   */
  readonly rows: readonly (readonly string[])[];
  /** Its keys inside it (from ≤ frame < end), by frame then row. Keys outside draw nothing. */
  readonly keys: readonly KeyMark[];
}

export interface TrackBox {
  readonly id: string;
  readonly kind: "visual" | "audio";
  readonly locked: boolean;
  readonly index: number;
  /** Its clips by start. */
  readonly clips: readonly ClipBox[];
  /**
   * `reach[i]`: the latest end among `clips[0..i]`. It never goes down, so the first clip that
   * can reach into a range is found by a binary search even if a broken file overlaps clips.
   */
  readonly reach: readonly number[];
}

/** A frame something sits at: a clip edge (no `key`) or a key of `clip`. */
export interface Mark {
  readonly frame: number;
  readonly clip: string;
  readonly key?: string;
}

export interface TimelineModel {
  readonly tracks: readonly TrackBox[];
  readonly clips: ReadonlyMap<string, ClipBox>;
  /** Every clip's start and end, by frame. */
  readonly edges: readonly Mark[];
  /** Every key a clip draws, by frame. */
  readonly keys: readonly Mark[];
}

/** The value path of a key at `path` in a clip (the walk's path, ending "keyframes", i, "id"). */
function valuePath(clip: Obj, path: readonly (string | number)[]): string[] | undefined {
  const at = path.slice(0, -3);
  if (at[0] !== "modifiers") return at.map(String);
  const m = Array.isArray(clip.modifiers) ? clip.modifiers[at[1] as number] : undefined;
  if (!isObj(m) || typeof m.id !== "string") return undefined;
  return ["modifiers", m.id, ...at.slice(2).map(String)];
}

function keysOf(clip: Obj, from: number, end: number): Pick<ClipBox, "rows" | "keys"> {
  const rows: string[][] = [];
  const rowOf = new Map<string, number>();
  const keys: KeyMark[] = [];
  eachKeyframeId(clip, (id, path) => {
    const vp = valuePath(clip, path);
    if (typeof id !== "string" || !vp) return;
    const name = JSON.stringify(vp);
    let row = rowOf.get(name);
    if (row === undefined) {
      row = rows.length;
      rowOf.set(name, row);
      rows.push(vp);
    }
    // the key object: walk the path to the list, then its item
    let v: unknown = clip;
    for (const p of path.slice(0, -1)) v = isObj(v) || Array.isArray(v) ? (v as Obj)[p] : undefined;
    const frame = isObj(v) ? v.frame : undefined;
    if (isWhole(frame, 0) && frame >= from && frame < end) keys.push({ id, frame, row });
  });
  keys.sort((a, b) => a.frame - b.frame || a.row - b.row);
  return { rows, keys };
}

const byFrame = (a: Mark, b: Mark) => a.frame - b.frame;

/** The model of `doc` (a project.json document; anything else gives an empty model). */
export function buildTimeline(doc: unknown): TimelineModel {
  const tracks: TrackBox[] = [];
  const clips = new Map<string, ClipBox>();
  const edges: Mark[] = [];
  const keys: Mark[] = [];
  const raw = isObj(doc) && Array.isArray(doc.tracks) ? doc.tracks : [];
  for (const t of raw) {
    if (!isObj(t) || typeof t.id !== "string" || !Array.isArray(t.clips)) continue;
    if (t.kind !== "visual" && t.kind !== "audio") continue;
    const index = tracks.length;
    const boxes: ClipBox[] = [];
    for (const c of t.clips) {
      if (!isObj(c) || typeof c.id !== "string" || clips.has(c.id)) continue;
      if (!isWhole(c.from, 0) || !isWhole(c.duration, 1)) continue;
      const end = c.from + c.duration;
      const k = t.kind === "visual" ? keysOf(c, c.from, end) : { rows: [], keys: [] as KeyMark[] };
      const box: ClipBox = { id: c.id, track: index, from: c.from, end, ...k };
      boxes.push(box);
      clips.set(c.id, box);
      edges.push({ frame: c.from, clip: c.id }, { frame: end, clip: c.id });
      for (const key of k.keys) keys.push({ frame: key.frame, clip: c.id, key: key.id });
    }
    boxes.sort((a, b) => a.from - b.from || a.end - b.end);
    const reach: number[] = [];
    let far = 0;
    for (const b of boxes) {
      far = Math.max(far, b.end);
      reach.push(far);
    }
    tracks.push({
      id: t.id,
      kind: t.kind,
      locked: t.locked === true,
      index,
      clips: boxes,
      reach,
    });
  }
  edges.sort(byFrame);
  keys.sort(byFrame);
  return { tracks, clips, edges, keys };
}

/** Counts the clips a query looks at (the windowing test's operation budget). */
export interface QueryStats {
  visited: number;
}

/** The first index whose value is > `x` in a list that never goes down (`list.length`: none). */
export function firstAbove(list: readonly number[], x: number, stats?: QueryStats): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (stats) stats.visited++;
    if ((list[mid] as number) > x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** The clips of `t` with any frame in `range`, by start. */
export function clipsInRange(t: TrackBox, range: FrameRange, stats?: QueryStats): ClipBox[] {
  const out: ClipBox[] = [];
  for (let i = firstAbove(t.reach, range.from, stats); i < t.clips.length; i++) {
    const c = t.clips[i] as ClipBox;
    if (stats) stats.visited++;
    if (c.from >= range.to) break;
    if (c.end > range.from) out.push(c);
  }
  return out;
}

/** The clips with any frame in `frames` on the tracks `lanes.first..lanes.last`. */
export function visibleClips(
  m: TimelineModel,
  frames: FrameRange,
  lanes: { first: number; last: number },
  stats?: QueryStats,
): ClipBox[] {
  const out: ClipBox[] = [];
  const last = Math.min(lanes.last, m.tracks.length - 1);
  for (let i = Math.max(0, lanes.first); i <= last; i++)
    out.push(...clipsInRange(m.tracks[i] as TrackBox, frames, stats));
  return out;
}

/** The clip of `t` covering position `frame` (fractional allowed: a pointer's position). */
export function clipAtFrame(t: TrackBox, frame: number): ClipBox | undefined {
  for (let i = firstAbove(t.reach, frame); i < t.clips.length; i++) {
    const c = t.clips[i] as ClipBox;
    if (c.from > frame) return undefined;
    if (c.end > frame) return c;
  }
  return undefined;
}
