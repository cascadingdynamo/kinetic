import type { ease } from "./easing.js";
import { type PropDef, propProblem } from "./props.js";
import { named, quoted, type Sentence, say } from "./quote.js";

/** What a clip without its font or image is told, where it is checked and where it is drawn. */
export const noAssetSet = (kind: string, prop?: string): Sentence =>
  say`No ${named(kind)} is set${prop === undefined ? "" : say` in ${quoted(prop)}`}: set one of the project's ${named(kind)} assets, or add the ${named(kind)} file to them first`;

export class MissingAssetError extends Error {
  constructor(
    readonly assetId: string,
    readonly kind = "asset",
  ) {
    super(assetId === "" ? noAssetSet(kind) : say`Missing asset: ${quoted(assetId)}`);
    this.name = "MissingAssetError";
  }
}

export interface DrawTime {
  /** The project frame. */
  frame: number;
  /** The content frame: `frame - from + offset` (ADR 0014); split and trim keep it. */
  clipFrame: number;
  /** The content's length: `contentLength`, else `offset + duration` (ADR 0014). */
  clipDuration: number;
  /** clipFrame / clipDuration */
  progress: number;
  fps: number;
  width: number;
  height: number;
  /** [0,1), stable per clip seed (its `seed`, else its id) + `seed`; split keeps it */
  random(seed: number): number;
}

/**
 * What each `time` field means, for the generated components doc (one line each; the type makes
 * a missing field a compile error). Clip time is the content's own time (ADR 0014): `splitClip`
 * and `trimClip` keep it, so a clip drawn in code draws the same frames through them.
 */
export const DRAW_TIME_FIELDS: { readonly [K in keyof DrawTime]: string } = {
  frame: "The project frame being drawn (keyframes are in these frames).",
  clipFrame:
    "The content frame: `frame - from + offset`. 0 at a new clip's first frame; a trim at the start or the second half of a split carries on counting where the content was.",
  clipDuration:
    "The content's length in frames: the clip's `contentLength`, else `offset + duration`. Both halves of a split keep the whole clip's.",
  progress: "`clipFrame / clipDuration`: 0 at the content's start, 1 at its end.",
  fps: "Frames per second of the project.",
  width: "Frame width in pixels.",
  height: "Frame height in pixels.",
  random:
    "`random(n)`: a number in [0, 1), the same for the same clip and `n` on every render. Seeded by the clip's `seed`, else its id; the second half of a split keeps the first half's seed.",
};

export interface DrawHelpers {
  /** Throws MissingAssetError if absent. */
  image(assetId: string): ImageBitmap;
  /** CSS family name. Throws MissingAssetError if absent. */
  font(assetId: string): string;
  drawComponent(name: string, props: Record<string, unknown>): void;
  ease: typeof ease;
  lerp(a: number, b: number, t: number): number;
}

/** Each helper's call and what it does, for `learn` and the docs (the type makes a missing one a
    compile error). */
export const DRAW_HELPER_WORDS: {
  readonly [K in keyof DrawHelpers]: { call: string; does: string };
} = {
  image: {
    call: "h.image(id)",
    does: "The image asset with this id, for `ctx.drawImage`, with its `width` and `height` in pixels.",
  },
  font: {
    call: "h.font(id)",
    does: "The family name of the font asset with this id, to be quoted: `ctx.font = props.size + 'px \"' + h.font(props.font) + '\"'`.",
  },
  drawComponent: {
    call: "h.drawComponent(name, props)",
    does: "Draws another component here, with the same `time`. Props left out take their default; give plain values, not keys. What `ctx` is set to holds for it, and is the same afterwards.",
  },
  ease: {
    call: "h.ease(easing, t)",
    does: "Eases `t`, held to 0 to 1: 0 gives 0, 1 gives 1, and the `Back` easings go beyond between them. `easing` is a name or a `cubicBezier`, as in `guide:editing`.",
  },
  lerp: {
    call: "h.lerp(a, b, t)",
    does: "`a + (b - a) * t`, also for `t` below 0 or above 1.",
  },
};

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

/** What `defineComponent` throws for a definition it rejects: its message is Kinetic's own sentence,
    unlike an error the definition's own code throws. */
export class ComponentDefError extends Error {
  override name = "ComponentDefError";
  /** The message, in Kinetic's words. */
  constructor(readonly said: Sentence) {
    super(said);
  }
}

export function defineComponent<P>(def: {
  name: string;
  props: Record<string, PropDef>;
  draw: DrawFn<P>;
  bounds?: BoundsFn<P>;
}): ComponentDef<P> {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(def.name)) {
    throw new ComponentDefError(
      say`Component name ${quoted(def.name)} must be PascalCase (/^[A-Z][A-Za-z0-9]*$/)`,
    );
  }
  if (typeof def.props !== "object" || def.props === null || Array.isArray(def.props)) {
    throw new ComponentDefError(
      say`Component ${quoted(def.name)}: props must be an object of p.*() definitions`,
    );
  }
  for (const [key, pd] of Object.entries(def.props)) {
    const why = propProblem(key, pd);
    if (why) throw new ComponentDefError(say`Component ${quoted(def.name)}: ${why}`);
  }
  if (typeof def.draw !== "function") {
    throw new ComponentDefError(say`Component ${quoted(def.name)}: draw must be a function`);
  }
  if (def.bounds !== undefined && typeof def.bounds !== "function") {
    throw new ComponentDefError(say`Component ${quoted(def.name)}: bounds must be a function`);
  }
  return def.bounds
    ? { name: def.name, props: def.props, draw: def.draw, bounds: def.bounds }
    : { name: def.name, props: def.props, draw: def.draw };
}
