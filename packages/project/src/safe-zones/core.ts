/**
 * Safe-zone core: map a set's regions (screen points) onto a video (pixels), the worst case over
 * several phones, and the Safe and Safest clear shapes. Ported from the prototype's <safe-core>
 * (spikes/dock-option-a/index.html:627-689) and clearShape/computeTiers (1475-1503), made pure: the
 * video size and the crop-marks toggle are parameters, not globals. Also converts user files to sets and back.
 * Imports only zod (through ./schema.js).
 */
import {
  type Axis,
  type Device,
  describeIssue,
  oneLine,
  type Region,
  SAFE_ZONES_FORMAT,
  type VideoSize,
  type ZoneSet,
  type ZoneSetFile,
  ZoneSetFileSchema,
} from "./schema.js";

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
/** What the mapping needs of a screen. */
export interface Screen {
  w: number;
  h: number;
  insets?: Insets | undefined;
}
/** What the mapping needs of a set. */
export interface Mappable {
  fit: ZoneSet["fit"];
  videoArea?: ZoneSet["videoArea"];
  regions: readonly Pick<Region, "id" | "h" | "v">[];
}
/** A region on the video, in video pixels. */
export interface ZoneRect {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** One phone's view (`mapRegions`). */
export interface MappedView {
  scale: number;
  /** The screen rectangle the video is fitted into, in points. */
  area: Rect;
  /** Video pixels cut off each side. */
  crop: { x: number; y: number };
  /** Screen points of empty bar each side inside the area. */
  bars: { x: number; y: number };
  rects: ZoneRect[];
}
/** The worst case over several phones (`worstCase`). */
export interface WorstView {
  scale: number;
  crop: { x: number; y: number };
  rects: ZoneRect[];
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Throws, in plain words, unless the video size is positive and finite. */
function checkVideo(video: VideoSize): void {
  const ok = (n: number) => Number.isFinite(n) && n > 0;
  if (!ok(video.w) || !ok(video.h))
    throw new RangeError(`The video size must be positive: got ${video.w} × ${video.h}.`);
}

/** Scale from video pixels to screen points for a fit mode. */
export function fitScale(
  fit: ZoneSet["fit"],
  scr: { w: number; h: number },
  video: VideoSize,
): number {
  const sw = scr.w / video.w;
  const sh = scr.h / video.h;
  if (fit === "width") return sw;
  if (fit === "cover") return Math.max(sw, sh);
  if (fit === "contain") return Math.min(sw, sh);
  return sh; // 'height'
}

/** One axis of a region, in screen points: [start, end]. */
export function axisSpan(
  spec: Axis | null,
  len: number,
  insStart: number,
  insEnd: number,
): [number, number] {
  if (!spec) return [0, len];
  const lo = Math.max(0, Math.min(spec.near, spec.far));
  const hi = Math.max(0, spec.near, spec.far);
  const fromStart = spec.edge === "top" || spec.edge === "left";
  const ins = fromStart ? insStart : insEnd;
  const d0 = lo === 0 ? 0 : ins + lo;
  const d1 = ins + hi;
  return fromStart ? [d0, d1] : [len - d1, len - d0];
}

/** The screen rectangle the video is fitted into, in points (see `videoArea` in the data). */
export function videoAreaRect(platform: Pick<Mappable, "videoArea">, device: Screen): Rect {
  const I = device.insets ?? NO_INSETS;
  const a = platform.videoArea ?? {};
  const side = (v: number | undefined, ins: number) => (v == null ? 0 : ins + v);
  const x0 = side(a.left, I.left);
  const y0 = side(a.top, I.top);
  return {
    x: x0,
    y: y0,
    w: device.w - x0 - side(a.right, I.right),
    h: device.h - y0 - side(a.bottom, I.bottom),
  };
}

/**
 * Map a set's regions on one screen into video pixel coordinates. The video is fitted into the set's
 * video area (default: the whole screen). Rects are clipped to the video; regions fully off it are dropped.
 */
export function mapRegions(platform: Mappable, device: Screen, video: VideoSize): MappedView {
  checkVideo(video);
  const A = videoAreaRect(platform, device);
  const s = fitScale(platform.fit, A, video);
  const offX = A.x + (A.w - video.w * s) / 2;
  const offY = A.y + (A.h - video.h * s) / 2;
  const I = device.insets ?? NO_INSETS;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const rects: ZoneRect[] = [];
  for (const r of platform.regions) {
    const [sx0, sx1] = axisSpan(r.h, device.w, I.left, I.right);
    const [sy0, sy1] = axisSpan(r.v, device.h, I.top, I.bottom);
    const x0 = clamp((sx0 - offX) / s, video.w);
    const x1 = clamp((sx1 - offX) / s, video.w);
    const y0 = clamp((sy0 - offY) / s, video.h);
    const y1 = clamp((sy1 - offY) / s, video.h);
    if (x1 > x0 && y1 > y0) rects.push({ id: r.id, x0, y0, x1, y1 });
  }
  return {
    scale: s,
    area: A,
    crop: { x: Math.max(0, A.x - offX) / s, y: Math.max(0, A.y - offY) / s },
    bars: { x: Math.max(0, offX - A.x), y: Math.max(0, offY - A.y) },
    rects,
  };
}

/** Worst case over several screens: per region the bounding box of all its rects; largest crop. */
export function worstCase(
  platform: Mappable,
  devices: readonly Screen[],
  video: VideoSize,
): WorstView {
  checkVideo(video);
  // A Map, not an object keyed by id: an id like "__proto__" stays data.
  const by = new Map<string, ZoneRect>();
  const crop = { x: 0, y: 0 };
  let scale = 0;
  for (const d of devices) {
    const m = mapRegions(platform, d, video);
    crop.x = Math.max(crop.x, m.crop.x);
    crop.y = Math.max(crop.y, m.crop.y);
    scale = Math.max(scale, m.scale);
    for (const r of m.rects) {
      const b = by.get(r.id);
      by.set(
        r.id,
        b
          ? {
              id: r.id,
              x0: Math.min(b.x0, r.x0),
              y0: Math.min(b.y0, r.y0),
              x1: Math.max(b.x1, r.x1),
              y1: Math.max(b.y1, r.y1),
            }
          : { ...r },
      );
    }
  }
  const rects: ZoneRect[] = [];
  for (const r of platform.regions) {
    const rect = by.get(r.id);
    if (rect) rects.push(rect);
  }
  return { scale, crop, rects };
}

/** The set as shown: without its `sometimes` regions when optional areas are off. */
export function shownSet<T extends { regions: readonly Pick<Region, "sometimes">[] }>(
  set: T,
  showOptional: boolean,
): T {
  return showOptional ? set : { ...set, regions: set.regions.filter((r) => !r.sometimes) };
}

/** The set's screens, in its order: its own `devices` first, then the built-in ones. Unknown ids are skipped. */
export function screensOf(
  set: Pick<ZoneSet, "screens" | "devices">,
  builtins: readonly Device[],
): Device[] {
  const out: Device[] = [];
  for (const id of set.screens) {
    const d = set.devices?.find((x) => x.id === id) ?? builtins.find((x) => x.id === id);
    if (d) out.push(d);
  }
  return out;
}

/**
 * The corners of a clear shape: its box (xl..xr, y0..y1) minus up to four corner notches.
 * Bottom-right (xc, yc) and top-right (xt, yt) are the prototype's. Bottom-left (xbl, ybl) and
 * top-left (xtl, ytl) mirror them; with no notch there, xbl = xtl = xl, ybl = y1 and ytl = y0.
 */
export interface ClearBox {
  xl: number;
  xr: number;
  y0: number;
  y1: number;
  xc: number;
  yc: number;
  xt: number;
  yt: number;
  xbl: number;
  ybl: number;
  xtl: number;
  ytl: number;
}
export interface ClearShape {
  /** SVG path in video pixels; empty when nothing is clear. */
  d: string;
  area: number;
  box: ClearBox | null;
}

/** Margin kept between the clear shape and the regions, in video pixels of a 1920-tall video (as
    in the prototype). The Preview scales it with the video (`PAD * video.h / 1920`, see `drawScale`). */
export const PAD = 16;

/** The factor every drawing constant (and the margin) is multiplied by: the constants are sized
    for 1080×1920, so 4K and 720p look like 1080p. */
export function drawScale(video: VideoSize): number {
  return video.h / 1920;
}

/** What the regions take away, before the margin: the side lines and the four notch corners. */
interface Cuts {
  y0: number;
  y1: number;
  xl: number;
  xr: number;
  /** Bottom-right notch: from x brX right, from y brY down. */
  brX: number;
  brY: number;
  /** Top-right: from x trX right, down to y trY. */
  trX: number;
  trY: number;
  /** Bottom-left: up to x blX, from y blY down. */
  blX: number;
  blY: number;
  /** Top-left: up to x tlX, down to y tlY. */
  tlX: number;
  tlY: number;
}

/** The box and notches for some cuts, with the margin; null when nothing is left. */
function boxOf(c: Cuts, pad: number): { box: ClearBox; area: number } | null {
  let y0 = c.y0 + pad;
  let y1 = c.y1 - pad;
  let xl = c.xl + pad;
  let xr = c.xr - pad;
  // The notch corners with the margin, before they are fitted to the box.
  const br = { x: c.brX - pad, y: c.brY - pad };
  const tr = { x: c.trX - pad, y: c.trY + pad };
  const bl = { x: c.blX + pad, y: c.blY - pad };
  const tl = { x: c.tlX + pad, y: c.tlY + pad };
  let xc = 0;
  let yc = 0;
  let xt = 0;
  let yt = 0;
  let xtl = 0;
  let xbl = 0;
  let ybl = 0;
  let ytl = 0;
  // Each pass fits the notches to the box, then turns a side that notches cover whole into that
  // side's cut (not in the prototype: its outline would run out along the edge and back). A cut
  // only shrinks the box, so this settles; 9 passes is more than four notches can need.
  for (let pass = 0; pass < 9; pass++) {
    // Not in the prototype (its video was always 1080×1920): on a video so small, or zones so
    // large, that nothing is left, the shape is empty instead of a path that folds over itself.
    if (xr <= xl || y1 <= y0) return null;
    // The prototype's right notches. Not in the prototype: a notch wider than the box stops at its
    // left edge (xl), so the path never folds back past it.
    xc = Math.max(xl, Math.min(br.x, xr));
    yc = Math.max(y0, Math.min(br.y, y1));
    xt = Math.max(xl, Math.min(tr.x, xr));
    yt = Math.min(Math.max(y0, tr.y), yc);
    // The left notches mirror them, and give way to the right ones wherever two would overlap.
    xtl = Math.min(Math.max(xl, tl.x), xt);
    xbl = Math.min(Math.max(xl, bl.x), xc);
    ybl = Math.max(y0, Math.min(bl.y, y1));
    ytl = Math.min(Math.max(y0, tl.y), ybl);
    if (xtl > xc) ytl = Math.min(ytl, yc);
    if (xbl > xt) ybl = Math.max(ybl, yt);
    const hasBr = xc < xr && yc < y1;
    const hasTr = xt < xr && yt > y0;
    const hasBl = xbl > xl && ybl < y1;
    const hasTl = xtl > xl && ytl > y0;
    if (hasBr && yc <= y0) xr = xc;
    else if (hasBr && xc <= xl) y1 = yc;
    else if (hasTr && yt >= y1) xr = xt;
    else if (hasTr && xt <= xl) y0 = yt;
    else if (hasBl && ybl <= y0) xl = xbl;
    else if (hasBl && xbl >= xr) y1 = ybl;
    else if (hasTl && ytl >= y1) xl = xtl;
    else if (hasTl && xtl >= xr) y0 = ytl;
    // two notches on one side that meet cover it whole between them
    else if (hasTr && hasBr && yt >= yc) xr = Math.max(xt, xc);
    else if (hasTl && hasBl && ytl >= ybl) xl = Math.min(xtl, xbl);
    else if (hasTl && hasTr && xtl >= xt) y0 = Math.min(ytl, yt);
    else if (hasBl && hasBr && xbl >= xc) y1 = Math.max(ybl, yc);
    else break;
  }
  if (xr <= xl || y1 <= y0) return null;
  // A notch with nothing in it sits at its corner, as `ClearBox` says.
  if (!(xc < xr && yc < y1)) [xc, yc] = [xr, y1];
  if (!(xt < xr && yt > y0)) [xt, yt] = [xr, y0];
  if (!(xbl > xl && ybl < y1)) [xbl, ybl] = [xl, y1];
  if (!(xtl > xl && ytl > y0)) [xtl, ytl] = [xl, y0];
  const box = { xl, xr, y0, y1, xc, yc, xt, yt, xbl, ybl, xtl, ytl };
  const area =
    (xr - xl) * (y1 - y0) -
    (xr - xc) * (y1 - yc) -
    (xr - xt) * (yt - y0) -
    (xbl - xl) * (y1 - ybl) -
    (xtl - xl) * (ytl - y0);
  if (!(area > 0)) return null;
  // One outline must hold one clear piece: notches that give way to each other can leave two pieces
  // joined by a zero-width edge, which would draw a stray line across the picture. Not a valid shape.
  if (!inOnePiece(box)) return null;
  return { box, area };
}

/** Is (x, y) in one of the box's notches? */
const notched = (b: ClearBox, x: number, y: number) =>
  (x > b.xc && y > b.yc) ||
  (x > b.xt && y < b.yt) ||
  (x < b.xbl && y > b.ybl) ||
  (x < b.xtl && y < b.ytl);

/** The grid of cells between the box's edges and notch edges: every cell is wholly clear or wholly notched. */
function cells(b: ClearBox, x0: number, x1: number, y0: number, y1: number) {
  const cut = (vs: number[], lo: number, hi: number) =>
    [...new Set(vs.filter((v) => v >= lo && v <= hi))].sort((a, z) => a - z);
  return {
    xs: cut([x0, x1, b.xc, b.xt, b.xbl, b.xtl], x0, x1),
    ys: cut([y0, y1, b.yc, b.yt, b.ybl, b.ytl], y0, y1),
  };
}

/** Whether the clear cells of the box all join up through edges of some length. */
function inOnePiece(b: ClearBox): boolean {
  const { xs, ys } = cells(b, b.xl, b.xr, b.y0, b.y1);
  const clear = (i: number, j: number) => {
    const xa = xs[i] as number;
    const xb = xs[i + 1] as number;
    const ya = ys[j] as number;
    const yb = ys[j + 1] as number;
    return xb > xa && yb > ya && !notched(b, (xa + xb) / 2, (ya + yb) / 2);
  };
  const all: string[] = [];
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) if (clear(i, j)) all.push(`${i},${j}`);
  if (all.length <= 1) return true;
  const seen = new Set([all[0] as string]);
  const todo = [all[0] as string];
  while (todo.length) {
    const [i, j] = (todo.pop() as string).split(",").map(Number) as [number, number];
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const k = `${i + di},${j + dj}`;
      if (
        !seen.has(k) &&
        i + di >= 0 &&
        j + dj >= 0 &&
        i + di + 1 < xs.length &&
        j + dj + 1 < ys.length &&
        clear(i + di, j + dj)
      ) {
        seen.add(k);
        todo.push(k);
      }
    }
  }
  return seen.size === all.length;
}

