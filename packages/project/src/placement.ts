/**
 * Where a clip may go on a track: the one rule behind the operations' overlap refusals (the
 * accepted value they name) and the Timeline's drags (the nearest legal spot a drag shows), so
 * an agent's "where can this go" and a person's drag get the same answer, for one clip or several
 * moved together (`nearestFreeDelta`, moveClips and a selection drag). Spans are whole frames,
 * `end` exclusive (the frame after the clip's last); clips on a track never overlap.
 */

/**
 * A clip's place on its track: its id, first frame and the frame after its last, and its lead:
 * how many frames before `from` its earliest key sits (0 or absent: none).
 *
 * Keys are in project frames (ADR 0014) and move with the clip; a trim leaves keys before its
 * start, where they keep shaping its first frames. So such a key limits how early the clip may
 * start, as frame 0 does: a clip with a lead of 10 starts at frame 10 at the earliest (the
 * operations refuse a key before frame 0, and dropping the key would change the motion).
 */
export interface ClipSpan {
  id: string;
  from: number;
  end: number;
  lead?: number;
}

/** The whole frames an edge or cut may go to, `lo` to `hi` (both included). */
export interface FrameRoom {
  lo: number;
  hi: number;
}

/**
 * The start nearest to `wanted` where a clip `duration` long fits among `others` (spans of the
 * track's other clips, `end` exclusive), never before its `lead` (0: frame 0; see `ClipSpan`);
 * an earlier one wins a tie.
 */
export function nearestFreeStart(
  others: readonly { from: number; end: number }[],
  duration: number,
  wanted: number,
  lead = 0,
): number {
  const spans = [...others].sort((a, b) => a.from - b.from);
  let best = Number.NaN;
  const consider = (free: number, hi: number) => {
    // a clip may start anywhere in lo..hi (hi: last start that still fits)
    const lo = Math.max(free, lead);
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

/**
 * Where one edge of a clip may go while its other edge (`fixed`) stays, among `others` (the rest
 * of its track): a start from the previous clip's end (or 0) to one frame before `fixed`; an end
 * from one frame after `fixed` to the next clip's start (no limit when none follows). The clip is
 * at least 1 frame long.
 */
export function trimRoom(
  others: readonly { from: number; end: number }[],
  edge: "start" | "end",
  fixed: number,
): FrameRoom {
  if (edge === "end") {
    let hi = Number.POSITIVE_INFINITY;
    for (const o of others) if (o.end > fixed && o.from < hi) hi = o.from;
    return { lo: fixed + 1, hi };
  }
  let lo = 0;
  for (const o of others) if (o.from < fixed && o.end > lo) lo = o.end;
  return { lo, hi: fixed - 1 };
}

/** The frames a clip may be split at (the second half's first frame), or null for 1 frame. */
export function splitRange(span: { from: number; end: number }): FrameRoom | null {
  const lo = span.from + 1;
  const hi = span.end - 1;
  return hi >= lo ? { lo, hi } : null;
}

/** The clips a group move takes onto one track, and that track's clips that stay. */
export interface MoveGroup {
  /** The moved clips that land on this track, where they are now (with their `lead`). */
  moved: readonly { from: number; end: number; lead?: number }[];
  /** The track's clips that don't move (the obstacles). */
  others: readonly { from: number; end: number }[];
}

/** A track's obstacles by start, with `reach[i]` the latest end among the first i + 1. */
interface Obstacles {
  from: number[];
  reach: number[];
}

function obstaclesOf(others: readonly { from: number; end: number }[]): Obstacles {
  // a track's clips usually come in start order already (the Timeline's model keeps them so)
  let sorted = true;
  for (let i = 1; i < others.length && sorted; i++)
    sorted = (others[i - 1] as { from: number }).from <= (others[i] as { from: number }).from;
  const list = sorted ? others : [...others].sort((a, b) => a.from - b.from);
  const from = new Array<number>(list.length);
  const reach = new Array<number>(list.length);
  let far = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < list.length; i++) {
    const o = list[i] as { from: number; end: number };
    far = Math.max(far, o.end);
    from[i] = o.from;
    reach[i] = far;
  }
  return { from, reach };
}

/** The first index in a list that never goes down whose value passes `ok` (length: none). */
function firstWhere(list: readonly number[], ok: (v: number) => boolean): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ok(list[mid] as number)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * The delta nearest `wanted` by which every clip of a group may move at once (each `moved` span
 * shifted lands among its track's `others` without overlapping, it and its keys not before
 * frame 0: its `lead`), an
 * earlier one winning a tie; the clips moved together are never each other's obstacles. One
 * clip's group gives what `nearestFreeStart` gives, less its start.
 */
export function nearestFreeDelta(groups: readonly MoveGroup[], wanted: number): number {
  return moveRule(groups)(wanted);
}

/**
 * `nearestFreeDelta` for one group, its tracks read once: the function gives the delta for any
 * `wanted` in a time that grows with the moved clips, not the tracks' (a drag asks it on every
 * pointer move).
 */
export function moveRule(groups: readonly MoveGroup[]): (wanted: number) => number {
  let floor = Number.NEGATIVE_INFINITY;
  for (const g of groups) for (const s of g.moved) floor = Math.max(floor, (s.lead ?? 0) - s.from);
  const tracks = groups.map((g) => ({ moved: g.moved, obs: obstaclesOf(g.others) }));
  // how far the delta must go in `dir` to clear every obstacle a span overlaps at `d` (d: clear);
  // every delta on the way overlaps the same obstacle, so the jump skips no legal one
  const clear = (d: number, dir: 1 | -1): number => {
    let out = d;
    for (const { moved, obs } of tracks)
      for (const s of moved) {
        const lo = s.from + d;
        const hi = s.end + d;
        if (dir > 0) {
          // the obstacles starting before the span's end: the latest end among them
          const j = firstWhere(obs.from, (f) => f >= hi) - 1;
          const far = j >= 0 ? (obs.reach[j] as number) : Number.NEGATIVE_INFINITY;
          if (far > lo) out = Math.max(out, far - s.from);
        } else {
          // the first obstacle (by start) ending after the span's start
          const i = firstWhere(obs.reach, (e) => e > lo);
          const first = obs.from[i];
          if (first !== undefined && first < hi) out = Math.min(out, first - s.end);
        }
      }
    return out;
  };
  const sweep = (start: number, dir: 1 | -1): number => {
    let d = start;
    for (;;) {
      if (d < floor) return Number.NaN;
      const next = clear(d, dir);
      if (next === d) return d;
      d = next;
    }
  };
  return (wanted) => {
    const right = sweep(Math.max(wanted, floor), 1);
    const left = wanted < floor ? Number.NaN : sweep(wanted, -1);
    const best = Number.isNaN(left) || wanted - left > right - wanted ? right : left;
    return best === 0 ? 0 : best; // no minus zero (a start of 0 less 0)
  };
}
