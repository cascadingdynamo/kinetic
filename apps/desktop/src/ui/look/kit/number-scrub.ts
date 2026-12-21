/**
 * The maths behind InlineNumber's field form, kept apart from the DOM so it is tested as plain
 * code: how a value is shown at its decimals, how much room a field holds, an arrow key's step
 * and the scrub gesture (drag the name, or the box once it has moved BOX_SCRUB_PX).
 */

import { hostWindow, isNode } from "./host-window.js";
import { clampNumber } from "./NumberField.js";

/** Pixels of pointer travel per step while scrubbing. */
export const SCRUB_PX_PER_STEP = 4;
/** How far a press on the value box must move before it scrubs; less is a click that types. */
export const BOX_SCRUB_PX = 4;

export interface StepKeys {
  shiftKey: boolean;
  ctrlKey: boolean;
}

/**
 * Shift: ten steps; Ctrl: a tenth of one (both: one), for arrows and scrubs alike. Not Alt:
 * several Linux desktops (Plasma 5, Xfce, Cinnamon, MATE) move the window on Alt+drag.
 */
export function stepMultiplier(keys: StepKeys): number {
  if (keys.shiftKey && !keys.ctrlKey) return 10;
  if (keys.ctrlKey && !keys.shiftKey) return 0.1;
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
 * value needs (the frame number's old behaviour, whose range is always closed in the app). With
 * a `format`, the longer of the formatted ends ("0042" for 0..500 padded to four).
 */
export function reservedChars(
  min: number,
  max: number,
  value: number,
  decimals = 0,
  open?: number,
  format?: (value: number) => string,
): number {
  const ends = [min, max].filter(Number.isFinite);
  if (ends.length < 2 && open !== undefined) return open;
  const all = ends.length === 2 ? ends : [...ends, value];
  return Math.max(1, ...all.map((n) => (format ? format(n).length : charsOf(n, decimals))));
}

export interface StepRange {
  step: number;
  decimals: number;
  min: number;
  max: number;
}

/**
 * The value one arrow press away: `dir` steps of `step` (times stepMultiplier), rounded to the
 * field's decimals and kept in min..max. A step smaller than the field shows (Ctrl on a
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

/** The steps the spin button's keys make (WAI-ARIA APG spinbutton). */
const KEY_STEPS: Record<string, 1 | -1> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
};

/**
 * The value a key gives a field, or undefined when the key is not one of its own: arrows step
 * (stepMultiplier), PageUp and PageDown step ten, Home and End go to min and max (when the range
 * has that end).
 */
export function fieldKeyValue(
  key: string,
  keys: StepKeys,
  value: number,
  r: StepRange,
): number | undefined {
  const dir = KEY_STEPS[key];
  if (dir) return stepValue(value, dir, keys, r);
  if (key === "PageUp" || key === "PageDown")
    return stepValue(value, key === "PageUp" ? 1 : -1, { shiftKey: true, ctrlKey: false }, r);
  if (key === "Home") return Number.isFinite(r.min) ? r.min : undefined;
  if (key === "End") return Number.isFinite(r.max) ? r.max : undefined;
  return undefined;
}

/**
 * How far a key moves several different values at once (a mixed field, review R1): the step
 * (times stepMultiplier; PageUp and PageDown ten), unclamped and taken from no one value, so a
 * value already at an end never stops or shortens the others' step (the owner keeps each in
 * min..max). A step smaller than the field shows still moves by its smallest shown unit.
 * Undefined for Home, End (they set every value) and keys that are not the field's.
 */
export function fieldKeyStep(key: string, keys: StepKeys, r: StepRange): number | undefined {
  const dir = KEY_STEPS[key] ?? (key === "PageUp" ? 1 : key === "PageDown" ? -1 : undefined);
  if (dir === undefined) return undefined;
  const page = key === "PageUp" || key === "PageDown";
  const by = r.step * stepMultiplier(page ? { shiftKey: true, ctrlKey: false } : keys);
  return dir * Math.max(roundTo(by, r.decimals), 10 ** -r.decimals);
}

/** A scrub's start on several different values (a mixed field, review R1): it counts the
    distance from 0 with no ends, so `onValue` gets how far the pointer moved them all. */
export function distanceScrub(r: Pick<StepRange, "step" | "decimals">): StepRange & {
  value: number;
} {
  return { value: 0, step: r.step, decimals: r.decimals, min: -Infinity, max: Infinity };
}

export interface ScrubStart extends StepRange {
  value: number;
  /** Pixels to move before the scrub starts (0 on the name, BOX_SCRUB_PX on the box). */
  threshold: number;
  /** Where the press was (clientX). */
  x: number;
  /** Cancel commits the start value again (default). False on a mixed field: one value can't
      put several back, so cancel only reports `onEnd(false)` and the owner restores them. */
  restoreOnCancel?: boolean;
}

export interface ScrubEvents {
  /** The scrub started: one gesture, until onEnd. */
  onStart(): void;
  /** A new value (only when it changed). */
  onValue(value: number): void;
  /** The gesture ended: kept on release (true), or cancelled (false) by Esc, a lost pointer or
      the field going away, with the start value put back. */
  onEnd(committed: boolean): void;
}

export interface Scrub {
  /** The pointer is at `x` (and `y`, for a drag in two directions such as the Viewport's pan);
      the keys held now set how fast the next pixels count. */
  move(x: number, keys: StepKeys, y?: number): void;
  /** Let go: keeps the value. */
  end(): void;
  /** Puts the start value back. `escaped`: by Esc, not by a lost pointer or `abort`. */
  cancel(escaped?: boolean): void;
  /** Has it moved past its threshold (is it a gesture, not a click)? */
  readonly started: boolean;
}

/**
 * A scrub from a press at `o.x`. Each SCRUB_PX_PER_STEP pixels is one step at the speed of the
 * keys held during those pixels, so pressing or letting go of Shift or Ctrl part way never jumps.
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
        if (done) return; // The owner can refuse a competing gesture.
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
      if (current !== o.value && o.restoreOnCancel !== false) on.onValue(o.value);
      on.onEnd(false);
    },
  };
}

export interface ScrubWiring {
  /** The element that has the pointer (captured). */
  target: EventTarget;
  /** Where Esc is heard first, in the capture phase: the target's own window unless given (a
      test's stand-in). Never the page's `window`: a field in another window hears its keys there. */
  keys?: EventTarget;
  scrub: Scrub;
  /** Released before the scrub started: a click (on the box, it starts typing). */
  onClick?: (() => void) | undefined;
  /** Capture ended, including a press that never crossed its threshold. */
  onFinish?: () => void;
  /** The pressing pointer: captured by `target` here and given back however the scrub ends. */
  pointerId?: number;
}