/** Does a region's rect share any area with the clear box (its box minus its notches)? */
function overlaps(b: ClearBox, r: ZoneRect): boolean {
  const x0 = Math.max(r.x0, b.xl);
  const x1 = Math.min(r.x1, b.xr);
  const y0 = Math.max(r.y0, b.y0);
  const y1 = Math.min(r.y1, b.y1);
  if (!(x1 > x0 && y1 > y0)) return false;
  const { xs, ys } = cells(b, x0, x1, y0, y1);
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      const xa = xs[i] as number;
      const xb = xs[i + 1] as number;
      const ya = ys[j] as number;
      const yb = ys[j + 1] as number;
      if (xb > xa && yb > ya && !notched(b, (xa + xb) / 2, (ya + yb) / 2)) return true;
    }
  return false;
}

/** The ways to take one more region out of the cuts: one of the four sides, or one of the four notches. */
function cutsAround(c: Cuts, r: ZoneRect): Cuts[] {
  // Notches first, so a tie keeps the notch, as the prototype draws it.
  return [
    { ...c, brX: Math.min(c.brX, r.x0), brY: Math.min(c.brY, r.y0) },
    { ...c, trX: Math.min(c.trX, r.x0), trY: Math.max(c.trY, r.y1) },
    { ...c, blX: Math.max(c.blX, r.x1), blY: Math.min(c.blY, r.y0) },
    { ...c, tlX: Math.max(c.tlX, r.x1), tlY: Math.max(c.tlY, r.y1) },
    { ...c, y0: Math.max(c.y0, r.y1) },
    { ...c, y1: Math.min(c.y1, r.y0) },
    { ...c, xl: Math.max(c.xl, r.x1) },
    { ...c, xr: Math.min(c.xr, r.x0) },
  ];
}

