import type { ease } from "./easing.js";
import { type PropDef, propDefProblem } from "./props.js";

export class MissingAssetError extends Error {
  constructor(readonly assetId: string) {
    super(`Missing asset: ${assetId}`);
    this.name = "MissingAssetError";
  }
}

export interface DrawTime {
  frame: number;
  clipFrame: number;
  clipDuration: number;
  /** clipFrame / clipDuration */
  progress: number;
  fps: number;
  width: number;
  height: number;
  /** [0,1), stable per clip id + seed */
  random(seed: number): number;
}

export interface DrawHelpers {
  /** Throws MissingAssetError if absent. */
  image(assetId: string): ImageBitmap;
  /** CSS family name. Throws MissingAssetError if absent. */
  font(assetId: string): string;
  drawComponent(name: string, props: Record<string, unknown>): void;
  ease: typeof ease;
  lerp(a: number, b: number, t: number): number;
}

export type DrawFn<P> = (
  ctx: OffscreenCanvasRenderingContext2D,
  props: P,
  time: DrawTime,
  h: DrawHelpers,
) => void;

/** A rectangle in the clip's local units, before its transform. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How a text would be set: the canvas text state measureText reads. */
export interface TextStyle {
  /** CSS font shorthand, e.g. `48px "Inter"`. */
  font: string;
  letterSpacing?: string;
  textAlign?: CanvasTextAlign;
  textBaseline?: CanvasTextBaseline;
}

/** What a bounds function may ask: the frame size, fonts and text measurement. */
export interface BoundsEnv {
  /** Frame size in pixels (as in DrawTime). */
  width: number;
  height: number;
  /** CSS family name. Throws MissingAssetError if absent. */
  font(assetId: string): string;
  measureText(text: string, style: TextStyle): TextMetrics;
}

/**
 * The component's content box at these props, in the clip's local units before its transform
 * (Preview handles draw around it). Props come with defaults filled in, as in draw.
 */
export type BoundsFn<P> = (props: P, env: BoundsEnv) => Bounds;

export interface ComponentDef<P> {
  name: string;
  props: Record<string, PropDef>;
  draw: DrawFn<P>;
  bounds?: BoundsFn<P>;
}

// biome-ignore lint/suspicious/noExplicitAny: registry holds components of heterogeneous prop types
export type ComponentRegistry = ReadonlyMap<string, ComponentDef<any>>;

export function defineComponent<P>(def: {
  name: string;
  props: Record<string, PropDef>;
  draw: DrawFn<P>;
  bounds?: BoundsFn<P>;
}): ComponentDef<P> {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(def.name)) {
    throw new Error(`Component name "${def.name}" must be PascalCase (/^[A-Z][A-Za-z0-9]*$/)`);
  }
  if (typeof def.props !== "object" || def.props === null || Array.isArray(def.props)) {
    throw new Error(`Component "${def.name}": props must be an object of p.*() definitions`);
  }
  for (const [key, pd] of Object.entries(def.props)) {
    const why = propDefProblem(pd);
    if (why)
      throw new Error(`Component "${def.name}": prop "${key}" is not a prop definition (${why})`);
  }
  if (typeof def.draw !== "function") {
    throw new Error(`Component "${def.name}": draw must be a function`);
  }
  if (def.bounds !== undefined && typeof def.bounds !== "function") {
    throw new Error(`Component "${def.name}": bounds must be a function`);
  }
  return def.bounds
    ? { name: def.name, props: def.props, draw: def.draw, bounds: def.bounds }
    : { name: def.name, props: def.props, draw: def.draw };
}
