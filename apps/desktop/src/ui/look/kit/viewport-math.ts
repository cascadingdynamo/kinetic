/**
 * The maths behind the kit Viewport (Viewport.tsx), kept apart from the DOM so it is tested as
 * plain code. A view is a `scale` (screen pixels per content unit) and an `offset` (where the
 * content's top-left corner is, in viewport pixels): content point c is on screen at
 * offset + c * scale. Axis "xy" zooms and pans both ways (the Preview); axis "x" only along x
 * (a timeline), y staying 0 and the vertical left to the page's own scrolling.
 */

export type Axis = "x" | "xy";
export interface Point {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface View {
  scale: number;
  offset: Point;
}
export interface Limits {
  axis: Axis;
  min: number;
  max: number;
}

/** Pixels one wheel line (deltaMode 1) counts as. */
export const WHEEL_LINE_PX = 33;
/** A trackpad pinch's rate: Chromium sends a pinch by scale s as deltaY = -100 ln(s), so
    e^(-deltaY / 100) follows the fingers exactly. */
const PINCH_RATE = 0.01;
/** Deltas up to this are a pinch (or a precise trackpad), zoomed at PINCH_RATE. */
const PINCH_MAX_PX = 25;
/** A mouse notch (about 100-120 px): one even step of e^0.25 (about 1.28x); a fast spin the page
    merged into one event counts every notch it holds. */
const NOTCH_PX = 120;
const NOTCH_STEP = 0.25;
/** The smallest scale fit gives, so an unmeasured viewport never yields 0 or NaN. */
const MIN_FIT = 0.01;

/** No minus zero (a test compares with 0, a style prints "-0px"). */
const z = (n: number) => (n === 0 ? 0 : n);

/**
 * `scale` times `factor`, kept in min..max. A scale already outside them (a fit in a tiny panel,
 * a value set from outside) is its own limit on that side, so a zoom never jumps the wrong way.
 */
export function zoomScale(scale: number, factor: number, min: number, max: number): number {
  const lo = Math.min(min, scale);
  const hi = Math.max(max, scale);
  return Math.min(hi, Math.max(lo, scale * factor));
}

/** The view zoomed by `factor` around viewport point `p`: the content under `p` stays there. */
export function zoomView(v: View, p: Point, factor: number, lim: Limits): View {
  const scale = zoomScale(v.scale, factor, lim.min, lim.max);
  return { scale, offset: anchored(v, p, scale, lim.axis) };
}

/** The offset that keeps the content under `p` in place when `v` goes to `scale`. */
export function anchored(v: View, p: Point, scale: number, axis: Axis): Point {
  const k = scale / v.scale;
  return {
    x: z(p.x - (p.x - v.offset.x) * k),
    y: axis === "xy" ? z(p.y - (p.y - v.offset.y) * k) : 0,
  };
}

/** One axis: smaller content is centred (xy) or starts at 0 (x); bigger always covers it. */
function clampAxis(o: number, port: number, size: number, centre: boolean): number {
  if (size <= port) return centre ? (port - size) / 2 : 0;
  return Math.min(0, Math.max(port - size, o));
}

/** Where the content may sit: no empty edge of a bigger content can be dragged into view. */
export function clampView(v: View, port: Size, content: Size, axis: Axis): View {
  return {
    scale: v.scale,
    offset: {
      x: z(clampAxis(v.offset.x, port.w, content.w * v.scale, axis === "xy")),
      y: axis === "xy" ? z(clampAxis(v.offset.y, port.h, content.h * v.scale, true)) : 0,
    },
  };
}

/** The scale at which the content fits the viewport less `pad` on each side (x: the width only). */
export function fitScale(port: Size, content: Size, pad: number, axis: Axis): number {
  const sx = (port.w - pad * 2) / content.w;
  const sy = (port.h - pad * 2) / content.h;
  const s = axis === "xy" ? Math.min(sx, sy) : sx;
  return Number.isFinite(s) && s > MIN_FIT ? s : MIN_FIT;
}

/** The content fitted and centred (x: from the left edge plus `pad`). */
export function fitView(port: Size, content: Size, pad: number, axis: Axis): View {
  const scale = fitScale(port, content, pad, axis);
  if (axis === "x") return { scale, offset: { x: pad, y: 0 } };
  return clampView({ scale, offset: { x: 0, y: 0 } }, port, content, axis);
}

/** The view moved by a drag of (dx, dy) pixels (x only on axis x). */
export function panView(v: View, dx: number, dy: number, axis: Axis): View {
  return {
    scale: v.scale,
    offset: { x: z(v.offset.x + dx), y: axis === "xy" ? z(v.offset.y + dy) : v.offset.y },
  };
}

/** Is there anything to pan to (the content bigger than the viewport on an axis that moves)? */
export function canPan(v: View, port: Size, content: Size, axis: Axis): boolean {
  if (content.w * v.scale > port.w) return true;
  return axis === "xy" && content.h * v.scale > port.h;
}

/** What a wheel event carries that matters here (a WheelEvent has it). */
export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/**
 * What a wheel event means: Ctrl+wheel, and a trackpad pinch (Chromium sends it as a wheel event
 * with ctrlKey), zoom by a factor; any other wheel or two-finger scroll pans, the content
 * following the fingers (Shift turns a vertical wheel sideways). On axis x a scroll with no
 * sideways part is not the viewport's (null): the page scrolls as usual.
 */
export function wheelIntent(
  e: WheelLike,
  axis: Axis,
  page: Size,
): { zoom: number } | { pan: Point } | null {
  const unitX = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? page.w : 1;
  const unitY = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? page.h : 1;
  let dx = e.deltaX * unitX;
  let dy = e.deltaY * unitY;
  if (e.ctrlKey) {
    if (dy === 0) return null;
    const a = Math.abs(dy);
    const step =
      a <= PINCH_MAX_PX ? a * PINCH_RATE : Math.max(NOTCH_STEP, (a / NOTCH_PX) * NOTCH_STEP);
    return { zoom: Math.exp(-Math.sign(dy) * step) };
  }
  if (e.shiftKey && dx === 0) {
    dx = e.deltaY * unitX;
    dy = 0;
  }
  if (axis === "x") return dx === 0 ? null : { pan: { x: z(-dx), y: 0 } };
  if (dx === 0 && dy === 0) return null;
  return { pan: { x: z(-dx), y: z(-dy) } };
}

/** A two-finger touch pinch as it started: the view, the fingers' midpoint and distance. */
export interface PinchStart {
  view: View;
  mid: Point;
  dist: number;
}

/**
 * The view while two fingers pinch: the scale follows their distance (inside the limits) and the
 * content point that was under their midpoint stays under it, so they zoom and pan at once.
 */
export function pinchView(s: PinchStart, mid: Point, dist: number, lim: Limits): View {
  const ratio = s.dist > 0 ? dist / s.dist : 1;
  const scale = zoomScale(s.view.scale, ratio, lim.min, lim.max);
  const cx = (s.mid.x - s.view.offset.x) / s.view.scale;
  const cy = (s.mid.y - s.view.offset.y) / s.view.scale;
  return {
    scale,
    offset: { x: z(mid.x - cx * scale), y: lim.axis === "xy" ? z(mid.y - cy * scale) : 0 },
  };
}