/**
 * The clear area left after the given regions and the crop on each axis, padded by `pad`
 * (16 px by default, the prototype's margin):
 * a rectangle with up to four corner notches.
 *
 * First each band trims its side, and each box touching a corner (near 0 on both axes) notches that
 * corner. Then any region still inside (a box away from its corner, such as Reels' button column or
 * Shorts' shop sticker, an inset box, a whole-screen region) is taken out by whichever corner notch
 * or side cut keeps the most area, notches first on a tie. On vertical video this gives exactly the
 * prototype's shapes for the built-ins; the prototype notched every right-anchored box by its edge,
 * which on other sets could leave almost nothing clear.
 *
 * The second step is greedy: it takes regions in the set's order, so two orders of the same regions
 * can give different (both valid) shapes. The result is still fully determined by its inputs.
 */
export function clearShape(
  regs: readonly Pick<Region, "id" | "h" | "v">[],
  rectFor: (id: string) => ZoneRect | undefined,
  cropX: number,
  video: VideoSize,
  pad: number = PAD,
  cropY = 0,
): ClearShape {
  checkVideo(video);
  const INF = Number.POSITIVE_INFINITY;
  let c: Cuts = {
    y0: cropY,
    y1: video.h - cropY,
    xl: cropX,
    xr: video.w - cropX,
    brX: INF,
    brY: video.h,
    trX: INF,
    trY: 0,
    blX: -INF,
    blY: INF,
    tlX: -INF,
    tlY: -INF,
  };
  const rects: ZoneRect[] = [];
  for (const reg of regs) {
    const r = rectFor(reg.id);
    if (!r) continue;
    rects.push(r);
    const { h, v } = reg;
    if (!h && v) {
      if (v.edge === "top") c.y0 = Math.max(c.y0, r.y1);
      else c.y1 = Math.min(c.y1, r.y0);
    } else if (!v && h) {
      if (h.edge === "left") c.xl = Math.max(c.xl, r.x1);
      else c.xr = Math.min(c.xr, r.x0);
    }
  }
  const bands = { ...c };
  let corners = false;
  for (const reg of regs) {
    const r = rectFor(reg.id);
    const { h, v } = reg;
    // A box in a corner (touching both its edges) is that corner's notch. Any other box (Reels'
    // raised column, Shorts' shop sticker, a TV caption box) is left to the next step, which notches
    // it from its nearest corner only when that keeps more area than a cut.
    if (r && h && v && !h.near && !v.near) {
      if (v.edge === "top" && h.edge === "right") {
        c.trX = Math.min(c.trX, r.x0);
        c.trY = Math.max(c.trY, r.y1);
      } else if (v.edge === "top") {
        c.tlX = Math.max(c.tlX, r.x1);
        c.tlY = Math.max(c.tlY, r.y1);
      } else if (h.edge === "right") {
        c.brX = Math.min(c.brX, r.x0);
        c.brY = Math.min(c.brY, r.y0);
      } else {
        c.blX = Math.max(c.blX, r.x1);
        c.blY = Math.min(c.blY, r.y0);
      }
      corners = true;
    }
  }
  // Corner notches that can't share one outline (they split the clear area): start from the bands
  // and sides alone, and let the next step take the corners out one by one.
  if (corners && !boxOf(c, pad)) c = bands;
  // Take out whatever is still inside. Each pass clears at least the region it picks; the bound
  // only guards against notches giving way to each other in turn, and then nothing is drawn.
  let shape = boxOf(c, pad);
  for (let pass = 0; shape; pass++) {
    const box = shape.box;
    const r = rects.find((x) => overlaps(box, x));
    if (!r) break;
    if (pass > 4 * rects.length + 4) return { d: "", area: 0, box: null };
    let best: { cuts: Cuts; shape: ReturnType<typeof boxOf> } | null = null;
    for (const cuts of cutsAround(c, r)) {
      const next = boxOf(cuts, pad);
      if (next && overlaps(next.box, r)) continue;
      if (!best || (next?.area ?? 0) > (best.shape?.area ?? 0)) best = { cuts, shape: next };
    }
    if (!best) return { d: "", area: 0, box: null };
    c = best.cuts;
    shape = best.shape;
  }
  if (!shape) return { d: "", area: 0, box: null };
  const { box, area } = shape;
  const { xl, xr, y0, y1, xc, yc, xt, yt, xbl, ybl, xtl, ytl } = box;
  // The prototype's path when there are no left notches; the left ones add their own corners.
  const tl = (xtl - xl) * (ytl - y0) > 0;
  const bl = (xbl - xl) * (y1 - ybl) > 0;
  const d =
    `M${tl ? xtl : xl} ${y0}H${xt}V${yt}H${xr}V${yc}H${xc}V${y1}` +
    (bl ? `H${xbl}V${ybl}H${xl}` : `H${xl}`) +
    (tl ? `V${ytl}H${xtl}Z` : "Z");
  return { d, area, box };
}

