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
