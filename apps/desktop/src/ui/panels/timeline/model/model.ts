/**
 * The Timeline's model of a project document: its tracks in order, each track's clips sorted by
 * start with an index for windowing, each clip's keys with the row of the value they key, and
 * every clip edge and key sorted by frame for snapping. Built once per document change, and only
 * for what changed (`updateTimeline`: a track or clip object the edit didn't copy keeps its box;
 * a one-clip edit in 5000 clips fits the edit's 16 ms, where a full build doesn't, also with all
 * 5000 on the edited track). The edited track's sort and the merge of every track's marks stay
 * linear in all marks: cheap next to building boxes, and held by the update rows of
 * timeline-budget.test.ts. Windowing,
 * hit-testing and snapping are sub-linear in the number of clips; a drag's legality (edits.ts)
 * is linear in the clips of the track it lands on: a drag reads them once, at pointer-down
 * (`prepareMove`, half a frame at 5000 clips on one track), and each pointer move after that is
 * sub-linear too (timeline-budget.test.ts).
 *
 * The Timeline shows only what validation accepts; Live Checks names the rest. A clip it can't
 * read (no id, a fractional or missing frame, a duration under 1, an id already used on an
 * earlier track) and a track of an unknown kind are left out, never thrown over. Such a clip still
 * takes up its frames where the operations would count it (`TrackBox.hidden`), so a drag's legal
 * spot agrees with the refusal, and `unread` counts the clips left out.
 */
import { CLIP_LABELS, type ClipLabel, type ClipSpan, eachKeyframeId } from "@kinetic/project";
import { clipName, textOf } from "../../../../shared/clip-name.js";
import type { ComponentTable } from "../../../../shared/component-table.js";
import type { FrameRange } from "./frames.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isWhole = (v: unknown, min: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min;

/** A key as the Timeline draws it: a diamond at `frame` on row `row` of its clip. */
export interface KeyMark {
  readonly easing?: unknown;
  readonly id: string;
  readonly frame: number;
  /** The index in its clip's `rows` of the value it keys. */
  readonly row: number;
}

/** Coincident centres keep the first value, unless a selected value is covered by
    an unselected one. Drawing and pressing must agree about which key is on top. */
export function preferStackKey(
  current: Pick<KeyMark, "id">,
  next: Pick<KeyMark, "id">,
  selected: ReadonlySet<string> | undefined,
): boolean {
  return selected?.has(next.id) === true && !selected.has(current.id);
}

export interface ClipBox {
  /** Immutable source for schema lookups when the component table changes. */
  readonly source: Readonly<Obj>;
  readonly id: string;
  /** What its label shows: its own name, else its component's (an audio clip: its file's). */
  readonly name: string;
  /** Its colour label, when it has one from the list (any other value is Live Checks'). */
  readonly label?: ClipLabel;
  /** Off (`enabled: false`): neither drawn nor heard; the Timeline shows it dimmed. */
  readonly enabled: boolean;
  /** Its group's id: clips that share one select and move together (#11). */
  readonly group?: string;
  /** Its track's index in `TimelineModel.tracks`. */
  readonly track: number;
  readonly from: number;
  /** The frame after its last. */
  readonly end: number;
  /**
   * Its animated values, one row each when the clip is expanded, in the order validation walks
   * them (transform, props, modifiers), as the operations' value path (`["props", name]`,
   * `["transform", key]`, `["modifiers", modifierId, "props", name]`). An open clip's are its
   * track's rows instead (`alignRows`): undefined where it doesn't animate that row's value.
   */
  readonly rows: readonly (readonly string[] | undefined)[];
  /** Its keys inside it (from ≤ frame < end), by frame then row. Keys outside draw nothing. */
  readonly keys: readonly KeyMark[];
  /** Still editable in a selected group, never drawn, hit or snapped. */
  readonly trimmedKeys?: readonly KeyMark[];
  /** An audio clip's sound (Task 39): its asset and how many frames into it the clip starts
      (`offset`, the engine's content time). */
  readonly sound?: { readonly asset: string; readonly offset: number };
}

