/**
 * Where a change can show (Task 47), from the values it touched (`touchedValues`, touched.ts):
 * the frames to render to check it, or that it needs the whole project rendered, or only a read
 * back. `ChangeResult.verify` (change-result.ts) is made from this and the operations' own
 * `about.verify`.
 *
 * - A visual clip's value: the frames the clip covers before and after (both, so a move checks
 *   where it left too). Its name, colour label and group draw nothing.
 * - A track added or removed: its visual clips' frames; its name or lock draw nothing; anything
 *   else of a visual track (hidden): its clips' frames. The tracks' order: the frames where clips
 *   of two tracks that changed places overlap, as far as both are drawn.
 * - Settings (size, frame rate, length, background), the whole document: the project.
 * - Audio clips, assets, code files and members Kinetic doesn't draw from: a read back
 *   (`changeResult` adds the clips that use an asset whose file changed).
 * - Prefs, muted checks and markers: nothing.
 *
 * Ranges are inclusive (`to` is the last frame), merged where they touch, and kept inside the
 * project's length. When the project got shorter and none is left inside it, its new last frame.
 */
import { projectLength } from "@kinetic/engine";
import type { ProjectDoc } from "./operations/types.js";
import type { Touched } from "./touched.js";

/** Frames `from` to `to`, both included. */
export interface FrameRange {
  from: number;
  to: number;
}

/** The last frame of `project` that can be looked at: one of length 0 still shows frame 0, its
    background. */
export const lastFrame = (project: unknown): number => Math.max(projectLength(project), 1) - 1;

export interface TouchedScope {
  /** Something every frame may show (settings, the whole document). */
  project: boolean;
  /** Something no frame shows but the project holds (an asset, an audio clip): read it back. */
  read: boolean;
  /** The frames the change can show on, merged and in order. With `project`, those it names. */
  ranges: FrameRange[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Clip members that draw nothing. */
const CLIP_META = new Set(["name", "label", "group"]);
/** Track members that draw nothing. */
const TRACK_META = new Set(["name", "locked"]);
/** Top-level members that draw nothing. */
const SILENT = new Set(["prefs", "checks", "markers", "#order"]);

interface Placed {
  visual: boolean;
  span: FrameRange | null;
}

/** Every clip by id: whether its track is visual, and the frames it covers. */
function clipsOf(doc: ProjectDoc): Map<string, Placed> {
  const out = new Map<string, Placed>();
  for (const t of Array.isArray(doc.tracks) ? doc.tracks : []) {
    if (!isObj(t) || !Array.isArray(t.clips)) continue;
    for (const c of t.clips) {
      if (!isObj(c) || typeof c.id !== "string") continue;
      const from = Number(c.from);
      const duration = Number(c.duration);
      const ok = Number.isInteger(from) && Number.isInteger(duration) && duration > 0;
      out.set(c.id, {
        visual: t.kind === "visual",
        span: ok ? { from, to: from + duration - 1 } : null,
      });
    }
  }
  return out;
}

function trackOf(doc: ProjectDoc, id: string): Obj | undefined {
  const t = (Array.isArray(doc.tracks) ? doc.tracks : []).find((x) => isObj(x) && x.id === id);
  return isObj(t) ? t : undefined;
}

/** Merges ranges that overlap or touch, in order, inside 0..`last`. */
export function mergeRanges(ranges: readonly FrameRange[], last = Infinity): FrameRange[] {
  const sorted = ranges
    .map((r) => ({ from: Math.max(0, r.from), to: Math.min(last, r.to) }))
    .filter((r) => r.to >= r.from)
    .sort((a, b) => a.from - b.from);
  const out: FrameRange[] = [];
  for (const r of sorted) {
    const prev = out.at(-1);
    if (prev && r.from <= prev.to + 1) prev.to = Math.max(prev.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

/** The frames in both `a` and `b`, each as `mergeRanges` gives them. */
function common(a: readonly FrameRange[], b: readonly FrameRange[]): FrameRange[] {
  const out: FrameRange[] = [];
  for (let i = 0, j = 0; ; ) {
    const [x, y] = [a[i], b[j]];
    if (!x || !y) return out;
    const both = { from: Math.max(x.from, y.from), to: Math.min(x.to, y.to) };
    if (both.from <= both.to) out.push(both);
    if (x.to < y.to) i++;
    else j++;
  }
}

/** The frames where drawn clips of two visual tracks that changed places overlap. One hidden or
    turned off by the same change has its own touched value. */
function reordered(
  before: ProjectDoc,
  after: ProjectDoc,
  clips: ReadonlyMap<string, Placed>,
): FrameRange[] {
  const placeOf = new Map(
    (Array.isArray(before.tracks) ? before.tracks : []).map((t, i) => [isObj(t) && t.id, i]),
  );
  const tracks = (Array.isArray(after.tracks) ? after.tracks : []).flatMap((t) => {
    const was = isObj(t) ? placeOf.get(t.id) : undefined;
    if (was === undefined || t.kind !== "visual" || t.hidden === true) return [];
    if (!Array.isArray(t.clips)) return [];
    const spans = t.clips.flatMap(
      (c: unknown) => (isObj(c) && c.enabled !== false && clips.get(c.id as string)?.span) || [],
    );
    return [{ was, spans: mergeRanges(spans) }];
  });
  return tracks.flatMap((t, i) =>
    tracks.slice(i + 1).flatMap((over) => (over.was < t.was ? common(t.spans, over.spans) : [])),
  );
}

/** Where the change from `before` to `after`, which touched `touched`, can show. */
export function touchedScope(
  before: ProjectDoc,
  after: ProjectDoc,
  touched: readonly Touched[],
): TouchedScope {
  const was = clipsOf(before);
  const now = clipsOf(after);
  let project = false;
  let read = false;
  const ranges: FrameRange[] = [];
  const clipFrames = (id: string) => {
    for (const p of [was.get(id), now.get(id)]) {
      if (!p) continue;
      if (!p.visual) read = true;
      else if (p.span) ranges.push(p.span);
    }
  };
  const trackFrames = (id: string) => {
    for (const doc of [before, after]) {
      const t = trackOf(doc, id);
      if (!t) continue;
      if (t.kind !== "visual") {
        read = true;
        continue;
      }
      const clips = Array.isArray(t.clips) ? t.clips : [];
      if (clips.length === 0) read = true;
      for (const c of clips) if (isObj(c) && typeof c.id === "string") clipFrames(c.id);
    }
  };
  for (const t of touched) {
    if ("file" in t) {
      read = true;
      continue;
    }
    const [head, id, member] = t.path;
    if (t.clip !== undefined) {
      if (head !== undefined && CLIP_META.has(head) && t.path.length === 1) continue;
      clipFrames(t.clip);
      continue;
    }
    if (head === undefined || head === "settings") project = true;
    else if (head === "tracks") {
      if (id === "#order") {
        // what a clip that changed itself covers is there too
        ranges.push(...reordered(before, after, now));
        read = true;
      } else if (id === undefined) project = true;
      else if (member === undefined) trackFrames(id);
      else if (member === "clips" || TRACK_META.has(member)) continue;
      else trackFrames(id);
    } else if (!SILENT.has(head)) read = true;
  }
  const shown = mergeRanges(ranges, lastFrame(after));
  // all of them went with the end of the project: none would read as nothing to look at
  if (shown.length === 0 && ranges.length > 0 && projectLength(after) < projectLength(before))
    shown.push({ from: lastFrame(after), to: lastFrame(after) });
  return { project, read, ranges: shown };
}