export interface Tier extends ClearShape {
  /** Video pixels removed from each side, and from each end vertically. */
  crop: number;
  cropY: number;
  rects: ZoneRect[];
}
export interface Tiers {
  /** Clear of what always shows, at this view's crop (crop marks on) or none. */
  safe: Tier;
  /** Also clear of optional regions and the largest crop on each axis across the set's screens. */
  safest: Tier;
  /** Whether some phone crops more than this view does (by more than half a pixel). */
  widest: boolean;
}

/**
 * The Safe and Safest shapes for one view (`computeTiers` in the prototype). `set` is the set as shown
 * (see `shownSet`), `screens` its phones (see `screensOf`), `crop` the Crop marks toggle.
 */
export function tiers(
  set: Pick<Mappable, "fit" | "videoArea"> & {
    regions: readonly Pick<Region, "id" | "h" | "v" | "sometimes">[];
  },
  view: { crop: { x: number; y?: number }; rects: readonly ZoneRect[] },
  screens: readonly Screen[],
  video: VideoSize,
  crop: boolean,
  pad: number = PAD,
): Tiers {
  const rectFor = (id: string) => view.rects.find((r) => r.id === id);
  const always = set.regions.filter((g) => !g.sometimes);
  const { x, y = 0 } = view.crop;
  const worst = worstCase(set, screens, video).crop;
  const shape = (regs: typeof set.regions, cx: number, cy: number) => {
    const cropX = crop ? cx : 0;
    const cropY = crop ? cy : 0;
    return { ...clearShape(regs, rectFor, cropX, video, pad, cropY), crop: cropX, cropY };
  };
  const rectsOf = (regs: readonly { id: string }[]) =>
    regs.map((g) => rectFor(g.id)).filter((r): r is ZoneRect => r !== undefined);
  return {
    safe: {
      ...shape(always, x, y),
      rects: rectsOf(always),
    },
    safest: {
      ...shape(set.regions, Math.max(x, worst.x), Math.max(y, worst.y)),
      rects: rectsOf(set.regions.filter((g) => g.sometimes)),
    },
    widest: worst.x > x + 0.5 || worst.y > y + 0.5,
  };
}

