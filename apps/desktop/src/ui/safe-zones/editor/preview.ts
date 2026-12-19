import { shownSet, type VideoSize, worstCase, type ZoneRect } from "@kinetic/project";
import { type Draft, screenAreas, screenOf } from "./draft.js";

type Box = Omit<ZoneRect, "id">;

/** Show the whole screen and all the video it crops, even for an asymmetric video area. */
export function composition(
  device: VideoSize,
  video: VideoSize,
  scale: number,
  area: VideoSize & { x: number; y: number },
) {
  const w = video.w * scale;
  const h = video.h * scale;
  const x = area.x + (area.w - w) / 2;
  const y = area.y + (area.h - h) / 2;
  const left = Math.min(0, x);
  const top = Math.min(0, y);
  return {
    content: { w: Math.max(device.w, x + w) - left, h: Math.max(device.h, y + h) - top },
    video: { x: x - left, y: y - top, w, h },
    screen: { x: Math.max(0, -x), y: Math.max(0, -y), w: device.w, h: device.h },
  };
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
  const { scale, rects, crop } = worstCase(shownSet(d.set, avoidOptional), [screen], video);
  const { x, y } = crop;
  const { w, h } = video;
  const boxes: Box[] = [...rects];
  if (x > 0) boxes.push({ x0: 0, x1: x, y0: 0, y1: h }, { x0: w - x, x1: w, y0: 0, y1: h });
  if (y > 0) boxes.push({ x0: 0, x1: w, y0: 0, y1: y }, { x0: 0, x1: w, y0: h - y, y1: h });
  return {
    screen,
    areas: screenAreas(d.set, screen),
    scale,
    boxes,
    crop,
    empty: coverage(video, boxes),
  };
}
