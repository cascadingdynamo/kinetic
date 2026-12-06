/**
 * The Timeline's edits as geometry: where a move, a trim or a split lands, worked out from the
 * model, and the one operation call that does it (or null when nothing would change or the clip
 * can't be edited). Nothing here writes: a drag shows its preview from these on every pointer
 * move and applies the call once, at pointer-up (§4.3); the keyboard twins apply theirs at once.
 *
 * A drag never lets go into a refusal: where the pointer asks for an overlap, it shows the
 * nearest legal spot instead, by the operations' own rule (`nearestFreeStart`, `trimRoom` and
 * `splitRange` in @kinetic/project, which their refusals name), so the spot is the one an agent's
 * refused call would be told to use. A locked track's clips can't be edited (the lock rule) and
 * a clip never moves onto a locked track or one of another kind (it stays on its own).
 *
 * A start trim's content time (ADR 0014) is the operation's: trimming earlier first shows the
 * content the clip's `offset` hides, then the animation moves with the edge.
 */
import { nearestFreeStart, type OperationCall, splitRange, trimRoom } from "@kinetic/project";
import { wholeFrame } from "./frames.js";
import type { ClipBox, TimelineModel, TrackBox } from "./model.js";
import { type SnapContext, type Snapped, type SnapTarget, snapFrame, snapSpan } from "./snap.js";

/** The clip and its track, when it may be edited (it exists and its track isn't locked). */
function editable(m: TimelineModel, id: string): { c: ClipBox; t: TrackBox } | null {
  const c = m.clips.get(id);
  const t = c ? m.tracks[c.track] : undefined;
  return c && t && !t.locked ? { c, t } : null;
}

/**
 * What a clip `c` meets on `t`: the track's other clips and the frames its unreadable clips take
 * up (the operations count those as neighbours too).
 */
const othersOn = (t: TrackBox, c: ClipBox): { from: number; end: number }[] => [
  ...t.clips.filter((x) => x !== c),
  ...t.hidden,
];

/** Whether a clip of track `from` may go onto `to`: same kind and not locked. */
const mayGoOnto = (from: TrackBox, to: TrackBox | undefined): to is TrackBox =>
  to !== undefined && to.kind === from.kind && !to.locked;

/** moveClip's call, or null when the clip would stay where it is. */
function moveCall(c: ClipBox, own: TrackBox, onto: TrackBox, from: number): OperationCall | null {
  if (onto === own && from === c.from) return null;
  return {
    type: "moveClip",
    payload: { clip: c.id, from, ...(onto !== own ? { track: onto.id } : {}) },
  };
}

/**
 * The snap target a preview names: only where the edit landed on it. A snapped spot that was
 * taken lands elsewhere (the nearest legal one), and a guide drawn at the target would then say
 * something the clip doesn't do.
 */
const landedOn = (snapped: Snapped, landed: number): SnapTarget | null =>
  landed === snapped.frame ? snapped.to : null;

export interface MovePreview {
  /** The track it lands on. */
  track: string;
  /** Its start there: the nearest legal start to `wanted`. */
  from: number;
  /** The start the pointer asks for (after snapping). */
  wanted: number;
  /** What it snapped to, only when it landed there (null when the snapped spot was taken). */
  to: SnapTarget | null;
  call: OperationCall | null;
}

/**
 * A clip dragged to start at `from` (the fractional frame under the pointer, less where the
 * clip was grabbed) over lane `lane`. Null for a clip that can't be edited.
 */
export function moveDrag(
  m: TimelineModel,
  d: { clip: string; from: number; lane: number },
  s: SnapContext,
): MovePreview | null {
  const at = editable(m, d.clip);
  if (!at) return null;
  const { c, t } = at;
  const lane = m.tracks[d.lane];
  const onto = mayGoOnto(t, lane) ? lane : t;
  const snapped = snapSpan(m, d.from, c.end - c.from, s, new Set([c.id]));
  const from = nearestFreeStart(othersOn(onto, c), c.end - c.from, snapped.frame);
  return {
    track: onto.id,
    from,
    wanted: snapped.frame,
    to: landedOn(snapped, from),
    call: moveCall(c, t, onto, from),
  };
}

