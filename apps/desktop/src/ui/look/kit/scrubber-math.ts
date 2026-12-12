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

/**
 * A window on the frames: `scale` pixels a frame, frame 0's left edge `offset` pixels from the
 * ruler's left (the Timeline's zoom and pan, its Viewport's view on x). Without one a ruler shows
 * all of 0..last across its width: the window `{ scale: width / last, offset: 0 }`.
 */
export interface RulerWindow {
  scale: number;
  offset: number;
}

/** The window a ruler `width` wide shows: `w`, or all of 0..last. */
const windowOf = (width: number, last: number, w: RulerWindow | undefined): RulerWindow =>
  w ?? { scale: last > 0 ? width / last : 0, offset: 0 };

/** The frame under `x` on a ruler from `left` through window `w`, whole and inside 0..last. */
export function frameAtIn(x: number, left: number, last: number, w: RulerWindow): number {
  if (last <= 0 || !(w.scale > 0)) return 0;
  return Math.min(last, Math.max(0, Math.round((x - left - w.offset) / w.scale)));
}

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

/** Both widened targets can include the pointer. Compare against the actual frame
    positions, so the last element in the DOM never hides the opposite end. */
export function nearerBracket(x: number, range: Range, view: RulerWindow): "in" | "out" {
  const middle = view.offset + ((range.inPoint + range.outPoint) / 2) * view.scale;
  return x < middle ? "in" : "out";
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

/**
 * The label step: the first multiple of the major step (1, 2, 5, 10, 20, 50 ... times it) with
 * `room` pixels, so labels stay on majors and a ruler with 2 s majors labels every 4 s rather than
 * jumping to 10 s. A ruler too short for any returns the last multiple that fits the length.
 */
function labelStepFrom(major: number, ppf: number, room: number, last: number): number {
  let step = major;
  for (let decade = 1; ; decade *= 10)
    for (const m of [1, 2, 5]) {
      step = major * decade * m;
      if (step * ppf >= room || step >= last) return step;
    }
}

/** The multiples of `step` from `from` to `to` (both inside 0..last). */
const every = (step: number, from: number, to: number): number[] => {
  const out: number[] = [];
  for (let f = Math.ceil(from / step) * step; f <= to; f += step) out.push(f);
  return out;
};

/**
 * A ruler's tick steps in frames at `ppf` pixels per frame, for frames 0..last: the minor step,
 * as close as TICK_GAP_PX allows on a step that lands on every second, and the major step, whole
 * seconds MAJOR_GAP_PX apart at least. The Scrubber's ruler and the Timeline's (its zoom being
 * `ppf`) tick by it, and the Timeline's snapping grid is its minor step, so a dragged clip snaps
 * to the ticks the user sees.
 */
export function tickSteps(
  ppf: number,
  fps: number,
  last: number,
): { minor: number; major: number } {
  const perSecond = framesPerSecond(fps);
  const seconds = secondSteps(perSecond, Math.max(1, last));
  const minor =
    [...subSecondSteps(perSecond), ...seconds].find((s) => s * ppf >= TICK_GAP_PX) ??
    (seconds.at(-1) as number);
  const major =
    seconds.find((s) => s % minor === 0 && s * ppf >= MAJOR_GAP_PX) ?? (seconds.at(-1) as number);
  return { minor, major };
}

/**
 * Where a ruler `width` pixels wide over frames 0..last ticks and labels. Minor ticks are as
 * close as TICK_GAP_PX allows, on a step that lands on every second; major ticks are on whole
 * seconds, MAJOR_GAP_PX apart at least (on frames when a second is wider than the box); labels sit on majors with room for `labelPx` (the
 * widest label's text) and LABEL_GAP_PX after it, and only where the text fits before the end.
 * The ticks don't depend on the label's width, so a new time format relabels without moving them.
 */
export function rulerMarks(o: {
  last: number;
  fps: number;
  width: number;
  labelPx: number;
  /** A zoomed ruler's window: only the frames it shows get marks. */
  window?: RulerWindow | undefined;
}): RulerMarks {
  const { last, width } = o;
  if (width <= 0) return { minor: [], major: [], labels: [] };
  if (last <= 0) return { minor: [0], major: [0], labels: [0] };
  const w = windowOf(width, last, o.window);
  const ppf = w.scale;
  if (!(ppf > 0)) return { minor: [], major: [], labels: [] };
  const x = (f: number) => w.offset + f * ppf;
  // the frames the box shows, any part of them
  const from = Math.max(0, Math.ceil(-w.offset / ppf - 1e-9));
  const to = Math.min(last, Math.floor((width - w.offset) / ppf + 1e-9));
  const steps = tickSteps(ppf, o.fps, last);
  const minorStep = steps.minor;
  // zoomed in so far that a second is wider than the box: majors (and labels) on frames too, so
  // the ruler still says where it is
  const perSecond = framesPerSecond(o.fps);
  const majorStep =
    perSecond * ppf > width
      ? (subSecondSteps(perSecond).find((s) => s % minorStep === 0 && s * ppf >= MAJOR_GAP_PX) ??
        steps.major)
      : steps.major;
  const labelStep = labelStepFrom(majorStep, ppf, o.labelPx + LABEL_GAP_PX, last);
  return {
    minor: every(minorStep, from, to),
    major: every(majorStep, from, to),
    labels: every(labelStep, from, to).filter((f) => x(f) >= 0 && x(f) + o.labelPx <= width),
  };
}

/**
 * The labels (frames) that sit clear of the range's brackets. A label whose text (`widthOf(frame)`
 * pixels from its frame, each label's own width) would run under a bracket is left out, so a
 * bracket reads as a bracket and no words are cut by it. The playhead is never passed: it draws
 * over the label row, as on any ruler, and hiding labels for it would blink them in playback. The
 * caller hides a left-out label in place (never removes it), so nothing moves. `handleW` is a
 * bracket's width in pixels, from the token.
 */
export function labelsClear(o: {
  labels: number[];
  last: number;
  width: number;
  widthOf: (frame: number) => number;
  handleW: number;
  inPoint?: number | undefined;
  outPoint?: number | undefined;
  window?: RulerWindow | undefined;
}): number[] {
  if (o.last <= 0 || o.width <= 0) return o.labels;
  const w = windowOf(o.width, o.last, o.window);
  const px = (f: number) => w.offset + f * w.scale;
  const zones: [number, number][] = [];
  if (o.inPoint !== undefined) zones.push([px(o.inPoint) - o.handleW, px(o.inPoint)]);
  if (o.outPoint !== undefined) zones.push([px(o.outPoint), px(o.outPoint) + o.handleW]);
  return o.labels.filter((f) => {
    const x = px(f);
    const w = o.widthOf(f);
    return !zones.some(([z0, z1]) => x < z1 && x + w > z0);
  });
}
