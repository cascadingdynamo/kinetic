/**
 * The Scrubber's maths, kept apart from the DOM so it is tested as plain code: which frame a
 * pointer is over, what a key does, how the in and out points stay in order, and where the
 * ruler's ticks and labels go. Time is whole frames (hard rule 1).
 */
import { framesPerSecond } from "../../../shared/time-format.js";

/** The closest two minor ticks may be, in pixels. */
export const TICK_GAP_PX = 5;
/** The closest two major (whole-second) ticks may be, in pixels. */
export const MAJOR_GAP_PX = 24;
/** Room after a label's text before the next label. */
export const LABEL_GAP_PX = 8;

/** The frame under `x` on a ruler from `left`, `width` wide, showing frames 0..last. */
export function frameAt(x: number, left: number, width: number, last: number): number {
  if (width <= 0 || last <= 0) return 0;
  const t = Math.min(1, Math.max(0, (x - left) / width));
  return Math.round(t * last);
}

export interface KeyChord {
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * The frame a key moves to: Left and Right one frame; with Shift, and PageUp and PageDown, one
 * second (`second`, the caller's `framesPerSecond(fps)`): on a time ruler the big step is a
 * second, as the app's Shift+Right (plain numbers keep ten: InlineNumber, Slider). Home and End go
 * to min and max. Undefined for any other key, and for Ctrl, Alt or Meta chords (the app's).
 */
export function scrubberKey(
  key: string,
  keys: KeyChord,
  value: number,
  min: number,
  max: number,
  second: number,
): number | undefined {
  if (keys.ctrlKey || keys.altKey || keys.metaKey) return undefined;
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const by = keys.shiftKey ? second : 1;
  if (key === "ArrowRight") return clamp(value + by);
  if (key === "ArrowLeft") return clamp(value - by);
  if (key === "PageUp") return clamp(value + second);
  if (key === "PageDown") return clamp(value - second);
  if (key === "Home") return min;
  if (key === "End") return max;
  return undefined;
}

export interface Range {
  inPoint: number;
  outPoint: number;
}

/** The range with one end moved to `frame`: inside 0..last, the in point before the out point. */
export function clampRange(end: "in" | "out", frame: number, r: Range, last: number): Range {
  if (end === "in")
    return { inPoint: Math.max(0, Math.min(frame, r.outPoint - 1)), outPoint: r.outPoint };
  return { inPoint: r.inPoint, outPoint: Math.min(last, Math.max(frame, r.inPoint + 1)) };
}

export interface RulerMarks {
  /** Frames with a short tick. */
  minor: number[];
  /** Frames with a tall tick: whole seconds. */
  major: number[];
  /** Frames with a label (always on a major tick). */
  labels: number[];
}

/** Whole-second steps a ruler may label at, in seconds. */
const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Steps under a second: the divisors of the frames in a second, so they land on each second. */
function subSecondSteps(perSecond: number): number[] {
  const out: number[] = [];
  for (let d = 1; d < perSecond; d++) if (perSecond % d === 0) out.push(d);
  return out;
}

/** Whole-second steps, in frames, long enough for any length (hours past the list double). */
function secondSteps(perSecond: number, last: number): number[] {
  const steps = SECOND_STEPS.map((s) => s * perSecond);
  while ((steps.at(-1) as number) < last) steps.push((steps.at(-1) as number) * 2);
  return steps;
}

const every = (step: number, last: number): number[] => {
  const out: number[] = [];
  for (let f = 0; f <= last; f += step) out.push(f);
  return out;
};

/**
 * Where a ruler `width` pixels wide over frames 0..last ticks and labels. Minor ticks are as
 * close as TICK_GAP_PX allows, on a step that lands on every second; major ticks are on whole
 * seconds, MAJOR_GAP_PX apart at least; labels sit on majors with room for `labelPx` (the
 * widest label's text) and LABEL_GAP_PX after it, and only where the text fits before the end.
 * The ticks don't depend on the label's width, so a new time format relabels without moving them.
 */
export function rulerMarks(o: {
  last: number;
  fps: number;
  width: number;
  labelPx: number;
}): RulerMarks {
  const { last, width } = o;
  if (width <= 0) return { minor: [], major: [], labels: [] };
  if (last <= 0) return { minor: [0], major: [0], labels: [0] };
  const ppf = width / last;
  const perSecond = framesPerSecond(o.fps);
  const seconds = secondSteps(perSecond, last);
  const minorStep =
    [...subSecondSteps(perSecond), ...seconds].find((s) => s * ppf >= TICK_GAP_PX) ??
    (seconds.at(-1) as number);
  const majorStep =
    seconds.find((s) => s % minorStep === 0 && s * ppf >= MAJOR_GAP_PX) ??
    (seconds.at(-1) as number);
  const labelStep =
    seconds.find((s) => s % majorStep === 0 && s * ppf >= o.labelPx + LABEL_GAP_PX) ??
    (seconds.at(-1) as number);
  return {
    minor: every(minorStep, last),
    major: every(majorStep, last),
    labels: every(labelStep, last).filter((f) => f * ppf + o.labelPx <= width),
  };
}

/**
 * The labels (frames) that sit clear of the playhead's triangle and the range's brackets. A label
 * whose text (`labelPx` from its frame) would run under one of them is left out, so no mark is
 * drawn over words: the time under the playhead is the playhead's, and the brackets read as
 * brackets. The label keeps its place on the ruler (the caller hides it, never removes it), so
 * nothing moves. `headW` and `handleW` are the marks' widths in pixels, from the tokens.
 */
export function labelsClear(o: {
  labels: number[];
  last: number;
  width: number;
  labelPx: number;
  headW: number;
  handleW: number;
  playhead?: number | undefined;
  inPoint?: number | undefined;
  outPoint?: number | undefined;
}): number[] {
  if (o.last <= 0 || o.width <= 0) return o.labels;
  const px = (f: number) => (f / o.last) * o.width;
  const zones: [number, number][] = [];
  if (o.playhead !== undefined)
    zones.push([px(o.playhead) - o.headW / 2, px(o.playhead) + o.headW / 2]);
  if (o.inPoint !== undefined) zones.push([px(o.inPoint) - o.handleW, px(o.inPoint)]);
  if (o.outPoint !== undefined) zones.push([px(o.outPoint), px(o.outPoint) + o.handleW]);
  return o.labels.filter((f) => {
    const x = px(f);
    return !zones.some(([z0, z1]) => x < z1 && x + o.labelPx > z0);
  });
}
