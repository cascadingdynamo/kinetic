/**
 * What the safe-zone overlay draws, in video pixels (design §8.3; the prototype's `drawZones`,
 * spikes/dock-option-a/index.html:1504-1563), as plain shapes and numbers: no words, no phone
 * frame. `SafeZones.tsx` turns it into the picture.
 *
 * - The veil: what always covers the video, one shape (so overlapping areas don't darken twice).
 * - The hatch: what covers it only sometimes, when optional areas are shown.
 * - Sketches: rough pills and circles of each app's header, buttons, caption, shop card and nav.
 * - Safe (solid) and Safest (faint, only when it differs) outlines, from core's `tiers`.
 * - Crop marks: the largest crop on each axis, with ticks.
 *
 * Always the worst case over every phone of the drawn viewers. Every drawing constant (and the
 * clear shapes' margin) is sized for 1080×1920 and multiplied by `drawScale` (video.h / 1920), so
 * 4K and 720p look like 1080p.
 */
import {
  drawScale,
  type VideoSize,
  type ViewerRegion,
  viewersTiers,
  worstOverViewers,
  ZONE_PAD,
  type ZoneRect,
} from "@kinetic/project";
import { type AppViewer, viewersToDraw } from "../../safe-zones/apps.js";

export type Sketch =
  | { kind: "rect"; x: number; y: number; w: number; h: number; rx: number }
  | { kind: "circle"; cx: number; cy: number; r: number };

export interface ZoneDrawing {
  w: number;
  h: number;
  /** The always-shown areas as one path (rounded inside the frame, square on its edges). */
  veil: string;
  veilRects: ZoneRect[];
  /** The optional areas as one path, hatched; "" when optional areas are off or there are none. */
  hatch: string;
  /** The hatch pattern: its tile and the width of its bar, in video pixels. */
  hatchSize: number;
  hatchBar: number;
  sketches: Sketch[];
  safe: string;
  /** null when it is the same as Safe. */
  safest: string | null;
  /** The crop lines on each axis and their ticks, or null when off or nothing is cropped. */
  crop: { x: number[]; y: number[]; ticks: string } | null;
}

/** A rectangle with corners of radius `r` (clamped as SVG clamps `rx`), as a path. */
function roundRect(x: number, y: number, w: number, h: number, rx: number): string {
  const r = Math.max(0, Math.min(rx, w / 2, h / 2));
  return (
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}` +
    `A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  );
}

