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
 * a clip never moves onto a locked track or one of another kind (it stays on its own, and the
 * preview says why, for the UI to show). A selection moves as one (moveClips).
 *
 * A start trim's content time (ADR 0014) is the operation's: trimming earlier first shows the
 * content the clip's `offset` hides, then the animation moves with the edge.
 */
import {
  type MoveGroup,
  moveRule,
  nearestFreeStart,
  type OperationCall,
  splitRange,
  trimRoom,
} from "@kinetic/project";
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

/**
 * Why a drag can't take the clips where the pointer asks: a clip would land on a track of
 * another kind (`kind`), on a locked one (`locked`), or where there is no track it can be on
 * (`none`: past the first or last track, for a clip of the group above or below the one
 * grabbed); `track` is then the lane under the pointer, the one the UI marks. A clip of the
 * selection that sits on a locked track holds them all: `locked`, with that clip's track.
 */
export interface LaneRefusal {
  track: string;
  why: "kind" | "locked" | "none";
}

export interface MovePreview {
  /** The track the grabbed clip lands on. */
  track: string;
  /** Its start there: the nearest legal start to `wanted`. */
  from: number;
  /** The start the pointer asks for (after snapping). */
  wanted: number;
  /** What it snapped to, only when it landed there (null when the snapped spot was taken). */
  to: SnapTarget | null;
  /** How many frames every moved clip moves. */
  by: number;
  /** How many places in the track order every moved clip moves (0 when the lane refused). */
  tracks: number;
  /** Set when the lane under the pointer refuses the clips: they stay on their own tracks. */
  refused: LaneRefusal | null;
  call: OperationCall | null;
}

type At = { c: ClipBox; t: TrackBox };

/** The track at `place` in the document's tracks, if the model holds it. */
const atPlace = (m: TimelineModel, place: number): TrackBox | undefined =>
  m.tracks.find((t) => t.place === place);

/** Why moving every clip of `group` `step` places refuses, or null when every clip may go. */
function laneRefusal(m: TimelineModel, group: readonly At[], step: number, lane: TrackBox) {
  for (const g of group) {
    const to = atPlace(m, g.t.place + step);
    const why = !to ? "none" : to.kind !== g.t.kind ? "kind" : to.locked ? "locked" : null;
    if (why) return { track: lane.id, why } as LaneRefusal;
  }
  return null;
}

/**
 * The placement rule for a group moved `step` places (`moveRule`), kept per model: a drag asks
 * it on every pointer move with the same clips, so the tracks are read once per drag, not per
 * move (a 5000-clip track would cost a filter and a copy each time).
 */
const rules = new WeakMap<TimelineModel, Map<string, (wanted: number) => number>>();
function ruleFor(m: TimelineModel, group: readonly At[], step: number): (wanted: number) => number {
  let mine = rules.get(m);
  if (!mine) {
    mine = new Map();
    rules.set(m, mine);
  }
  const key = JSON.stringify([step, ...group.map((g) => g.c.id)]);
  let rule = mine.get(key);
  if (!rule) {
    rule = moveRule(groupsOf(m, group, step));
    mine.set(key, rule);
  }
  return rule;
}

/** The group as the placement rule takes it: per track landed on, its movers and its others. */
function groupsOf(m: TimelineModel, group: readonly At[], step: number): MoveGroup[] {
  const moving = new Set(group.map((g) => g.c));
  const out = new Map<TrackBox, { moved: ClipBox[]; others: { from: number; end: number }[] }>();
  for (const g of group) {
    const to = atPlace(m, g.t.place + step) as TrackBox;
    let x = out.get(to);
    if (!x) {
      const stay = to.clips.filter((o) => !moving.has(o));
      x = { moved: [], others: to.hidden.length > 0 ? [...stay, ...to.hidden] : stay };
      out.set(to, x);
    }
    x.moved.push(g.c);
  }
  return [...out.values()];
}

/** The dragged clip first, then the others once each; null when the model lacks one. */
function selectionOf(
  m: TimelineModel,
  d: { clip: string; with?: readonly string[] },
): { group: At[]; ids: Set<string>; locked: TrackBox | undefined } | null {
  const group: At[] = [];
  const ids = new Set<string>();
  let locked: TrackBox | undefined;
  for (const id of [d.clip, ...(d.with ?? [])]) {
    if (ids.has(id)) continue;
    const c = m.clips.get(id);
    const t = c && m.tracks[c.track];
    if (!c || !t) return null;
    if (t.locked) locked ??= t;
    group.push({ c, t });
    ids.add(id);
  }
  return { group, ids, locked };
}

/**
 * The id of the locked track one of `clips` sits on (the first such clip's), or undefined. A
 * locked clip holds a whole selection (the lock rule): a drag's preview names its track
 * (`refused`), and a keyboard twin whose call is null or empty reads it here to say why.
 */
export function lockedTrackOf(m: TimelineModel, clips: readonly string[]): string | undefined {
  for (const id of clips) {
    const c = m.clips.get(id);
    const t = c && m.tracks[c.track];
    if (t?.locked) return t.id;
  }
  return undefined;
}

/**
 * Reads a drag's tracks for the placement rule at pointer-down (the part that grows with the
 * track: its clips less the moving ones, by start), for the drag's own lanes, so the first
 * pointer move costs what the rest do. A move over another lane step reads that one once.
 */
export function prepareMove(m: TimelineModel, d: { clip: string; with?: readonly string[] }): void {
  const sel = selectionOf(m, d);
  if (sel && !sel.locked) ruleFor(m, sel.group, 0);
}

