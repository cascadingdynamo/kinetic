import { type PropDef, propProblem } from "../props.js";
import { quoted } from "../quote.js";

/** What a modifier may know besides its props: the frame size in pixels. */
export interface ModifierEnv {
  width: number;
  height: number;
}

/**
 * One effect in a clip's stack. `src` is a frame-sized layer holding the clip so far (the clip
 * with its transform, and every earlier modifier's output); draw it onto `dst` (a cleared layer,
 * or the frame for the last modifier) with the effect, e.g. set `dst.shadow*` and
 * `dst.drawImage(src, 0, 0)`. Props are resolved for the frame (keyframes included) with
 * defaults filled in, like component props. Runs in the same sandbox as draw().
 */
export type ApplyFn<P> = (
  dst: OffscreenCanvasRenderingContext2D,
  src: CanvasImageSource,
  props: P,
  env: ModifierEnv,
) => void;

/**
 * How far, in frame pixels, the effect can reach past what it is given (and so how far outside
 * the frame the clip must still be drawn for the effect to be right at the frame's edges).
 */
export type MarginFn<P> = (props: P) => number;

export interface ModifierDef<P> {
  type: string;
  /** One sentence on what it does to the clip, for agents, the docs and the Inspector. */
  summary: string;
  props: Record<string, PropDef>;
  apply: ApplyFn<P>;
  /** Absent: 0. */
  margin?: MarginFn<P>;
}

// biome-ignore lint/suspicious/noExplicitAny: registry holds modifiers of heterogeneous prop types
export type ModifierRegistry = ReadonlyMap<string, ModifierDef<any>>;

export function defineModifier<P>(def: {
  type: string;
  summary: string;
  props: Record<string, PropDef>;
  apply: ApplyFn<P>;
  margin?: MarginFn<P>;
}): ModifierDef<P> {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(def.type)) {
    throw new Error(`Modifier type ${quoted(def.type)} must be PascalCase (/^[A-Z][A-Za-z0-9]*$/)`);
  }
  if (typeof def.summary !== "string" || def.summary.trim() === "") {
    throw new Error(
      `Modifier ${quoted(def.type)}: summary is empty: say in a sentence what it does`,
    );
  }
  if (typeof def.props !== "object" || def.props === null || Array.isArray(def.props)) {
    throw new Error(`Modifier ${quoted(def.type)}: props must be an object of p.*() definitions`);
  }
  for (const [key, pd] of Object.entries(def.props)) {
    const why = propProblem(key, pd);
    if (why) throw new Error(`Modifier ${quoted(def.type)}: ${why}`);
  }
  if (typeof def.apply !== "function") {
    throw new Error(`Modifier ${quoted(def.type)}: apply must be a function`);
  }
  if (def.margin !== undefined && typeof def.margin !== "function") {
    throw new Error(`Modifier ${quoted(def.type)}: margin must be a function`);
  }
  const out: ModifierDef<P> = {
    type: def.type,
    summary: def.summary,
    props: def.props,
    apply: def.apply,
  };
  if (def.margin) out.margin = def.margin;
  return out;
}
