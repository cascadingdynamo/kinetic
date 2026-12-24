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
/**
 * A Ctrl+wheel or pinch event zooms by e^(-deltaY / 100), each event's delta capped at 25 px.
 * Chromium sends a trackpad pinch by scale s as deltaY = -100 ln(s) in small events, so a pinch
 * follows the fingers (about 70 px summed is 2x), and a mouse notch (100-120 px, over the cap)
 * is one step of e^0.25 (about 1.28x). The trade-off (owner's ruling, 2026-12-03): a
 * high-resolution wheel that splits a notch into small events zooms more per notch, since the
 * app cannot tell its pieces from a pinch, and laptop trackpads are common.
 */
const ZOOM_RATE = 0.01;
const ZOOM_CAP_PX = 25;
const NOTCH_STEP = ZOOM_CAP_PX * ZOOM_RATE;
/** One notch's zoom, for the Zoom In and Zoom Out commands. */
export const NOTCH_ZOOM = Math.exp(NOTCH_STEP);
/** What fit gives an unmeasured viewport or empty content, never 0 or NaN; on axis xy also the
    smallest scale it gives. On axis x content of any length fits: a floor in pixels a frame would
    be another one in time at each frame rate. */
const MIN_FIT = 0.01;

/** No minus zero (a test compares with 0, a style prints "-0px"). */
const z = (n: number) => (n === 0 ? 0 : n);

/** Where content point `c` is on screen in `v`: offset + c × scale. */
export function screenOf(v: View, c: Point): Point {
  return { x: v.offset.x + c.x * v.scale, y: v.offset.y + c.y * v.scale };
}

/** The content point under viewport point `p` in `v` (the inverse of `screenOf`). */
export function contentAt(v: View, p: Point): Point {
  return { x: z((p.x - v.offset.x) / v.scale), y: z((p.y - v.offset.y) / v.scale) };
}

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

/**
 * The scale at which the content fits the viewport less `pad` on each side. Axis x fits the width
 * only, edge to edge with no pad: the pan limits hold a content bigger than the box at its edges
 * (`clampView`), so a padded Fit would jump by the pad the moment the view left it (a zoom, or a
 * content that grew under a held scale).
 */
export function fitScale(port: Size, content: Size, pad: number, axis: Axis): number {
  if (axis === "x") pad = 0;
  const sx = (port.w - pad * 2) / content.w;
  const sy = (port.h - pad * 2) / content.h;
  const s = axis === "xy" ? Math.min(sx, sy) : sx;
  return Number.isFinite(s) && s > (axis === "x" ? 0 : MIN_FIT) ? s : MIN_FIT;
}

/** The content fitted and centred (x: from the left edge, no pad; `fitScale`). */
export function fitView(port: Size, content: Size, pad: number, axis: Axis): View {
  const scale = fitScale(port, content, pad, axis);
  if (axis === "x") return { scale, offset: { x: 0, y: 0 } };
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
  const r = panRoom(v, port, content, axis);
  return r.x || r.y;
}

/** What a wheel event carries that matters here (a WheelEvent has it). */
export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  /** Cmd on macOS: zooms as Ctrl does, as Cmd matches Ctrl shortcuts (commands/keys.ts). */
  metaKey?: boolean;
  shiftKey: boolean;
}

/** Which axes have somewhere to pan to (canPan, per axis). */
export interface PanRoom {
  x: boolean;
  y: boolean;
}

/** Room on each axis: the content bigger than the box on an axis that moves. */
export function panRoom(v: View, port: Size, content: Size, axis: Axis): PanRoom {
  return {
    x: content.w * v.scale > port.w,
    y: axis === "xy" && content.h * v.scale > port.h,
  };
}

