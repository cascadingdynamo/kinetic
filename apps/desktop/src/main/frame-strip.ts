/**
 * The picture that `look` and `kinetic contact-sheet` give: frames side by side, each under its
 * number and time. Which frames a change shows on, where each cell goes, and where a clip is in the
 * frame. Pure: the render window draws it (`RenderHost.strip`).
 */
import {
  type Bounds,
  isKeyframed,
  resolveFrame,
  type Transform,
  transformMatrix,
  transformPoint,
} from "@kinetic/engine";
import {
  aspectLabel,
  BUILTIN_APPS,
  BUILTIN_SETS,
  DEVICES,
  type Project,
  screensOf,
  shownSet,
  worstOverViewers,
} from "@kinetic/project";
import type { StripPicture } from "../worker/protocol.js";

/** The largest picture: its longest side in pixels, and its squares of 28 × 28 pixels, which is how
    Claude counts a picture, each about a token. Every Claude model takes this size as it is. Trial T2
    (the MCP design, section 12): the smallest grid in which Claude Opus 5.5 read every code. */
export const STRIP = { edge: 1568, patches: 1568 };
/** A font size under this in the picture, in pixels, can't be counted on: T2 read 7, mostly not 5. */
export const READABLE = 7;
/** The most frames in one picture. */
export const MAX_CELLS = 16;

const PATCH = 28;
/** The room above a cell for its label, and around it. */
const LABEL = 28;
const GAP = 8;
/** What a label needs: a narrower cell gets this much room. */
const LABEL_WIDTH = 150;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Size {
  width: number;
  height: number;
}

/** Where `count` cells showing `shown` (a frame, or the part of it) go. Never larger than life.
    Each `together` cells that follow each other stay in one row. */
export function layoutOf(
  count: number,
  shown: Size,
  together = 1,
): { width: number; height: number; scale: number; cells: Box[] } {
  const { edge, patches } = STRIP;
  const at = (columns: number, scale: number) => {
    const width = Math.max(1, Math.round(shown.width * scale));
    const height = Math.max(1, Math.round(shown.height * scale));
    const slot = Math.max(width, Math.min(LABEL_WIDTH, Math.floor(edge / columns) - 2 * GAP));
    return {
      width: columns * (slot + GAP) + GAP,
      height: Math.ceil(count / columns) * (LABEL + height + GAP) + GAP,
      scale,
      cells: Array.from({ length: count }, (_, i) => ({
        x: GAP + (i % columns) * (slot + GAP),
        y: GAP + LABEL + Math.floor(i / columns) * (LABEL + height + GAP),
        width,
        height,
      })),
    };
  };
  const fits = (p: { width: number; height: number }) =>
    Math.max(p.width, p.height) <= edge &&
    Math.ceil(p.width / PATCH) * Math.ceil(p.height / PATCH) <= patches;
  // the widest first: of two with cells as large, the one with fewer rows
  const all = Array.from({ length: count / together }, (_, i) => {
    const n = count - i * together;
    let placed = at(n, 1);
    while (!fits(placed) && placed.scale > 0.001) placed = at(n, placed.scale * 0.99);
    return placed;
  });
  return all.reduce((best, p) => (p.scale > best.scale ? p : best));
}

/** The picture of `frames`, for `RenderHost.strip`. `whole`, the frame's size: each cell that shows
    less also has the whole frame in a corner, the one farthest from `beside`, a box in the frame.
    `together`: as in `layoutOf`. */
export function stripOf(
  frames: readonly { png: Uint8Array; label: string; crop?: Box; beside?: Box }[],
  crop: Box,
  { whole, together }: { whole?: Size; together?: number } = {},
): StripPicture & { scale: number } {
  const { cells, ...size } = layoutOf(frames.length, crop, together);
  const insetOf = (cell: Box, { width, height }: Size, part: Box, beside = part): Box => {
    const scale = Math.min(cell.width / width, cell.height / height) / 4;
    const [w, h] = [
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
    ];
    const right = beside.x + beside.width / 2 <= part.x + part.width / 2;
    const low = beside.y + beside.height / 2 <= part.y + part.height / 2;
    return {
      x: right ? cell.x + cell.width - w : cell.x,
      y: low ? cell.y + cell.height - h : cell.y,
      width: w,
      height: h,
    };
  };
  return {
    ...size,
    crop,
    cells: frames.map(({ beside, ...f }, i) => {
      const cell = cells[i] as Box;
      const part = f.crop ?? crop;
      const less = whole && (part.width < whole.width || part.height < whole.height);
      return { ...f, ...cell, ...(less ? { inset: insetOf(cell, whole, part, beside) } : {}) };
    }),
  };
}

