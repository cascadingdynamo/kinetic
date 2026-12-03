import { type PropDef, propDefProblem } from "../props.js";

/**
 * Changes how a clip is drawn: set canvas state on `ctx`, then call `drawClip()` (the clip, with
 * any later modifiers in its list). Props are resolved for the frame (keyframes included) with
 * defaults filled in, exactly like component props.
 */
export type ApplyFn<P> = (
  ctx: OffscreenCanvasRenderingContext2D,
  props: P,
  drawClip: () => void,
) => void;

export interface ModifierDef<P> {
  type: string;
  props: Record<string, PropDef>;
  apply: ApplyFn<P>;
}

// biome-ignore lint/suspicious/noExplicitAny: registry holds modifiers of heterogeneous prop types
export type ModifierRegistry = ReadonlyMap<string, ModifierDef<any>>;

export function defineModifier<P>(def: {
  type: string;
  props: Record<string, PropDef>;
  apply: ApplyFn<P>;
}): ModifierDef<P> {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(def.type)) {
    throw new Error(`Modifier type "${def.type}" must be PascalCase (/^[A-Z][A-Za-z0-9]*$/)`);
  }
  if (typeof def.props !== "object" || def.props === null || Array.isArray(def.props)) {
    throw new Error(`Modifier "${def.type}": props must be an object of p.*() definitions`);
  }
  for (const [key, pd] of Object.entries(def.props)) {
    const why = propDefProblem(pd);
    if (why)
      throw new Error(`Modifier "${def.type}": prop "${key}" is not a prop definition (${why})`);
  }
  if (typeof def.apply !== "function") {
    throw new Error(`Modifier "${def.type}": apply must be a function`);
  }
  return { type: def.type, props: def.props, apply: def.apply };
}