export interface TrackBox {
  readonly id: string;
  /** Its name, or its id when it has none to show. */
  readonly name: string;
  readonly kind: "visual" | "audio";
  readonly locked: boolean;
  /** Hidden (a visual track) or muted (an audio one): not drawn or heard, in the Preview or the
      export. */
  readonly off: boolean;
  readonly index: number;
  /**
   * Its place in the document's tracks (moveClips's `tracks` counts these). The same as `index`
   * unless a track before it couldn't be read.
   */
  readonly place: number;
  /** Its clips by start. */
  readonly clips: readonly ClipBox[];
  /**
   * The frames the track's unreadable clips still take up, as the operations count neighbours
   * (`Number(from)`, `from + duration`), widened to whole frames: obstacles for a drag, never
   * drawn or hit.
   */
  readonly hidden: readonly ClipSpan[];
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
  /** How many clips the model couldn't read and left out (the trace of what it doesn't show). */
  readonly unread: number;
}

/** The value path of a key at `path` in a clip (the walk's path, ending "keyframes", i, "id"). */
function valuePath(clip: Obj, path: readonly (string | number)[]): string[] | undefined {
  const at = path.slice(0, -3);
  if (at[0] !== "modifiers") return at.map(String);
  const m = Array.isArray(clip.modifiers) ? clip.modifiers[at[1] as number] : undefined;
  if (!isObj(m) || typeof m.id !== "string") return undefined;
  return ["modifiers", m.id, ...at.slice(2).map(String)];
}

function keysOf(
  clip: Obj,
  from: number,
  end: number,
): Pick<ClipBox, "rows" | "keys" | "trimmedKeys"> {
  const rows: string[][] = [];
  const rowOf = new Map<string, number>();
  const keys: KeyMark[] = [];
  const trimmedKeys: KeyMark[] = [];
  eachKeyframeId(clip, (id, path) => {
    // the key object: walk the path to the list, then its item
    let v: unknown = clip;
    for (const p of path.slice(0, -1)) v = isObj(v) || Array.isArray(v) ? (v as Obj)[p] : undefined;
    const frame = isObj(v) ? v.frame : undefined;
    const vp = valuePath(clip, path);
    if (typeof id !== "string" || !vp) return;
    const name = JSON.stringify(vp);
    let row = rowOf.get(name);
    if (row === undefined) {
      row = rows.length;
      rowOf.set(name, row);
      rows.push(vp);
    }
    if (isWhole(frame, 0))
      (frame >= from && frame < end ? keys : trimmedKeys).push({
        id,
        frame,
        row,
        easing: isObj(v) ? v.easing : undefined,
      });
  });
  keys.sort((a, b) => a.frame - b.frame || a.row - b.row);
  return trimmedKeys.length ? { rows, keys, trimmedKeys } : { rows, keys };
}

const byFrame = (a: Mark, b: Mark) => a.frame - b.frame;

const LABELS: ReadonlySet<unknown> = new Set(CLIP_LABELS);
const labelOf = (v: unknown): boolean => LABELS.has(v);

/** What a track's build leaves for the next build: its marks, and whether it read every clip. */
interface Built {
  /** Its clips' edges and keys, by frame (ties in document order). */
  readonly edges: readonly Mark[];
  readonly keys: readonly Mark[];
  /** Its clips in document order, the order a build adds them to the model's map. */
  readonly read: readonly ClipBox[];
  readonly unread: number;
  /** Whether a clip was left out because an earlier track used its id. */
  readonly shadowed: boolean;
}

/** Each box's build, for `updateTimeline` (a box is never changed once built). */
const builtOf = new WeakMap<TrackBox, Built>();
/** The box built for a clip object, reused while it sits on a track at the same index. */
const boxOf = new WeakMap<object, ClipBox>();

