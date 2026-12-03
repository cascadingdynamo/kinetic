import {
  type ComponentRegistry,
  type DrawHelpers,
  type DrawTime,
  MissingAssetError,
} from "./component.js";
import { ease } from "./easing.js";
import type { ModifierRegistry } from "./modifiers/define.js";
import { BUILTIN_MODIFIERS } from "./modifiers/registry.js";
import { defaultProps } from "./props.js";
import { seededRandom } from "./random.js";
import type { DrawItem, DrawList } from "./resolve.js";
import { ImpureCallError, impureHits, lastImpureError, withSandbox } from "./sandbox.js";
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
  /** `timed-out`: the render host's watchdog stopped draw(), or it stays disabled after that. */
  kind: "unknown-component" | "draw-threw" | "missing-asset" | "impure-call" | "timed-out";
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
  try {
    if (e instanceof ImpureCallError) return "impure-call";
    if (e instanceof MissingAssetError) return "missing-asset";
    if (e instanceof UnknownComponentError) return "unknown-component";
  } catch {
    // hostile thrown value (e.g. throwing getPrototypeOf trap)
  }
  return "draw-threw";
}

function messageOf(e: unknown): string {
  try {
    const m = e instanceof Error ? e.message : String(e);
    return typeof m === "string" ? m : String(m);
  } catch {
    return "draw() threw a non-printable value";
  }
}

class AsyncDrawError extends Error {
  constructor() {
    super("draw() must be synchronous (it returned a Promise)");
  }
}

interface Env {
  real: OffscreenCanvasRenderingContext2D;
  guarded: OffscreenCanvasRenderingContext2D;
  /** depth: saves made through this renderer and not yet restored; floor: lowest depth draw may restore to */
  counter: { depth: number; floor: number };
  list: DrawList;
  components: ComponentRegistry;
  modifiers: ModifierRegistry;
  assets: RenderAssets;
}

/** Runs fn inside one save()/restore() and unwinds any save() the fn left unbalanced. */
function scoped<T>(env: Env, fn: () => T): T {
  const { counter, real } = env;
  const base = counter.depth;
  const prevFloor = counter.floor;
  real.save();
  counter.depth++;
  counter.floor = counter.depth;
  try {
    return fn();
  } finally {
    while (counter.depth > base) {
      real.restore();
      counter.depth--;
    }
    counter.floor = prevFloor;
  }
}

/** The ctx a draw sees: counts its save()/restore() and refuses restores below its own scope. */
function guardCtx(
  real: OffscreenCanvasRenderingContext2D,
  counter: Env["counter"],
): OffscreenCanvasRenderingContext2D {
  return new Proxy(real, {
    get(_t, k) {
      if (k === "save")
        return () => {
          real.save();
          counter.depth++;
        };
      if (k === "restore")
        return () => {
          if (counter.depth > counter.floor) {
            real.restore();
            counter.depth--;
          }
        };
      const v: unknown = Reflect.get(real, k);
      return typeof v === "function" ? v.bind(real) : v;
    },
    set(_t, k, v) {
      Reflect.set(real, k, v);
      return true;
    },
  });
}

function placeholder(env: Env, item: DrawItem): void {
  const { real, list } = env;
  real.save();
  applyTransform(real, item.transform);
  real.fillStyle = ERROR_PLACEHOLDER_COLOR;
  real.fillRect(0, 0, list.width, list.height);
  real.restore();
}

function drawNamed(
  name: string,
  rawProps: Record<string, unknown>,
  item: DrawItem,
  env: Env,
): void {
  const def = env.components.get(name);
  if (!def) throw new UnknownComponentError(name);
  const props = deepFreeze(structuredClone({ ...defaultProps(def), ...rawProps }));
  const time: DrawTime = Object.freeze({
    ...item.time,
    random: (seed: number) => seededRandom(item.clipId, seed),
  });
  const { assets } = env;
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
    drawComponent: (n, pr) => scoped(env, () => drawNamed(n, pr, item, env)),
    ease,
    lerp: (a, b, t) => a + (b - a) * t,
  };
  const ret: unknown = withSandbox(() => def.draw(env.guarded, props, time, h));
  if (ret !== null && ret !== undefined) {
    let thenable = false;
    try {
      thenable = typeof (ret as { then?: unknown }).then === "function";
      if (thenable) Promise.resolve(ret).catch(() => {});
    } catch {
      // ignore hostile return values
    }
    if (thenable) throw new AsyncDrawError();
  }
}

/**
 * Draws the clip through its modifiers: the first wraps the rest, each in its own save/restore,
 * so modifier state never outlives the clip. A modifier missing from the registry is skipped
 * (resolveFrame already left out unknown types).
 */
function drawWithModifiers(item: DrawItem, env: Env, i = 0): void {
  const m = item.modifiers?.[i];
  if (!m) {
    drawNamed(item.component, item.props, item, env);
    return;
  }
  const def = env.modifiers.get(m.type);
  if (!def) {
    drawWithModifiers(item, env, i + 1);
    return;
  }
  const props = deepFreeze(structuredClone({ ...defaultProps(def), ...m.props }));
  scoped(env, () => def.apply(env.real, props, () => drawWithModifiers(item, env, i + 1)));
}

/** Draws a resolved frame. A failing clip draws a placeholder and is reported; the frame survives. */
export function renderFrame(
  list: DrawList,
  ctx: OffscreenCanvasRenderingContext2D,
  components: ComponentRegistry,
  assets: RenderAssets,
  skip: ReadonlySet<string> = new Set(),
  modifiers: ModifierRegistry = BUILTIN_MODIFIERS,
): { errors: ClipError[] } {
  const errors: ClipError[] = [];
  const counter = { depth: 0, floor: 0 };
  const env: Env = {
    real: ctx,
    guarded: guardCtx(ctx, counter),
    counter,
    list,
    components,
    modifiers,
    assets,
  };
  // Clean slate: a previous frame (or caller) may have left state behind.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.fillStyle = list.background;
  ctx.fillRect(0, 0, list.width, list.height);
  for (const item of list.items) {
    if (skip.has(item.clipId)) {
      placeholder(env, item);
      continue;
    }
    try {
      scoped(env, () => {
        applyTransform(ctx, item.transform);
        const before = impureHits();
        drawWithModifiers(item, env);
        const swallowed = lastImpureError();
        if (impureHits() !== before && swallowed) throw swallowed;
      });
    } catch (e) {
      errors.push({
        clipId: item.clipId,
        component: item.component,
        frame: list.frame,
        message: messageOf(e),
        kind: classify(e),
      });
      placeholder(env, item);
    }
  }
  return { errors };
}
