import {
  type Bounds,
  type BoundsEnv,
  type ComponentDef,
  MissingAssetError,
  type TextStyle,
} from "./component.js";
import { defaultProps } from "./props.js";
import type { RenderAssets } from "./render.js";
import { withSandbox } from "./sandbox.js";

/**
 * A BoundsEnv that measures with `ctx`. Each measurement sets the text state and puts the
 * context's own state back afterwards, so measuring never changes what is drawn.
 */
export function boundsEnv(
  ctx: OffscreenCanvasRenderingContext2D,
  assets: RenderAssets,
  width: number,
  height: number,
): BoundsEnv {
  return {
    width,
    height,
    font(id) {
      const family = assets.fonts.get(id);
      if (family === undefined) throw new MissingAssetError(id, "font");
      return family;
    },
    measureText(text: string, style: TextStyle) {
      ctx.save();
      try {
        ctx.font = style.font;
        ctx.letterSpacing = style.letterSpacing ?? "0px";
        ctx.textAlign = style.textAlign ?? "start";
        ctx.textBaseline = style.textBaseline ?? "alphabetic";
        return ctx.measureText(text);
      } finally {
        ctx.restore();
      }
    },
  };
}

/**
 * The content box of a component at these props (defaults filled in). `undefined`: the component
 * declares no bounds. `null`: its bounds threw (a missing font, a bug) or was not a finite box
 * with a size of at least 0; Preview handles then fall back as for no bounds.
 */
export function clipBounds<P>(
  def: ComponentDef<P>,
  props: Record<string, unknown>,
  env: BoundsEnv,
): Bounds | null | undefined {
  const fn = def.bounds;
  if (!fn) return undefined;
  try {
    const full = structuredClone({ ...defaultProps(def), ...props }) as P;
    const b: unknown = withSandbox(() => fn(full, env));
    if (typeof b !== "object" || b === null) return null;
    const { x, y, width, height } = b as Record<string, unknown>;
    const nums = [x, y, width, height];
    if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    if ((width as number) < 0 || (height as number) < 0) return null;
    return { x: x as number, y: y as number, width: width as number, height: height as number };
  } catch {
    return null;
  }
}