/** Runs each by frame, as one list by frame; a tie keeps the earlier run's mark first. */
function mergeRuns(runs: readonly (readonly Mark[])[]): readonly Mark[] {
  if (runs.length === 0) return [];
  if (runs.length === 1) return runs[0] as readonly Mark[];
  const mid = runs.length >> 1;
  const a = mergeRuns(runs.slice(0, mid));
  const b = mergeRuns(runs.slice(mid));
  const out = new Array<Mark>(a.length + b.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < b.length)
    out[k++] = (b[j] as Mark).frame < (a[i] as Mark).frame ? (b[j++] as Mark) : (a[i++] as Mark);
  while (i < a.length) out[k++] = a[i++] as Mark;
  while (j < b.length) out[k++] = b[j++] as Mark;
  return out;
}

/** Track `t` (document place `place`) as box `index`; `clips` holds the earlier tracks' clips. */
function buildTrack(
  t: Obj & { id: string; clips: unknown[]; kind: "visual" | "audio" },
  place: number,
  index: number,
  clips: Map<string, ClipBox>,
  components: ComponentTable | null,
  assets: unknown,
): TrackBox {
  const hidden: ClipSpan[] = [];
  const edges: Mark[] = [];
  const keys: Mark[] = [];
  const read: ClipBox[] = [];
  let unread = 0;
  let shadowed = false;
  for (const c of t.clips) {
    // an unchanged clip object gives the same box (documents are never changed in place)
    const had = isObj(c) ? boxOf.get(c) : undefined;
    if (
      had &&
      had.track === index &&
      !clips.has(had.id) &&
      had.name === clipName(had.source, components, assets)
    ) {
      clips.set(had.id, had);
      read.push(had);
      edges.push({ frame: had.from, clip: had.id }, { frame: had.end, clip: had.id });
      for (const key of had.keys) keys.push({ frame: key.frame, clip: had.id, key: key.id });
      continue;
    }
    if (
      !isObj(c) ||
      typeof c.id !== "string" ||
      clips.has(c.id) ||
      !isWhole(c.from, 0) ||
      !isWhole(c.duration, 1)
    ) {
      unread++;
      if (isObj(c) && typeof c.id === "string" && clips.has(c.id)) shadowed = true;
      // the operations read a neighbour's frames with Number(): one that gives a span counts,
      // widened to whole frames so a drag's spot stays whole (hard rule 1)
      const from = isObj(c) ? Number(c.from) : Number.NaN;
      const end = isObj(c) ? from + Number(c.duration) : Number.NaN;
      if (end > from)
        hidden.push({
          id: isObj(c) ? String(c.id) : "",
          from: Math.floor(from),
          end: Math.ceil(end),
        });
      continue;
    }
    const end = c.from + c.duration;
    const k = t.kind === "visual" ? keysOf(c, c.from, end) : { rows: [], keys: [] as KeyMark[] };
    const box: ClipBox = {
      source: c,
      id: c.id,
      name: clipName(c, components, assets),
      ...(labelOf(c.label) ? { label: c.label as ClipLabel } : {}),
      enabled: c.enabled !== false,
      ...(textOf(c.group) ? { group: c.group as string } : {}),
      track: index,
      from: c.from,
      end,
      ...k,
      ...(t.kind === "audio" && textOf(c.asset)
        ? {
            sound: {
              asset: c.asset as string,
              offset: Number.isInteger(c.offset) ? (c.offset as number) : 0,
            },
          }
        : {}),
    };
    clips.set(c.id, box);
    boxOf.set(c, box);
    read.push(box);
    edges.push({ frame: c.from, clip: c.id }, { frame: end, clip: c.id });
    for (const key of k.keys) keys.push({ frame: key.frame, clip: c.id, key: key.id });
  }
  const boxes = [...read].sort((a, b) => a.from - b.from || a.end - b.end);
  const reach: number[] = [];
  let far = 0;
  for (const b of boxes) {
    far = Math.max(far, b.end);
    reach.push(far);
  }
  const box: TrackBox = {
    id: t.id,
    name: typeof t.name === "string" && t.name.trim() !== "" ? t.name : t.id,
    kind: t.kind,
    locked: t.locked === true,
    off: (t.kind === "audio" ? t.muted : t.hidden) === true,
    index,
    place,
    clips: boxes,
    hidden,
    reach,
  };
  builtOf.set(box, {
    edges: edges.sort(byFrame),
    keys: keys.sort(byFrame),
    read,
    unread,
    shadowed,
  });
  return box;
}