/** The part of the frame to show for each of `boxes`, where a clip's content is: all of one size,
    with room around the largest, and as far into the frame as it goes. */
export function followed(boxes: readonly Box[], frame: Size): Box[] {
  const along = (full: number, sizes: number[]) =>
    Math.min(full, Math.ceil(Math.max(full / 4, 1.5 * Math.max(...sizes))));
  const width = along(
    frame.width,
    boxes.map((b) => b.width),
  );
  const height = along(
    frame.height,
    boxes.map((b) => b.height),
  );
  const inside = (middle: number, size: number, full: number) =>
    Math.min(Math.max(0, Math.round(middle - size / 2)), full - size);
  return boxes.map((b) => ({
    x: inside(b.x + b.width / 2, width, frame.width),
    y: inside(b.y + b.height / 2, height, frame.height),
    width,
    height,
  }));
}

/** Every frame from `first` to `last` at which a clip starts or has just ended, or a value has a key.
    Not frame 0: nothing comes before it. */
export function changesIn(project: Project, first: number, last: number): number[] {
  const found = new Set<number>();
  for (const track of project.tracks) {
    if (track.kind !== "visual" || track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.enabled === false) continue;
      const end = clip.from + clip.duration;
      found.add(clip.from).add(end);
      for (const values of [
        clip.transform,
        clip.props,
        ...(clip.modifiers ?? []).map((m) => m.props),
      ])
        for (const value of Object.values(values ?? {}))
          if (isKeyframed(value))
            for (const { frame } of value.keyframes)
              if (frame >= clip.from && frame < end) found.add(frame);
    }
  }
  return [...found].filter((f) => f > 0 && f >= first && f <= last).sort((a, b) => a - b);
}

/** The clips on screen at `frame` in drawing order, each with the box its content has in the frame:
    none where its component doesn't say, or says more than a whole number can.
    Modifiers aren't counted (a shadow reaches further). */
export function clipsAt(
  project: Project,
  frame: number,
  bounds: Readonly<Record<string, Bounds | null>>,
): { id: string; box: Box | null }[] {
  // the components decide nothing here: the transforms are the clips' own
  return resolveFrame(project, new Map(), frame).items.map(({ clipId, transform }) => {
    const b = Object.hasOwn(bounds, clipId) ? bounds[clipId] : null;
    return { id: clipId, box: b ? boxIn(b, transform) : null };
  });
}

function boxIn({ x, y, width, height }: Bounds, transform: Transform): Box | null {
  const matrix = transformMatrix(transform);
  const corners = [x, x + width].flatMap((cx) =>
    [y, y + height].map((cy) => transformPoint(matrix, { x: cx, y: cy })),
  );
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const [left, top] = [Math.round(Math.min(...xs)), Math.round(Math.min(...ys))];
  const [right, bottom] = [Math.round(Math.max(...xs)), Math.round(Math.max(...ys))];
  const box = { x: left, y: top, width: right - left, height: bottom - top };
  return Object.values(box).every(Number.isSafeInteger) ? box : null;
}

/** What of the app `id` covers a box in a video of this size, on any of its phones: the names of its
    parts. Null when its zones aren't made for this shape of video. */
export function coveredBy(
  id: string,
  { width, height }: { width: number; height: number },
): ((box: Box) => string[]) | null {
  const app = BUILTIN_APPS.find((a) => a.id === id);
  // as in the app's Preview: the built-in zones are of 9:16 video
  if (!app || aspectLabel(width, height) !== "9:16") return null;
  const sets = BUILTIN_SETS.filter((s) => app.viewers.includes(s.id)).map((s) =>
    shownSet(s, false),
  );
  const { rects, crop } = worstOverViewers(
    sets.map((set) => ({ set, screens: screensOf(set, DEVICES) })),
    { w: width, h: height },
  );
  const labels = new Map(sets.flatMap((s) => s.regions.map((r) => [r.id, r.label])));
  return (box) => {
    const [right, bottom] = [box.x + box.width, box.y + box.height];
    // a background is meant to lie under everything
    if (box.x <= 0 && box.y <= 0 && right >= width && bottom >= height) return [];
    const cutOff =
      box.x < Math.floor(crop.x) ||
      box.y < Math.floor(crop.y) ||
      right > Math.ceil(width - crop.x) ||
      bottom > Math.ceil(height - crop.y);
    return [
      ...rects
        .filter((r) => box.x < r.x1 && right > r.x0 && box.y < r.y1 && bottom > r.y0)
        .map((r) => labels.get(r.id) ?? r.id),
      ...(cutOff ? ["Edge that some phones cut off"] : []),
    ];
  };
}
