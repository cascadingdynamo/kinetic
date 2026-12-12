import {
  type Bounds,
  inverseTransformMatrix,
  type Transform,
  transformMatrix,
  transformPoint,
} from "@kinetic/engine";

export interface Point {
  x: number;
  y: number;
}

export type HandleKind = "move" | "anchor" | "rotate" | "scale";

export interface HandleGeometry {
  transform: Transform;
  stageScale: Point;
  bounds: Bounds | null | undefined;
  anchor: Point;
  corners: Point[];
  scales: Point[];
  stem: Point;
  rotate: Point;
}

// CSS pixels throughout, independent of the video's resolution and viewport zoom.
const HIT_RADIUS = 12;
const ARM = 32;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
const usable = (s: Point) => finite(s) && s.x > 0 && s.y > 0;
const toFrame = (p: Point, s: Point) => ({ x: p.x / s.x, y: p.y / s.y });

/** The box and its controls share a stage origin with the displayed picture. */
export function handleGeometry(
  transform: Transform,
  bounds: Bounds | null | undefined,
  stageScale: Point,
  visible?: Bounds,
): HandleGeometry {
  const matrix = transformMatrix(transform);
  function project(x: number, y: number): Point {
    const p = transformPoint(matrix, { x, y });
    return { x: p.x * stageScale.x, y: p.y * stageScale.y };
  }
  const anchor = project(transform.anchorX, transform.anchorY);
  const base = { transform, bounds, stageScale, anchor };
  // Point compact arms inward when the normal direction would clip a grip.
  const right = visible && anchor.x + ARM + HIT_RADIUS > visible.x + visible.width ? -ARM : ARM;
  const up = visible && anchor.y - ARM - HIT_RADIUS < visible.y ? ARM : -ARM;
  const compact = {
    ...base,
    corners: [],
    scales: [{ x: anchor.x + right, y: anchor.y }],
    stem: anchor,
    rotate: { x: anchor.x, y: anchor.y + up },
  };
  if (!bounds?.width || !bounds.height || !usable(stageScale) || !inverseTransformMatrix(matrix))
    return compact;

  const { x, y, width, height } = bounds;
  const topLeft = project(x, y);
  const topRight = project(x + width, y);
  const corners = [topLeft, topRight, project(x + width, y + height), project(x, y + height)];
  if (!corners.every(finite)) return compact;

  // Keep the outline but omit grips that would steal a different control's hit area.
  const scales = corners.filter((p) => distance(p, anchor) >= 2 * HIT_RADIUS);
  if (!scales.length) return { ...compact, corners };
  // Fit leaves 24px around a full-frame clip. Try another edge when the
  // anchor or a corner would crowd the rotation grip on a narrow box.
  for (const [index, a] of corners.entries()) {
    const b = corners[(index + 1) % corners.length];
    if (!b) continue;
    const length = distance(a, b);
    if (!length) continue;
    for (const fraction of [0.5, 0.25, 0.75]) {
      const stem = { x: a.x + fraction * (b.x - a.x), y: a.y + fraction * (b.y - a.y) };
      const rotate = {
        x: stem.x + ((b.y - a.y) / length) * HIT_RADIUS,
        y: stem.y - ((b.x - a.x) / length) * HIT_RADIUS,
      };
      if (
        visible &&
        (rotate.x - HIT_RADIUS < visible.x ||
          rotate.y - HIT_RADIUS < visible.y ||
          rotate.x + HIT_RADIUS > visible.x + visible.width ||
          rotate.y + HIT_RADIUS > visible.y + visible.height)
      )
        continue;
      if ([anchor, ...scales].every((p) => distance(rotate, p) >= 2 * HIT_RADIUS))
        return { ...base, corners, scales, stem, rotate };
    }
  }
  return { ...compact, corners };
}

export function hitHandle(g: HandleGeometry, point: Point, alt = false): HandleKind | null {
  if (!usable(g.stageScale) || !finite(point)) return null;
  const inverse = inverseTransformMatrix(transformMatrix(g.transform));
  if (distance(point, g.anchor) <= HIT_RADIUS) {
    if (alt) return inverse ? "anchor" : null;
    return "move";
  }
  if (distance(point, g.rotate) <= HIT_RADIUS) return "rotate";
  if (g.scales.some((p) => distance(point, p) <= HIT_RADIUS)) return "scale";
  if (!inverse || !g.bounds) return null;
  const { x, y, width, height } = g.bounds;
  const local = transformPoint(inverse, toFrame(point, g.stageScale));
  return local.x >= x && local.x <= x + width && local.y >= y && local.y <= y + height
    ? "move"
    : null;
}

/** Always relative to pointer-down. Keep complete turns when rotating past the start. */
export function dragHandle(
  g: HandleGeometry,
  kind: HandleKind,
  start: Point,
  current: Point,
  shift = false,
  previousRotation = g.transform.rotation,
): Partial<Transform> {
  const { transform: t, stageScale: s, anchor } = g;
  if (
    !usable(s) ||
    !finite(start) ||
    !finite(current) ||
    (kind !== "rotate" && distance(start, current) === 0)
  )
    return {};
  const dx = (current.x - start.x) / s.x;
  const dy = (current.y - start.y) / s.y;
  const patch: Partial<Transform> = {};
  if (kind === "move") {
    patch.x = t.x + dx;
    patch.y = t.y + dy;
  } else if (kind === "anchor") {
    const inverse = inverseTransformMatrix(transformMatrix(t));
    if (!inverse) return {};
    // Invert the displacement only. Compensate the new local pivot with translation
    // so every point still maps to its original frame position.
    const local = transformPoint([inverse[0], inverse[1], inverse[2], inverse[3], 0, 0], {
      x: dx,
      y: dy,
    });
    patch.anchorX = t.anchorX + local.x;
    patch.anchorY = t.anchorY + local.y;
    patch.x = t.x + (dx - local.x);
    patch.y = t.y + (dy - local.y);
  } else {
    const a = toFrame({ x: start.x - anchor.x, y: start.y - anchor.y }, s);
    const b = toFrame({ x: current.x - anchor.x, y: current.y - anchor.y }, s);
    const radius = Math.hypot(a.x, a.y);
    if (!radius) return {};
    if (kind === "scale") {
      const ratio = Math.hypot(b.x, b.y) / radius;
      patch.scale = t.scale === 0 ? Math.max(0, ratio - 1) : t.scale * ratio;
    } else {
      if (!b.x && !b.y) return {};
      // Signed shortest angle, including when the pointer crosses the atan2 seam.
      const angle = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
      const wrapped = t.rotation + (angle * 180) / Math.PI;
      // Pick the equivalent angle nearest the last move to preserve winding in keyframes.
      const rotation = wrapped + 360 * Math.round((previousRotation - wrapped) / 360);
      if (rotation === t.rotation) return {};
      patch.rotation = shift ? Math.round(rotation / 15) * 15 : rotation;
    }
  }
  for (const key of Object.keys(patch) as (keyof Transform)[]) {
    if (!Number.isFinite(patch[key])) return {};
    if (patch[key] === t[key]) delete patch[key];
  }
  return patch;
}