/** One viewer of an app, as the chooser shows it: the set (as shown, see `shownSet`) and its phones. */
export interface Viewer {
  set: Pick<Mappable, "fit" | "videoArea"> & {
    regions: readonly Pick<Region, "id" | "h" | "v" | "sometimes" | "ghost">[];
  };
  screens: readonly Screen[];
}
/** A region of the worst case over several viewers. */
export type ViewerRegion = Pick<Region, "id" | "h" | "v" | "sometimes" | "ghost">;
/** The worst case over every phone of several viewers of one app (`worstOverViewers`). */
export interface ViewersView extends WorstView {
  /** Each region once, in the order first met: its anchors and sketch from the first viewer that
      has it; optional only if it is optional in every viewer that has it. */
  regions: ViewerRegion[];
  /** Every phone of every viewer, in order (a phone shared by two viewers is listed twice). */
  screens: Screen[];
}

/**
 * The worst case over several viewers of one app (TikTok's Android and iPhone views): per region
 * id, the bounding box over every viewer and every phone; the largest crop and scale. A region is
 * optional (hatched) only if it is optional in every viewer that has it. With one viewer it is
 * exactly `worstCase` over its phones.
 */
export function worstOverViewers(viewers: readonly Viewer[], video: VideoSize): ViewersView {
  checkVideo(video);
  const by = new Map<string, ZoneRect>();
  const regs = new Map<string, ViewerRegion>();
  const crop = { x: 0, y: 0 };
  let scale = 0;
  const screens: Screen[] = [];
  for (const v of viewers) {
    const w = worstCase(v.set, v.screens, video);
    screens.push(...v.screens);
    crop.x = Math.max(crop.x, w.crop.x);
    crop.y = Math.max(crop.y, w.crop.y);
    scale = Math.max(scale, w.scale);
    for (const r of v.set.regions) {
      const seen = regs.get(r.id);
      const sometimes = r.sometimes === true;
      if (!seen) regs.set(r.id, { id: r.id, h: r.h, v: r.v, ghost: r.ghost ?? null, sometimes });
      else if (seen.sometimes && !sometimes) regs.set(r.id, { ...seen, sometimes: false });
    }
    for (const r of w.rects) {
      const b = by.get(r.id);
      by.set(
        r.id,
        b
          ? {
              id: r.id,
              x0: Math.min(b.x0, r.x0),
              y0: Math.min(b.y0, r.y0),
              x1: Math.max(b.x1, r.x1),
              y1: Math.max(b.y1, r.y1),
            }
          : { ...r },
      );
    }
  }
  const regions = [...regs.values()];
  const rects: ZoneRect[] = [];
  for (const r of regions) {
    const rect = by.get(r.id);
    if (rect) rects.push(rect);
  }
  return { scale, crop, rects, regions, screens };
}

