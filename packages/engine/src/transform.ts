import type { UnitWord } from "./units.js";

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

/** What each value is, for `learn` and the docs (the type makes a missing one a compile error). */
export const TRANSFORM_FIELDS: {
  readonly [K in TransformKey]: { unit: UnitWord; does: string };
} = {
  x: { unit: "pixels", does: "How far it is moved to the right; below 0 to the left." },
  y: { unit: "pixels", does: "How far it is moved down; below 0 up." },
  scale: {
    unit: "multiplier",
    does: "Its size, the same in width and height: 2 is twice as big, 0 shows nothing.",
  },
  rotation: { unit: "degrees", does: "How far it is turned clockwise; below 0 the other way." },
  opacity: { unit: "fraction 0–1", does: "How solid it is: 0 can't be seen." },
  anchorX: {
    unit: "pixels",
    does: "The point it is scaled and rotated around, from the left edge of the frame. The default is the middle.",
  },
  anchorY: { unit: "pixels", does: "The same point, from the top edge of the frame." },
};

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