/**
 * A clip dragged to start at `from` (the fractional frame under the pointer, less where the
 * clip was grabbed) over lane `lane`, with the other selected clips `with` moving along by the
 * same frames and tracks. The grabbed clip snaps; then every moved clip lands by one move that
 * fits them all (`nearestFreeDelta`, moveClips's own rule), the ones moved together never in
 * each other's way. Over a lane that refuses any of them (`refused`) they stay on their tracks.
 * One clip gives moveClip's call, several moveClips's. A locked clip among them holds them all
 * (`refused` names its track, why "locked", and no call); null for a clip the model doesn't hold.
 */
export function moveDrag(
  m: TimelineModel,
  d: { clip: string; from: number; lane: number; with?: readonly string[] },
  s: SnapContext,
): MovePreview | null {
  const sel = selectionOf(m, d);
  if (!sel) return null;
  const { group, ids, locked } = sel;
  const { c, t } = group[0] as At;
  // a locked clip in the selection holds every clip where it is: the lock is the cause
  if (locked)
    return {
      track: t.id,
      from: c.from,
      wanted: c.from,
      to: null,
      by: 0,
      tracks: 0,
      refused: { track: locked.id, why: "locked" },
      call: null,
    };
  const lane = m.tracks[d.lane];
  const asked = lane && lane !== t ? lane.place - t.place : 0;
  const refused = lane && asked !== 0 ? laneRefusal(m, group, asked, lane) : null;
  const step = refused ? 0 : asked;
  const snapped = snapSpan(m, d.from, c.end - c.from, s, ids);
  const by = ruleFor(m, group, step)(snapped.frame - c.from);
  const from = c.from + by;
  const onto = atPlace(m, t.place + step) as TrackBox;
  let call: OperationCall | null = moveCall(c, t, onto, from);
  if (group.length > 1)
    call =
      by === 0 && step === 0
        ? null
        : {
            type: "moveClips",
            payload: { clips: [...ids], by, ...(step !== 0 ? { tracks: step } : {}) },
          };
  return {
    track: onto.id,
    from,
    wanted: snapped.frame,
    to: landedOn(snapped, from),
    by,
    tracks: step,
    refused,
    call,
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

/**
 * The call that moves a clip `by` frames (a nudge), to the nearest legal start; with the other
 * selected clips `with`, all of them by the move nearest `by` that fits them all (a drag's rule
 * and moveClips's refusal's), as moveClips. Null when nothing would move or a clip is locked.
 */
export function nudgeCall(
  m: TimelineModel,
  clip: string,
  by: number,
  with_: readonly string[] = [],
): OperationCall | null {
  const sel = selectionOf(m, { clip, with: with_ });
  if (!sel || sel.locked) return null;
  const { c, t } = sel.group[0] as At;
  if (sel.group.length === 1) {
    const from = nearestFreeStart(othersOn(t, c), c.end - c.from, wholeFrame(c.from + by));
    return moveCall(c, t, t, from);
  }
  const moved = ruleFor(m, sel.group, 0)(wholeFrame(c.from + by) - c.from);
  return moved === 0 ? null : { type: "moveClips", payload: { clips: [...sel.ids], by: moved } };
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

/**
 * Trim to a frame for a selection: one trimClip call per clip that `trimToCall` would trim, to be
 * applied as one batch (one history entry). There is no trim operation for several clips, and
 * none is needed: trims of one edge never meet (an end stops at the next clip's start, which no
 * end trim moves; a start at the previous clip's end), so each call is what it would be alone
 * and each refusal names the same room (`trimRoom`). Empty when a clip of the selection is locked.
 */
export function trimToCalls(
  m: TimelineModel,
  clips: readonly string[],
  edge: "start" | "end",
  frame: number,
): OperationCall[] {
  const out: OperationCall[] = [];
  for (const id of new Set(clips)) {
    const c = m.clips.get(id);
    if (c && m.tracks[c.track]?.locked) return [];
    const call = trimToCall(m, id, edge, frame);
    if (call) out.push(call);
  }
  return out;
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
 * kind, not locked), at the nearest legal start to where it is; null when there is none. With the
 * other selected clips `with`, all of them by the fewest places in `dir` where every one may go
 * (a drag's lane rule), at the nearest move in time that fits them all, as one moveClips; null
 * when a clip is locked or one runs out of tracks first.
 */
export function moveToTrackCall(
  m: TimelineModel,
  clip: string,
  dir: 1 | -1,
  with_: readonly string[] = [],
): OperationCall | null {
  if (with_.some((id) => id !== clip)) return moveGroupToTrack(m, clip, dir, with_);
  const at = editable(m, clip);
  if (!at) return null;
  const { c, t } = at;
  let i = stepTrack(m, t.index, dir, t.kind);
  while (i !== undefined && !mayGoOnto(t, m.tracks[i])) i = stepTrack(m, i, dir, t.kind);
  const onto = i === undefined ? undefined : m.tracks[i];
  if (!onto) return null;
  return moveCall(c, t, onto, nearestFreeStart(othersOn(onto, c), c.end - c.from, c.from));
}

/** moveToTrackCall for several clips. */
function moveGroupToTrack(
  m: TimelineModel,
  clip: string,
  dir: 1 | -1,
  with_: readonly string[],
): OperationCall | null {
  const sel = selectionOf(m, { clip, with: with_ });
  if (!sel || sel.locked) return null;
  for (let step: number = dir; ; step += dir) {
    const why = laneRefusal(m, sel.group, step, sel.group[0]?.t as TrackBox)?.why;
    // past the first or last track for one of them: so for every step further too
    if (why === "none") return null;
    if (why) continue;
    const by = ruleFor(m, sel.group, step)(0);
    return {
      type: "moveClips",
      payload: { clips: [...sel.ids], ...(by !== 0 ? { by } : {}), tracks: step },
    };
  }
}
