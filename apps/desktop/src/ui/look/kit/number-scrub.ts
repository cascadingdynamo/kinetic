/**
 * The maths behind InlineNumber's field form, kept apart from the DOM so it is tested as plain
 * code: how a value is shown at its decimals, how much room a field holds, an arrow key's step
 * and the scrub gesture (drag the name, or the box once it has moved BOX_SCRUB_PX).
 */
import { clampNumber } from "./NumberField.js";

/** Pixels of pointer travel per step while scrubbing. */
export const SCRUB_PX_PER_STEP = 4;
/** How far a press on the value box must move before it scrubs; less is a click that types. */
export const BOX_SCRUB_PX = 4;

export interface StepKeys {
  shiftKey: boolean;
  altKey: boolean;
}

/** Shift: ten steps; Alt: a tenth of one. */
export function stepMultiplier(keys: StepKeys): number {
  if (keys.shiftKey && !keys.altKey) return 10;
  if (keys.altKey && !keys.shiftKey) return 0.1;
  return 1;
}

/** How many decimals `step` has (0.25 → 2): the default precision of a field. */
export function decimalsOf(step: number): number {
  const s = String(step);
  const e = s.match(/e-(\d+)$/);
  if (e) return Number(e[1]);
  const dot = s.indexOf(".");
  return dot < 0 ? 0 : s.length - dot - 1;
}

/** `n` rounded to `decimals` places, without float noise and without a minus zero. */
export function roundTo(n: number, decimals: number): number {
  const f = 10 ** decimals;
  const r = Math.round(n * f) / f;
  return r === 0 ? 0 : r;
}

/** `n` as the field shows it: at `decimals` places when given, never "-0". */
export function formatNumber(n: number, decimals?: number): string {
  if (decimals === undefined) return String(n === 0 ? 0 : n);
  const s = roundTo(n, decimals).toFixed(decimals);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** Characters `n` takes at `decimals` places (sign, whole digits, point and decimals). */
function charsOf(n: number, decimals: number): number {
  const whole = String(Math.abs(Math.trunc(n))).length;
  return (n < 0 ? 1 : 0) + whole + (decimals > 0 ? decimals + 1 : 0);
}

/**
 * The room a field holds, in characters, so its width never follows the value: the wider of min
 * and max at `decimals` places. An open range holds `open` when given (a field), else what the
 * value needs (the frame number's old behaviour, whose range is always closed in the app).
 */
export function reservedChars(
  min: number,
  max: number,
  value: number,
  decimals = 0,
  open?: number,
): number {
  const ends = [min, max].filter(Number.isFinite);
  if (ends.length < 2 && open !== undefined) return open;
  const all = ends.length === 2 ? ends : [...ends, value];
  return Math.max(1, ...all.map((n) => charsOf(n, decimals)));
}

export interface StepRange {
  step: number;
  decimals: number;
  min: number;
  max: number;
}

/**
 * The value one arrow press away: `dir` steps of `step` (times stepMultiplier), rounded to the
 * field's decimals and kept in min..max. A step smaller than the field shows (Alt on a
 * whole-number field) still moves it by its smallest shown unit.
 */
export function stepValue(value: number, dir: 1 | -1, keys: StepKeys, r: StepRange): number {
  const from = roundTo(value, r.decimals);
  let n = clampNumber(
    roundTo(from + dir * r.step * stepMultiplier(keys), r.decimals),
    r.min,
    r.max,
  );
  if (n === from)
    n = clampNumber(roundTo(from + dir * 10 ** -r.decimals, r.decimals), r.min, r.max);
  return n;
}

export interface ScrubStart extends StepRange {
  value: number;
  /** Pixels to move before the scrub starts (0 on the name, BOX_SCRUB_PX on the box). */
  threshold: number;
  /** Where the press was (clientX). */
  x: number;
}

export interface ScrubEvents {
  /** The scrub started: one gesture, until onEnd. */
  onStart(): void;
  /** A new value (only when it changed). */
  onValue(value: number): void;
  /** The gesture ended: kept (true) or put back with Esc (false). */
  onEnd(committed: boolean): void;
}

export interface Scrub {
  /** The pointer is at `x`; the keys held now set how fast the next pixels count. */
  move(x: number, keys: StepKeys): void;
  /** Let go: keeps the value. */
  end(): void;
  /** Esc: puts the start value back. */
  cancel(): void;
  /** Has it moved past its threshold (is it a gesture, not a click)? */
  readonly started: boolean;
}

/**
 * A scrub from a press at `o.x`. Each SCRUB_PX_PER_STEP pixels is one step at the speed of the
 * keys held during those pixels, so pressing or letting go of Shift or Alt part way never jumps.
 * The value is kept inside min..max as it goes, so turning back past an end moves it at once.
 */
export function startScrub(o: ScrubStart, on: ScrubEvents): Scrub {
  let started = false;
  let done = false;
  let last = o.x;
  let raw = o.value;
  let current = o.value;
  return {
    get started() {
      return started;
    },
    move(x, keys) {
      if (done) return;
      if (!started) {
        const dx = Math.abs(x - o.x);
        if (dx === 0 || dx < o.threshold) return;
        started = true;
        on.onStart();
      }
      raw = clampNumber(
        raw + ((x - last) / SCRUB_PX_PER_STEP) * o.step * stepMultiplier(keys),
        o.min,
        o.max,
      );
      last = x;
      const n = roundTo(raw, o.decimals);
      if (n !== current) {
        current = n;
        on.onValue(n);
      }
    },
    end() {
      if (done) return;
      done = true;
      if (started) on.onEnd(true);
    },
    cancel() {
      if (done) return;
      done = true;
      if (!started) return;
      if (current !== o.value) on.onValue(o.value);
      on.onEnd(false);
    },
  };
}
