export type TransformKey = "x" | "y" | "scale" | "rotation" | "opacity" | "anchorX" | "anchorY";

export const TRANSFORM_KEYS: readonly TransformKey[] = [
  "x",
  "y",
  "scale",
  "rotation",
  "opacity",
  "anchorX",
  "anchorY",
];

export interface Transform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  anchorX: number;
  anchorY: number;
}

/** Identity transform; the anchor is the frame center. */
export function defaultTransform(width: number, height: number): Transform {
  return { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, anchorX: width / 2, anchorY: height / 2 };
}

/** Canvas affine coefficients in the order accepted by ctx.transform. */
export type TransformMatrix = readonly [
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
];

/** Clip to frame: scale and rotate around the anchor, then translate. */
export function transformMatrix(t: Transform): TransformMatrix {
  const radians = (t.rotation * Math.PI) / 180;
  const a = Math.cos(radians) * t.scale;
  const b = Math.sin(radians) * t.scale;
  return [
    a,
    b,
    -b,
    a,
    t.x + t.anchorX - a * t.anchorX + b * t.anchorY,
    t.y + t.anchorY - b * t.anchorX - a * t.anchorY,
  ];
}

/** Frame to clip, or null when there is no finite inverse (e.g. zero scale). */
export function inverseTransformMatrix(matrix: TransformMatrix): TransformMatrix | null {
  const [a, b, c, d, e, f] = matrix;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || det === 0) return null;
  const inverse: TransformMatrix = [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
  return inverse.every(Number.isFinite) ? inverse : null;
}

export function transformPoint(
  [a, b, c, d, e, f]: TransformMatrix,
  { x, y }: { x: number; y: number },
): { x: number; y: number } {
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

/** Compose with the current context so modifier layer offsets and opacity are preserved. */
export function applyTransform(ctx: OffscreenCanvasRenderingContext2D, t: Transform): void {
  ctx.globalAlpha *= t.opacity;
  ctx.transform(...transformMatrix(t));
}
