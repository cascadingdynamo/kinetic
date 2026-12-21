import { mapRegions, shownSet, type VideoSize, type ZoneRect } from "@kinetic/project";
import { zoneDrawing } from "../drawing.js";
import { type Draft, screenAreas, screenOf } from "./draft.js";

type Box = Omit<ZoneRect, "id">;

/** Show the whole screen and all the video it crops, even for an asymmetric video area. */
function composition(
  device: VideoSize,
  video: VideoSize,
  { area, bars, crop, scale }: ReturnType<typeof mapRegions>,
) {
  if (area.w <= 0 || area.h <= 0 || !Number.isFinite(scale) || scale <= 0) return null;
  const w = video.w * scale;
  const h = video.h * scale;
  // Bars are already in screen points. Crop is measured in video pixels.
  const x = area.x + bars.x - crop.x * scale;
  const y = area.y + bars.y - crop.y * scale;
  const left = Math.min(0, x);
  const top = Math.min(0, y);
  return {
    content: { w: Math.max(device.w, x + w) - left, h: Math.max(device.h, y + h) - top },
    video: { x: x - left, y: y - top, w, h },
    screen: { x: Math.max(0, -x), y: Math.max(0, -y), w: device.w, h: device.h },
  };
}

function inVideo(r: Box, { screen: shown, video }: NonNullable<ReturnType<typeof composition>>) {
  const eps = 1e-6 * Math.max(video.w, video.h);
  const x = video.x - shown.x - eps;
  const y = video.y - shown.y - eps;
  return r.x0 >= x && r.y0 >= y && r.x1 <= x + video.w + 2 * eps && r.y1 <= y + video.h + 2 * eps;
}

/** Coverage can only change at a horizontal edge. Test the union of intervals in each band. */
export function coverage({ w, h }: VideoSize, boxes: readonly Box[]) {
  const eps = 8 * Number.EPSILON * Math.max(w, h);
  const sorted = boxes.toSorted((a, b) => a.x0 - b.x0);
  return [0, ...boxes.map((r) => r.y1)].every((y) => {
    if (y >= h - eps) return true;
    let end = 0;
    for (const r of sorted) {
      if (y + eps < r.y0 || y + eps >= r.y1) continue;
      if (r.x0 > end + eps) return false;
      end = Math.max(end, r.x1);
    }
    return end >= w - eps;
  });
}

/** Editing stays in screen points. Only coverage, including the cropped strips, is in video pixels. */
export function preview(d: Draft, video: VideoSize, avoidOptional: boolean) {
  const screen = screenOf(d);
  const set = shownSet(d.set, avoidOptional);
  const mapped = mapRegions(set, screen, video);
  const { rects, crop } = mapped;
  const { x, y } = crop;
  const { w, h } = video;
  const boxes: Box[] = [...rects];
  if (x > 0) boxes.push({ x0: 0, x1: x, y0: 0, y1: h }, { x0: w - x, x1: w, y0: 0, y1: h });
  if (y > 0) boxes.push({ x0: 0, x1: w, y0: 0, y1: y }, { x0: 0, x1: w, y0: h - y, y1: h });
  const c = composition(screen, video, mapped);
  const areas = screenAreas(d.set, screen);
  return {
    screen,
    areas,
    composition: c,
    // What the Preview would show of this set, on this one screen.
    drawing: c && zoneDrawing([{ set, screens: [screen] }], true, video),
    // The areas the drawing leaves out, wholly or in part: hidden ones, and those over the bars.
    undrawn: areas.filter((r) => !c || !set.regions.some((g) => g.id === r.id) || !inVideo(r, c)),
    boxes,
    crop,
    empty: coverage(video, boxes),
  };
}