/** What `target` needs for the capture (an Element has it; a bare EventTarget in tests not). */
type Capturing = EventTarget & {
  setPointerCapture?: (id: number) => void;
  releasePointerCapture?: (id: number) => void;
  hasPointerCapture?: (id: number) => boolean;
};

type PointerLike = Event & {
  /** The buttons held; 0 on a move after a release the page never heard. */
  buttons?: number;
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  ctrlKey: boolean;
};

/**
 * Wires a scrub to its pointer and Esc until it ends, and returns `abort` (the field unmounting
 * mid-scrub). A release ends it (`end`), and so does a move or a lost capture that says no button
 * is held: the button came up, whether the page heard the release or not. Esc, a lost pointer
 * (pointercancel, the capture taken while the button is held) and `abort` cancel it. A scrub
 * writes nothing then (spec 4.3); `cancel` hears whether it was Esc, for an owner that keeps what an interruption left (drawing a safe zone).
 * However it ends, it ends once: the listeners come off and `pointerId`'s capture is released.
 */
export function wireScrub(w: ScrubWiring): () => void {
  const target = w.target as Capturing;
  if (!w.keys && !isNode(w.target))
    throw new Error("wireScrub: a target that is no node needs keys");
  const keys: EventTarget = w.keys ?? hostWindow(w.target as Node);
  let live = true;
  // Pointer capture routes one pointer here. Other pointers can still bubble through.
  const owns = (e: Event) =>
    w.pointerId === undefined || !("pointerId" in e) || e.pointerId === w.pointerId;
  const move = (e: Event) => {
    if (!owns(e)) return;
    const p = e as PointerLike;
    w.scrub.move(p.clientX, p, p.clientY);
    if (p.buttons === 0) up(e);
  };
  // Chromium on macOS reads the buttons when it handles a mouse event, not when it happened. A
  // drag move handled just after the release says none is held, and the capture goes before the
  // pointerup arrives. That is the release, at that move; only a capture taken while held is lost.
  const lostCapture = (e: Event) => ((e as PointerLike).buttons === 0 ? move(e) : lost(e));
  let cancelled = false;
  const up = (e: Event) => {
    if (!owns(e)) return;
    finish();
    if (!w.scrub.started && !cancelled) w.onClick?.();
    w.scrub.end(); // keeps a started scrub; nothing after a cancel
  };
  const cancel = (escaped: boolean) => {
    cancelled = true;
    w.scrub.cancel(escaped);
  };
  // Esc, a lost pointer and abort all end the drag the same way: stop listening (and give the
  // pointer back) first, then cancel, so nothing that comes after reaches the scrub.
  const lost = (e?: Event) => {
    if (!live || (e && !owns(e))) return;
    finish();
    cancel(false);
  };
  const key = (e: Event) => {
    if ((e as KeyboardEvent).key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish();
    cancel(true);
  };
  function finish() {
    if (!live) return;
    live = false;
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
    target.removeEventListener("pointercancel", lost);
    target.removeEventListener("lostpointercapture", lostCapture);
    keys.removeEventListener("keydown", key, true);
    // after the listeners are off: giving it back fires lostpointercapture, heard by no one now
    const id = w.pointerId;
    if (id !== undefined && target.hasPointerCapture?.(id)) target.releasePointerCapture?.(id);
    w.onFinish?.();
  }
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
  target.addEventListener("pointercancel", lost);
  target.addEventListener("lostpointercapture", lostCapture);
  keys.addEventListener("keydown", key, true);
  if (w.pointerId !== undefined) target.setPointerCapture?.(w.pointerId);
  return lost;
}
