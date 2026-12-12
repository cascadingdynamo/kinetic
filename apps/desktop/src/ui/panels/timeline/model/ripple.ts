/**
 * Ripple edits (plan Task 38, #11; owner answer 5: commands, not a mode): Delete and Close the
 * Gap, and trim an edge to the playhead keeping the rest of the track in step. No new operation:
 * a ripple is `removeClip`, `trimClip` and `moveClips` calls written as one batch (spec §4).
 *
 * - Per track: the clips after a cut on the same track move by what was cut (a removed clip's
 *   length; a trim's change). Several cuts on one track add up for the clips after them all.
 * - Groups (#11): a moved clip takes its group with it, on any track, so a linked sound keeps in
 *   step. A group moves by its member's largest move; a clip a trim cuts keeps its own move.
 * - Nothing here checks a lock (#309's one lock rule): a ripple that would remove, trim or move a
 *   clip on a locked track is sent whole, and the operations refuse it whole, the lock the cause.
 * - The order keeps every call legal on its own: what makes room (removals, shortening trims)
 *   first, then the moves (back, nearest first; on, furthest first), then what fills room
 *   (lengthening trims).
 */
import type { OperationCall } from "@kinetic/project";
import { wholeFrame } from "./frames.js";
import { type ClipBox, groupOf, type TimelineModel } from "./model.js";

/** Each clip's move, by id, from the cuts on its track. */
type Moves = Map<string, number>;

/** Adds `by` to every clip of `c`'s track that starts at or after `at` (not those in `skip`). */
function after(
  m: TimelineModel,
  c: ClipBox,
  at: number,
  by: number,
  moves: Moves,
  skip: ReadonlySet<string>,
): void {
  for (const x of m.tracks[c.track]?.clips ?? [])
    if (x.from >= at && x !== c && !skip.has(x.id)) moves.set(x.id, (moves.get(x.id) ?? 0) + by);
}

/** Every clip's move once its group joins it: a group moves by its member's largest move, but a
    clip that is itself cut (`cut`) keeps its own, so a trimmed start keeps its place (M5). */
function withGroups(
  m: TimelineModel,
  own: Moves,
  skip: ReadonlySet<string>,
  cut: ReadonlySet<string> = skip,
): Moves {
  const out: Moves = new Map();
  for (const id of own.keys()) {
    if (out.has(id)) continue;
    const members = groupOf(m, id).filter((x) => !skip.has(x));
    let by = 0;
    for (const x of members) {
      const b = own.get(x) ?? 0;
      if (Math.abs(b) > Math.abs(by)) by = b;
    }
    for (const x of members) out.set(x, cut.has(x) ? (own.get(x) ?? 0) : by);
  }
  return out;
}

/** One moveClips per distinct move, in the order that keeps each legal: back moves nearest
    first, then on moves furthest first. Clips in model order (track, then start). */
function moveCalls(m: TimelineModel, moves: Moves): OperationCall[] {
  const byMove = new Map<number, string[]>();
  for (const t of m.tracks)
    for (const c of t.clips) {
      const by = moves.get(c.id);
      if (by === undefined || by === 0) continue;
      const list = byMove.get(by);
      if (list) list.push(c.id);
      else byMove.set(by, [c.id]);
    }
  const order = [...byMove.keys()].sort((a, b) =>
    a < 0 && b < 0 ? b - a : a > 0 && b > 0 ? b - a : a - b,
  );
  return order.map((by) => ({ type: "moveClips", payload: { clips: byMove.get(by), by } }));
}

/** The selected clips the model shows, each once. */
function shown(m: TimelineModel, clips: readonly string[]): ClipBox[] {
  return [...new Set(clips)].flatMap((id) => {
    const c = m.clips.get(id);
    return c ? [c] : [];
  });
}

/** Delete and Close Gap: the clips removed, and what follows each on its track moved back
    by its length (with their groups). */
export function rippleDeleteCalls(m: TimelineModel, clips: readonly string[]): OperationCall[] {
  const gone = shown(m, clips);
  if (gone.length === 0) return [];
  const skip = new Set(gone.map((c) => c.id));
  const own: Moves = new Map();
  for (const c of gone) after(m, c, c.end, -(c.end - c.from), own, skip);
  return [
    ...gone.map((c) => ({ type: "removeClip", payload: { clip: c.id } })),
    ...moveCalls(m, withGroups(m, own, skip)),
  ];
}

/**
 * Ripple trim to `frame`: the edge goes to the playhead and the rest of the track keeps in step.
 * The end: what follows comes back (or is pushed on) by the change. The start: the part before
 * the playhead goes (or the hidden part shows) and the clip keeps its first frame's place, so it
 * and what follows move by the change. A clip the playhead would leave no frame of is left as it
 * is (as [ and ] do).
 */
export function rippleTrimCalls(
  m: TimelineModel,
  clips: readonly string[],
  edge: "start" | "end",
  frame: number,
): OperationCall[] {
  const f = wholeFrame(frame);
  const cut = shown(m, clips).filter((c) =>
    edge === "end" ? f > c.from && f !== c.end : f < c.end && f !== c.from,
  );
  if (cut.length === 0) return [];
  const own: Moves = new Map();
  const none = new Set<string>();
  for (const c of cut) {
    const by = edge === "end" ? f - c.end : c.from - f;
    after(m, c, c.end, by, own, none);
    if (edge === "start") own.set(c.id, (own.get(c.id) ?? 0) + by);
  }
  const moves = withGroups(m, own, none, new Set(cut.map((c) => c.id)));
  const trim = (c: ClipBox, to: number): OperationCall => ({
    type: "trimClip",
    payload: { clip: c.id, edge, frame: to },
  });
  // a shorter clip makes room before the moves; a longer one needs the moves' room first, and
  // its edge lands where the moves took the clip
  const shorter = (c: ClipBox) => (edge === "end" ? f < c.end : f > c.from);
  return [
    ...cut.filter(shorter).map((c) => trim(c, f)),
    ...moveCalls(m, moves),
    ...cut.filter((c) => !shorter(c)).map((c) => trim(c, f + (moves.get(c.id) ?? 0))),
  ];
}
