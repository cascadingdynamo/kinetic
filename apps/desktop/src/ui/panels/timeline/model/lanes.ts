/**
 * The Timeline's lanes: one per track, top to bottom in the project's track order, each
 * `laneHeight` tall (the clip row, where every key's diamond sits) plus, when one of its clips is
 * expanded, a `rowHeight` row per animated value of the most-animated expanded clip. The heights
 * are parameters: the density pick (look T1) decides them, not this file.
 */
import { firstAbove, type TimelineModel } from "./model.js";

export interface LaneDims {
  /** The clip row's height, in pixels. */
  laneHeight: number;
  /** One value row's height in an expanded clip, in pixels. */
  rowHeight: number;
  /** The clip row's diamonds' centre, from the lane's top (the density's: under the name).
      Without it, the clip row's middle. */
  keyRow?: number;
  /** Half a diamond for lanes drawing the first and last keys inside their clip. */
  keyInset?: number;
}

export interface Lane {
  readonly track: string;
  /** The track's index in the model (and the lane's, top to bottom). */
  readonly index: number;
  readonly y: number;
  readonly height: number;
  /** Value rows under the clip row (0 when none of its clips is expanded). */
  readonly rows: number;
}

export interface LaneLayout {
  readonly expanded: ReadonlySet<string>;
  readonly lanes: readonly Lane[];
  /** Every lane's height together. */
  readonly height: number;
  /** `bottoms[i]`: lane i's bottom y, for the binary searches. */
  readonly bottoms: readonly number[];
}

const NONE: ReadonlySet<string> = new Set();

/** The lanes of `m`, `expanded` being the ids of the clips shown with their value rows. */
export function layoutLanes(
  m: TimelineModel,
  dims: LaneDims,
  expanded: ReadonlySet<string> = NONE,
): LaneLayout {
  const rowsOf = new Map<number, number>();
  for (const id of expanded) {
    const c = m.clips.get(id);
    if (c) rowsOf.set(c.track, Math.max(rowsOf.get(c.track) ?? 0, c.rows.length));
  }
  const lanes: Lane[] = [];
  const bottoms: number[] = [];
  let y = 0;
  for (const t of m.tracks) {
    const rows = rowsOf.get(t.index) ?? 0;
    const height = dims.laneHeight + rows * dims.rowHeight;
    lanes.push({ track: t.id, index: t.index, y, height, rows });
    y += height;
    bottoms.push(y);
  }
  return { lanes, height: y, bottoms, expanded };
}

/** The index of the lane at `y`, or undefined above the first or below the last. */
export function laneAtY(l: LaneLayout, y: number): number | undefined {
  if (y < 0) return undefined;
  const i = firstAbove(l.bottoms, y);
  return i < l.lanes.length ? i : undefined;
}

/** The lanes any part of `y0..y1` shows, or null when none. */
export function lanesInY(
  l: LaneLayout,
  y0: number,
  y1: number,
): { first: number; last: number } | null {
  if (y1 <= 0 || y0 >= l.height || y1 <= y0) return null;
  const first = firstAbove(l.bottoms, Math.max(0, y0));
  // y1 is exclusive: a lane that starts at y1 is not shown
  let last = Math.min(l.lanes.length - 1, firstAbove(l.bottoms, y1));
  if ((l.lanes[last]?.y ?? 0) >= y1) last--;
  return first <= last ? { first, last } : null;
}

/**
 * The y of a key's diamond centre in `lane`: the clip row's (`dims.keyRow`, else its middle), or with `row` (an expanded
 * clip's value row, its index in the clip's `rows`) that row's middle.
 */
export function keyY(lane: Lane, dims: LaneDims, row?: number): number {
  if (row === undefined) return lane.y + (dims.keyRow ?? dims.laneHeight / 2);
  return lane.y + dims.laneHeight + row * dims.rowHeight + dims.rowHeight / 2;
}

/** Shift edge diamonds inside the clip, sharing the drawn centre with hit testing. */
export function keyX(x: number, width: number, dims: LaneDims): number {
  const inset = Math.min(width / 2, dims.keyInset ?? 0);
  return Math.min(Math.max(x, inset), width - inset);
}