/**
 * The model of `doc`, reusing what `prev` (the model of `prevDoc`) built for a track whose
 * object the document still holds at the same place (an operation copies only the tracks it
 * changes): one edit rebuilds the tracks it touched, not the project. The result is what
 * `buildTimeline(doc)` gives (a property test). Documents are never changed in place; a track
 * is rebuilt when its index moved, when an earlier track used one of its ids, or when one of
 * its clips was left out for an id an earlier track used, and an audio track when the assets
 * changed (they name its clips). `components` (the project's table)
 * names its clips: when the names it gives change, start again without `prev`.
 */
export function updateTimeline(
  prev: TimelineModel | null,
  prevDoc: unknown,
  doc: unknown,
  components: ComponentTable | null = null,
): TimelineModel {
  const was = prev && isObj(prevDoc) && Array.isArray(prevDoc.tracks) ? prevDoc.tracks : [];
  const old = new Map<number, TrackBox>();
  for (const t of prev?.tracks ?? []) old.set(t.place, t);
  const tracks: TrackBox[] = [];
  const clips = new Map<string, ClipBox>();
  const raw = isObj(doc) && Array.isArray(doc.tracks) ? doc.tracks : [];
  const assets = isObj(doc) ? doc.assets : undefined;
  const sameAssets = isObj(prevDoc) && prevDoc.assets === assets;
  for (const [place, t] of raw.entries()) {
    if (!isObj(t) || typeof t.id !== "string" || !Array.isArray(t.clips)) continue;
    if (t.kind !== "visual" && t.kind !== "audio") continue;
    const index = tracks.length;
    const reuse = was[place] === t ? old.get(place) : undefined;
    const built = reuse && builtOf.get(reuse);
    if (
      reuse &&
      built &&
      reuse.index === index &&
      (sameAssets || t.kind === "visual") &&
      !built.shadowed &&
      built.read.every((c) => !clips.has(c.id))
    ) {
      for (const c of built.read) clips.set(c.id, c);
      tracks.push(reuse);
    } else
      tracks.push(
        buildTrack(t as Parameters<typeof buildTrack>[0], place, index, clips, components, assets),
      );
  }
  // each track's marks are by frame: merged in track order, as a stable sort of all of them
  const all = tracks.map((t) => builtOf.get(t) as Built);
  const edges = mergeRuns(all.map((b) => b.edges));
  const keys = mergeRuns(all.map((b) => b.keys));
  const unread = all.reduce((n, b) => n + b.unread, 0);
  return { tracks, clips, edges, keys, unread };
}

/** The model of `doc` (a project.json document; anything else gives an empty model). */
export function buildTimeline(doc: unknown): TimelineModel {
  return updateTimeline(null, null, doc);
}

/** Each model's groups: group id to its clips in track then start order. */
const groupsOf = new WeakMap<TimelineModel, ReadonlyMap<string, readonly string[]>>();

/**
 * The clips that select and move with `clip` (#11): every clip of its group, the clip itself
 * last (the selection's primary); just `[clip]` for a clip in no group. One scan of the model the
 * first time it is asked, then a lookup.
 */
export function groupOf(m: TimelineModel, clip: string): readonly string[] {
  const group = m.clips.get(clip)?.group;
  if (group === undefined) return [clip];
  let groups = groupsOf.get(m);
  if (!groups) {
    const g = new Map<string, string[]>();
    for (const t of m.tracks)
      for (const c of t.clips) {
        if (c.group === undefined) continue;
        const list = g.get(c.group);
        if (list) list.push(c.id);
        else g.set(c.group, [c.id]);
      }
    groups = g;
    groupsOf.set(m, groups);
  }
  return [...(groups.get(group) ?? []).filter((id) => id !== clip), clip];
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