export interface TrimPreview {
  /** Where the edge lands: the nearest frame to `wanted` that fits. */
  frame: number;
  wanted: number;
  /** What it snapped to, only when the edge landed there (null when the room stopped it). */
  to: SnapTarget | null;
  call: OperationCall | null;
}

/**
 * The trim call of an edge to `frame`, kept inside the room the track leaves it; null when there
 * is none (a broken file where another clip already lies over this one: the operation refuses).
 */
function trimTo(
  c: ClipBox,
  t: TrackBox,
  edge: "start" | "end",
  frame: number,
): { frame: number; call: OperationCall | null } | null {
  const room = trimRoom(othersOn(t, c), edge, edge === "start" ? c.end : c.from);
  if (room.hi < room.lo) return null;
  const at = Math.min(room.hi, Math.max(room.lo, frame));
  const now = edge === "start" ? c.from : c.end;
  return {
    frame: at,
    call: at === now ? null : { type: "trimClip", payload: { clip: c.id, edge, frame: at } },
  };
}

/** A clip's edge dragged to `frame` (the fractional frame under the pointer). */
export function trimDrag(
  m: TimelineModel,
  d: { clip: string; edge: "start" | "end"; frame: number },
  s: SnapContext,
): TrimPreview | null {
  const at = editable(m, d.clip);
  if (!at) return null;
  const snapped = snapFrame(m, d.frame, s);
  const trim = trimTo(at.c, at.t, d.edge, snapped.frame);
  if (!trim) return null;
  return { ...trim, wanted: snapped.frame, to: landedOn(snapped, trim.frame) };
}

/**
 * The call that splits a clip at `frame` (the second half's first frame), or null outside it. A
 * frame between frames (a pointer's position) splits at the nearest whole one, as the keyboard
 * twins round theirs.
 */
export function splitCall(m: TimelineModel, clip: string, frame: number): OperationCall | null {
  const at = editable(m, clip);
  const room = at ? splitRange(at.c) : null;
  const f = wholeFrame(frame);
  if (!room || f < room.lo || f > room.hi) return null;
  return { type: "splitClip", payload: { clip, at: f } };
}

/** The call that moves a clip `by` frames (a nudge), to the nearest legal start. */
export function nudgeCall(m: TimelineModel, clip: string, by: number): OperationCall | null {
  const at = editable(m, clip);
  if (!at) return null;
  const { c, t } = at;
  const from = nearestFreeStart(othersOn(t, c), c.end - c.from, wholeFrame(c.from + by));
  return moveCall(c, t, t, from);
}

/**
 * The call that trims an edge to `frame` (trim to the playhead), as far as the neighbours let it;
 * null when `frame` is at or past the clip's other edge (a start at or after its end, an end at
 * or before its start): a key press that would leave one frame of the clip does nothing instead.
 */
export function trimToCall(
  m: TimelineModel,
  clip: string,
  edge: "start" | "end",
  frame: number,
): OperationCall | null {
  const at = editable(m, clip);
  if (!at) return null;
  const f = wholeFrame(frame);
  if (edge === "start" ? f >= at.c.end : f <= at.c.from) return null;
  return trimTo(at.c, at.t, edge, f)?.call ?? null;
}

/** The index of the next (`dir` 1) or previous (-1) track from `index`, of `kind` if given. */
export function stepTrack(
  m: TimelineModel,
  index: number,
  dir: 1 | -1,
  kind?: "visual" | "audio",
): number | undefined {
  for (let i = index + dir; i >= 0 && i < m.tracks.length; i += dir)
    if (kind === undefined || m.tracks[i]?.kind === kind) return i;
  return undefined;
}

/**
 * The call that moves a clip to the next (`dir` 1) or previous (-1) track it may go on (same
 * kind, not locked), at the nearest legal start to where it is; null when there is none.
 */
export function moveToTrackCall(m: TimelineModel, clip: string, dir: 1 | -1): OperationCall | null {
  const at = editable(m, clip);
  if (!at) return null;
  const { c, t } = at;
  let i = stepTrack(m, t.index, dir, t.kind);
  while (i !== undefined && !mayGoOnto(t, m.tracks[i])) i = stepTrack(m, i, dir, t.kind);
  const onto = i === undefined ? undefined : m.tracks[i];
  if (!onto) return null;
  return moveCall(c, t, onto, nearestFreeStart(othersOn(onto, c), c.end - c.from, c.from));
}