/**
 * The Safe and Safest shapes of a worst case over viewers (see `tiers`). The view is already the
 * worst case over every phone, so its crop is the widest one.
 */
export function viewersTiers(
  view: ViewersView,
  video: VideoSize,
  crop: boolean,
  pad: number = PAD,
): Tiers {
  return tiers({ fit: "height", regions: view.regions }, view, [], video, crop, pad);
}

type Invalid = { ok: false; reason: string };
export type ReadResult = { ok: true; set: ZoneSet } | Invalid;
type FileResult = { ok: true; file: ZoneSetFile } | Invalid;

/**
 * Read a user's zone-set file (already parsed from JSON). `id` is the set's id, from the file name
 * ("user.<stem>"). Never throws; a rejection carries one plain-words reason for Output.
 */
export function readZoneSetFile(
  json: unknown,
  id: string,
  builtins: readonly Device[],
): ReadResult {
  const result = checkedFile(json, builtins);
  if (!result.ok) return result;
  const { kineticSafeZones: _v, ...fields } = result.file;
  return { ok: true, set: { id, ...fields } };
}

/** Prepare a separate file object. The file name supplies the id and the writer owns the version. */
export function writeZoneSetFile(set: ZoneSet, builtins: readonly Device[]): FileResult {
  const { id: _id, ...fields } = set;
  if (Object.hasOwn(fields, "kineticSafeZones"))
    return { ok: false, reason: 'A set cannot specify the file version "kineticSafeZones".' };
  return checkedFile({ kineticSafeZones: SAFE_ZONES_FORMAT, ...fields }, builtins);
}