/** The drawing for the viewers of one entry (see `appViewers`). */
export function zoneDrawing(
  viewers: readonly AppViewer[],
  omit: readonly string[],
  showOptional: boolean,
  crop: boolean,
  video: VideoSize,
): ZoneDrawing {
  const k = drawScale(video);
  const W = video.w;
  const H = video.h;
  const view = worstOverViewers(viewersToDraw(viewers, omit, showOptional), video);
  const regOf = (id: string): ViewerRegion | undefined => view.regions.find((g) => g.id === id);
  const rectOf = (id: string) => view.rects.find((r) => r.id === id);
  const cx = view.crop.x;
  const s = view.scale;

  // Edges that touch the frame (or the crop line, where the screen edge is) are pushed past it, so
  // only inner corners are rounded.
  const ex = view.crop.x + 0.5;
  const ey = view.crop.y + 0.5;
  const out = 60 * k;
  let veil = "";
  let hatch = "";
  const veilRects: ZoneRect[] = [];
  for (const r of view.rects) {
    const x0 = r.x0 <= ex ? -out : r.x0;
    const y0 = r.y0 <= ey ? -out : r.y0;
    const x1 = r.x1 >= W - ex ? W + out : r.x1;
    const y1 = r.y1 >= H - ey ? H + out : r.y1;
    const d = roundRect(x0, y0, x1 - x0, y1 - y0, 36 * k);
    if (regOf(r.id)?.sometimes) hatch += d;
    else {
      veil += d;
      veilRects.push(r);
    }
  }

  // Faint sketches, inside the visible part of the video.
  const sketches: Sketch[] = [];
  const pill = (x: number, y: number, w: number, h: number) =>
    sketches.push({ kind: "rect", x, y: y - h / 2, w: Math.max(0, w), h, rx: h / 2 });
  const circle = (x: number, y: number, r: number) =>
    sketches.push({ kind: "circle", cx: x, cy: y, r });
  const vis0 = cx + 40 * k;
  const vis1 = W - cx - 40 * k;
  if (s > 0) {
    const insTop = Math.max(0, ...view.screens.map((d) => d.insets?.top ?? 0)) / s;
    const sy = view.crop.y + Math.min(insTop / 2 + 6 * k, 60 * k);
    pill(vis0 + 16 * k, sy, 80 * k, 22 * k);
    for (let i = 0; i < 3; i++) circle(vis1 - 70 * k + i * 30 * k, sy, 8 * k);
  }
  for (const reg of view.regions) {
    const r = rectOf(reg.id);
    if (!r || !reg.ghost) continue;
    const bandH = reg.v ? Math.abs(reg.v.far - reg.v.near) / s : 0;
    if (reg.ghost === "header" && reg.v && reg.v.far > 0) {
      const ty = r.y1 - bandH / 2;
      pill(W / 2 - 130 * k, ty, 110 * k, 22 * k);
      pill(W / 2 + 20 * k, ty, 110 * k, 22 * k);
      circle(vis1 - 30 * k, ty, 14 * k);
    } else if (reg.ghost === "buttons") {
      const cw = r.x1 - r.x0;
      const ch = r.y1 - r.y0;
      const n = Math.max(3, Math.min(6, Math.floor(ch / (cw * 1.15))));
      for (let i = 0; i < n; i++)
        circle(
          r.x0 + Math.min(cw, 130 * k) / 2 + 4 * k,
          r.y0 + ((i + 0.5) * ch) / n,
          Math.min(cw * 0.3, (ch / n) * 0.32, 36 * k),
        );
    } else if (reg.ghost === "caption") {
      const y = r.y0 + 66 * k;
      circle(vis0 + 34 * k, y, 28 * k);
      pill(vis0 + 76 * k, y, 200 * k, 26 * k);
      pill(vis0 + 296 * k, y, 100 * k, 26 * k);
      pill(vis0, y + 64 * k, Math.min(600 * k, vis1 - vis0 - 200 * k), 20 * k);
      pill(vis0, y + 102 * k, Math.min(430 * k, vis1 - vis0 - 300 * k), 20 * k);
    } else if (reg.ghost === "shop") {
      const cw = r.x1 - r.x0;
      const ch = r.y1 - r.y0;
      sketches.push({
        kind: "rect",
        x: r.x0 + 6 * k,
        y: r.y0 + 6 * k,
        w: Math.max(0, cw - 12 * k),
        h: Math.max(0, ch * 0.74 - 6 * k),
        rx: 18 * k,
      });
      pill(r.x0 + cw * 0.12, r.y1 - ch * 0.11, cw * 0.76, Math.min(56 * k, ch * 0.18));
    } else if (reg.ghost === "nav") {
      const y = r.y0 + Math.max(bandH / 2, 30 * k);
      const w = vis1 - vis0 + 40 * k;
      for (let i = 0; i < 5; i++)
        sketches.push({
          kind: "rect",
          x: vis0 - 20 * k + ((i + 0.5) * w) / 5 - 22 * k,
          y: y - 18 * k,
          w: 44 * k,
          h: 36 * k,
          rx: 9 * k,
        });
    }
  }

  const t = viewersTiers(view, video, crop, ZONE_PAD * k);
  let cropMarks: ZoneDrawing["crop"] = null;
  const marks = (cut: number, length: number) => (cut > 0.5 ? [cut, length - cut] : []);
  const x = marks(t.safe.crop, W);
  const y = marks(t.safe.cropY, H);
  if (x.length || y.length) {
    const tick = 40 * k;
    let ticks = "";
    for (const px of x) {
      const dx = px < W / 2 ? -tick : tick;
      ticks += `M${px} ${tick}h${dx}M${px} ${H - tick}h${dx}`;
    }
    for (const py of y) {
      const dy = py < H / 2 ? -tick : tick;
      ticks += `M${tick} ${py}v${dy}M${W - tick} ${py}v${dy}`;
    }
    cropMarks = { x, y, ticks };
  }
  return {
    w: W,
    h: H,
    veil,
    veilRects,
    hatch,
    hatchSize: 28 * k,
    hatchBar: 12 * k,
    sketches,
    safe: t.safe.d,
    safest: t.safest.d !== t.safe.d ? t.safest.d : null,
    crop: cropMarks,
  };
}
