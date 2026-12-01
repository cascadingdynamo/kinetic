import {
  type ComponentRegistry,
  type DrawHelpers,
  type DrawTime,
  MissingAssetError,
} from "./component.js";
import { ease } from "./easing.js";
import { defaultProps } from "./props.js";
import { seededRandom } from "./random.js";
import type { DrawItem, DrawList } from "./resolve.js";
import { ImpureCallError, withSandbox } from "./sandbox.js";
import { applyTransform } from "./transform.js";

export const ERROR_PLACEHOLDER_COLOR = "#ff2d55";

export interface RenderAssets {
  images: ReadonlyMap<string, ImageBitmap>;
  /** asset id -> CSS font family */
  fonts: ReadonlyMap<string, string>;
}

export interface ClipError {
  clipId: string;
  component: string;
  frame: number;
  message: string;
  kind: "unknown-component" | "draw-threw" | "missing-asset" | "impure-call";
}

class UnknownComponentError extends Error {
  constructor(readonly componentName: string) {
    super(`Unknown component: ${componentName}`);
  }
}

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const child of Object.values(v)) deepFreeze(child);
  }
  return v;
}

function classify(e: unknown): ClipError["kind"] {
  if (e instanceof ImpureCallError) return "impure-call";
  if (e instanceof MissingAssetError) return "missing-asset";
  if (e instanceof UnknownComponentError) return "unknown-component";
  return "draw-threw";
}

function placeholder(ctx: OffscreenCanvasRenderingContext2D, item: DrawItem, list: DrawList): void {
  ctx.save();
  applyTransform(ctx, item.transform);
  ctx.fillStyle = ERROR_PLACEHOLDER_COLOR;
  ctx.fillRect(0, 0, list.width, list.height);
  ctx.restore();
}

function drawNamed(
  name: string,
  rawProps: Record<string, unknown>,
  item: DrawItem,
  ctx: OffscreenCanvasRenderingContext2D,
  components: ComponentRegistry,
  assets: RenderAssets,
): void {
  const def = components.get(name);
  if (!def) throw new UnknownComponentError(name);
  const props = deepFreeze(structuredClone({ ...defaultProps(def), ...rawProps }));
  const time: DrawTime = Object.freeze({
    ...item.time,
    random: (seed: number) => seededRandom(item.clipId, seed),
  });
  const h: DrawHelpers = {
    image(id) {
      const img = assets.images.get(id);
      if (!img) throw new MissingAssetError(id);
      return img;
    },
    font(id) {
      const family = assets.fonts.get(id);
      if (family === undefined) throw new MissingAssetError(id);
      return family;
    },
    drawComponent: (n, pr) => drawNamed(n, pr, item, ctx, components, assets),
    ease,
    lerp: (a, b, t) => a + (b - a) * t,
  };
  withSandbox(() => def.draw(ctx, props, time, h));
}

/** Draws a resolved frame. A failing clip draws a placeholder and is reported; the frame survives. */
export function renderFrame(
  list: DrawList,
  ctx: OffscreenCanvasRenderingContext2D,
  components: ComponentRegistry,
  assets: RenderAssets,
  skip: ReadonlySet<string> = new Set(),
): { errors: ClipError[] } {
  const errors: ClipError[] = [];
  ctx.fillStyle = list.background;
  ctx.fillRect(0, 0, list.width, list.height);
  for (const item of list.items) {
    if (skip.has(item.clipId)) {
      placeholder(ctx, item, list);
      continue;
    }
    ctx.save();
    try {
      applyTransform(ctx, item.transform);
      drawNamed(item.component, item.props, item, ctx, components, assets);
      ctx.restore();
    } catch (e) {
      ctx.restore();
      errors.push({
        clipId: item.clipId,
        component: item.component,
        frame: list.frame,
        message: e instanceof Error ? e.message : String(e),
        kind: classify(e),
      });
      placeholder(ctx, item, list);
    }
  }
  return { errors };
}
