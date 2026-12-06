/**
 * Where a clip may go on a track: the one rule behind the operations' overlap refusals (the
 * accepted value they name) and the Timeline's drags (the nearest legal spot a drag shows), so
 * an agent's "where can this go" and a person's drag get the same answer. Spans are whole frames,
 * `end` exclusive (the frame after the clip's last); clips on a track never overlap.
 */

/** A clip's place on its track: its id, first frame and the frame after its last. */
export interface ClipSpan {
  id: string;
  from: number;
  end: number;
}

/** The whole frames an edge or cut may go to, `lo` to `hi` (both included). */
export interface FrameRoom {
  lo: number;
  hi: number;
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