/**
 * What a wheel event means (the owner's wheel rule, 2026-12-03, for the Preview and the
 * Timeline): Ctrl+wheel, and a trackpad pinch (Chromium sends it as a wheel event with ctrlKey),
 * zoom by a factor; any other wheel or two-finger scroll pans, the content following the fingers
 * (Shift turns a vertical wheel sideways). Null when it means nothing here: no movement, no room
 * to pan on the axes it moves (`room`), or on axis x a scroll with no sideways part (the page
 * scrolls as usual). Null is never prevented and re-renders nothing.
 */
export function wheelIntent(
  e: WheelLike,
  axis: Axis,
  page: Size,
  room: PanRoom = { x: true, y: true },
): { zoom: number } | { pan: Point } | null {
  const unitX = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? page.w : 1;
  const unitY = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? page.h : 1;
  let dx = e.deltaX * unitX;
  let dy = e.deltaY * unitY;
  if (e.ctrlKey || e.metaKey) {
    if (dy === 0) return null;
    const d = Math.max(-ZOOM_CAP_PX, Math.min(ZOOM_CAP_PX, dy));
    return { zoom: Math.exp(-d * ZOOM_RATE) };
  }
  if (e.shiftKey && dx === 0) {
    dx = e.deltaY * unitX;
    dy = 0;
  }
  if (axis === "x") dy = 0;
  if (!room.x) dx = 0;
  if (!room.y) dy = 0;
  if (dx === 0 && dy === 0) return null;
  return { pan: { x: z(-dx), y: z(-dy) } };
}

/** What `pressPans` reads from a pointerdown. */
export interface PressLike {
  pointerType: string;
  button: number;
  /** An inner part handled the press first. */
  defaultPrevented: boolean;
  /** The press is inside `[data-viewport-nodrag]` (an inner part that drags itself). */
  noDrag: boolean;
  /** The caller lets the left button (and a touch or pen) drag-pan. */
  leftDrag: boolean;
}

/** Does this press start a pan drag? The middle button always; the left one (touch, pen) where
    the caller turns it on; never a press an inner part claimed. */
export function pressPans(p: PressLike): boolean {
  if (p.defaultPrevented || p.noDrag) return false;
  if (p.pointerType === "mouse" && p.button === 1) return true;
  return p.button === 0 && p.leftDrag;
}

/**
 * The view at `scale` with content point `center` at the box's centre (null: the content's own
 * centre), inside the pan limits. Keeping the pan as that point makes it survive a resize.
 */
export function viewAt(
  scale: number,
  center: Point | null,
  port: Size,
  content: Size,
  axis: Axis,
): View {
  const c = center ?? { x: content.w / 2, y: content.h / 2 };
  return clampView(
    { scale, offset: { x: port.w / 2 - c.x * scale, y: port.h / 2 - c.y * scale } },
    port,
    content,
    axis,
  );
}

/** The content point at the box's centre in `v` (the pan as `viewAt` takes it). */
export function centerOf(v: View, port: Size): Point {
  return contentAt(v, { x: port.w / 2, y: port.h / 2 });
}

/**
 * What a gesture hands back to the caller: the scale only when it changed, the centre only when
 * the content moved. A pan the limits undo (any pan in Fit) hands back nothing, so Fit stays Fit.
 */
export function viewChange(prev: View, next: View, port: Size): { scale?: number; center?: Point } {
  const out: { scale?: number; center?: Point } = {};
  if (next.scale !== prev.scale) out.scale = next.scale;
  if (out.scale !== undefined || next.offset.x !== prev.offset.x || next.offset.y !== prev.offset.y)
    out.center = centerOf(next, port);
  return out;
}

/** The view moved as a scroll by parts of the box (keyboard pan): +x shows what is to the
    right, +y what is below; y does nothing on axis x. */
export function stepView(v: View, fx: number, fy: number, port: Size, axis: Axis): View {
  return panView(v, z(-fx * port.w), z(-fy * port.h), axis);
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
  const c = contentAt(s.view, s.mid);
  return {
    scale,
    offset: { x: z(mid.x - c.x * scale), y: lim.axis === "xy" ? z(mid.y - c.y * scale) : 0 },
  };
}
