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

export interface ComponentDef<P> {
  name: string;
  props: Record<string, PropDef>;
  draw: DrawFn<P>;
}

// biome-ignore lint/suspicious/noExplicitAny: registry holds components of heterogeneous prop types
export type ComponentRegistry = ReadonlyMap<string, ComponentDef<any>>;

export function defineComponent<P>(def: {
  name: string;
  props: Record<string, PropDef>;
  draw: DrawFn<P>;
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
  return { name: def.name, props: def.props, draw: def.draw };
}