function checkedFile(json: unknown, builtins: readonly Device[]): FileResult {
  const fail = (reason: string): Invalid => ({ ok: false, reason: oneLine(reason) });
  if (json === null || typeof json !== "object" || Array.isArray(json))
    return fail("The file must hold one JSON object, in { }.");
  const version = (json as Record<string, unknown>).kineticSafeZones;
  if (!Object.hasOwn(json, "kineticSafeZones"))
    return fail(
      `This isn't a Kinetic safe-zone file: it needs "kineticSafeZones": ${SAFE_ZONES_FORMAT} at the top.`,
    );
  if (typeof version === "number" && Number.isInteger(version) && version > SAFE_ZONES_FORMAT)
    return fail(
      `This file uses safe-zone format ${version}, made by a newer Kinetic. This version reads format ${SAFE_ZONES_FORMAT}.`,
    );
  if (version !== SAFE_ZONES_FORMAT)
    return fail(`"kineticSafeZones" must be ${SAFE_ZONES_FORMAT}.`);

  const parsed = ZoneSetFileSchema.safeParse(json);
  if (!parsed.success) {
    const [first, ...rest] = parsed.error.issues;
    const more = rest.length
      ? ` (and ${rest.length} more problem${rest.length === 1 ? "" : "s"})`
      : "";
    return fail(
      `${first ? sentence(describeIssue(first, json)) : "The file isn't a valid safe-zone set."}${more}`,
    );
  }
  const set = parsed.data;

  // What the schema alone can't see: screens nobody defines, and a video area that leaves no room
  // on one of the screens.
  // A set's own device may reuse a built-in phone's id: inside that set its own one wins
  // (`screensOf` looks there first), so a file keeps working when Kinetic later ships that phone.
  const builtinIds = new Set(builtins.map((d) => d.id));
  const own = set.devices ?? [];
  for (const [i, s] of set.screens.entries())
    if (!builtinIds.has(s) && !own.some((d) => d.id === s))
      return fail(`"screens" item ${i + 1}: no phone has the id "${s}" (built-in or in "devices")`);
  for (const d of screensOf(set, builtins)) {
    const a = videoAreaRect(set, d);
    if (!(a.w > 0 && a.h > 0))
      return fail(`"videoArea": leaves no room for the video on ${d.name}`);
  }
  return { ok: true, file: set };
}

/** A reason about the whole file reads "The file has ...", not "has ...". */
const sentence = (s: string) => (/^[a-z]/.test(s) ? `The file ${s}` : s);
