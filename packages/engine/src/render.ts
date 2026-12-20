import {
  type ComponentRegistry,
  type DrawHelpers,
  type DrawTime,
  MissingAssetError,
  noAssetSet,
} from "./component.js";
import { ease } from "./easing.js";
import type { LayerPool, PooledLayer } from "./layers.js";
import type { ModifierDef, ModifierRegistry } from "./modifiers/define.js";
import { BUILTIN_MODIFIERS } from "./modifiers/registry.js";
import { defaultProps } from "./props.js";
import { quoted, type Sentence, say } from "./quote.js";
import { seededRandom } from "./random.js";
import type { DrawItem, DrawList } from "./resolve.js";
import {
  IMPURE_CALLS,
  ImpureCallError,
  impureCallText,
  impureHits,
  lastImpureError,
  withSandbox,
} from "./sandbox.js";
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
  /** Kinetic's words, made from `said`; what the component's own code threw is quoted in them. */
  message: Sentence;
  /** What the error is about, as data. A worker sends only this: its sentences are component
      code's to change, so the words are made where they are read (`clipErrorText`). None: Kinetic's
      own watchdog made it, outside the worker. */
  said?: ClipSaid;
  /** Project-relative source, one-based. The optional line hash identifies stale diagnostics. */
  location?: { file: string; line: number; column: number; lineHash?: number };
  /** Only main can confirm a renderer crash. A watchdog stop is a timeout. */
  kind:
    | "unknown-component"
    | "draw-threw"
    | "missing-asset"
    | "impure-call"
    | "timed-out"
    | "crashed";
}

/** A clip error's facts, plain data: texts from component code or the project, never words. */
export type ClipSaid =
  | { form: "threw"; text: string }
  | { form: "non-printable" }
  /** draw(), or a modifier's apply when `modifier` is its type, returned a Promise. */
  | { form: "async"; modifier?: string }
  | { form: "unknown-component"; name: string }
  /** `id` "": the clip has none set. */
  | { form: "missing-asset"; id: string; assetKind: string }
  | { form: "impure-call"; call: string };

/** The clip error's sentence, from its facts alone: safe to call on what a worker sent. */
export function clipErrorText(said: ClipSaid): Sentence {
  const s = said as Partial<Record<string, unknown>>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  switch (s.form) {
    case "non-printable":
      return say`draw() threw a non-printable value`;
    case "async":
      return s.modifier === undefined
        ? say`draw() must be synchronous (it returned a Promise)`
        : say`Modifier ${quoted(text(s.modifier))} must be synchronous (it returned a Promise)`;
    case "unknown-component":
      return say`Unknown component: ${quoted(text(s.name))}`;
    case "missing-asset":
      return s.id === ""
        ? noAssetSet(text(s.assetKind))
        : say`Missing asset: ${quoted(text(s.id))}`;
    case "impure-call": {
      const known = IMPURE_CALLS.find((c) => c === s.call);
      return impureCallText(known ? say`${known}` : quoted(text(s.call)));
    }
    default:
      return say`${quoted(text(s.text))}`;
  }
}

class UnknownComponentError extends Error {
  constructor(readonly componentName: string) {
    super(say`Unknown component: ${quoted(componentName)}`);
  }
}

function deepFreeze<T>(v: T): T {
  // a loop, not recursion: props nest as deep as the project lets them (#263)
  const stack: unknown[] = [v];
  while (stack.length > 0) {
    const x = stack.pop();
    if (x === null || typeof x !== "object" || Object.isFrozen(x)) continue;
    Object.freeze(x);
    for (const child of Object.values(x)) stack.push(child);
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

/** A failed draw's facts, from what its own errors hold: what the component's code threw or wrote
    in an error's message is a text, never a sentence. */
function failureSaid(e: unknown, kind: ClipError["kind"]): ClipSaid {
  try {
    if (kind === "missing-asset") {
      const m = e as MissingAssetError;
      return { form: "missing-asset", id: String(m.assetId), assetKind: String(m.kind) };
    }
    if (kind === "unknown-component")
      return {
        form: "unknown-component",
        name: String((e as UnknownComponentError).componentName),
      };
    if (kind === "impure-call")
      return { form: "impure-call", call: (e as ImpureCallError).callName };
    if (e instanceof AsyncDrawError)
      return e.modifier === undefined ? { form: "async" } : { form: "async", modifier: e.modifier };
  } catch {
    // hostile thrown value: as any other
  }
  try {
    const m = e instanceof Error ? e.message : String(e);
    return { form: "threw", text: typeof m === "string" ? m : String(m) };
  } catch {
    return { form: "non-printable" };
  }
}

class AsyncDrawError extends Error {
  /** `modifier`: the modifier's type, when its apply returned the Promise. */
  constructor(readonly modifier?: string) {
    super(clipErrorText(modifier === undefined ? { form: "async" } : { form: "async", modifier }));
  }
}

/** Throws AsyncDrawError when a draw or apply returned a thenable (and silences its rejection). */
function rejectThenable(ret: unknown, modifier?: string): void {
  if (ret === null || ret === undefined) return;
  let thenable = false;
  try {
    thenable = typeof (ret as { then?: unknown }).then === "function";
    if (thenable) Promise.resolve(ret).catch(() => {});
  } catch {
    // ignore hostile return values
  }
  if (thenable) throw new AsyncDrawError(modifier);
}

interface Env {
  real: OffscreenCanvasRenderingContext2D;
  guarded: OffscreenCanvasRenderingContext2D;
  /** depth: saves made through this renderer and not yet restored; floor: lowest depth draw may restore to */
  counter: { depth: number; floor: number };
  list: DrawList;
  components: ComponentRegistry;
  modifiers: ModifierRegistry;
  layers: LayerPool | undefined;
  assets: RenderAssets;
}

export interface RenderOptions {
  /** The host can map a failure to its source without forwarding the exception or its stack. */
  locateError?: (error: unknown) => ClipError["location"];
  /** Clips drawn as a placeholder (the watchdog stopped them). */
  skip?: ReadonlySet<string>;
  /** Default: the built-in modifiers. */
  modifiers?: ModifierRegistry;
  /** Where clips with modifiers are drawn first; required once a clip has modifiers. */
  layers?: LayerPool;
}

class NoLayersError extends Error {
  constructor() {
    super("This clip has modifiers, but the renderer was given no layers (RenderOptions.layers)");
  }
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
    random: (seed: number) => seededRandom(item.seed, seed),
  });
  const { assets } = env;
  const h: DrawHelpers = {
    image(id) {
      const img = assets.images.get(id);
      if (!img) throw new MissingAssetError(id, "image");
      return img;
    },
    font(id) {
      const family = assets.fonts.get(id);
      if (family === undefined) throw new MissingAssetError(id, "font");
      return family;
    },
    drawComponent: (n, pr) => scoped(env, () => drawNamed(n, pr, item, env)),
    ease,
    lerp: (a, b, t) => a + (b - a) * t,
  };
  const ret: unknown = withSandbox(() => def.draw(env.guarded, props, time, h));
  rejectThenable(ret);
}

/** An Env that draws into `ctx` (a layer), with its own save/restore bookkeeping. */
function layerEnv(env: Env, ctx: OffscreenCanvasRenderingContext2D): Env {
  const counter = { depth: 0, floor: 0 };
  return { ...env, real: ctx, guarded: guardCtx(ctx, counter), counter };
}

/** Runs fn on a layer cleared whole (an earlier, larger use may have left pixels), in its own scope. */
function onLayer(target: Env, layer: PooledLayer, fn: () => void): void {
  scoped(target, () => {
    target.real.setTransform(1, 0, 0, 1, 0, 0);
    target.real.clearRect(0, 0, layer.width, layer.height);
    fn();
  });
}

/**
 * A modifier's margin, run like its apply. Infinity counts as `cap`; NaN, negative or anything
 * but a number counts as 0.
 */
function marginOf(
  // biome-ignore lint/suspicious/noExplicitAny: props were resolved against this def's own PropDefs
  def: ModifierDef<any>,
  props: Record<string, unknown>,
  cap: number,
): number {
  const fn = def.margin;
  if (!fn) return 0;
  const m: unknown = withSandbox(() => fn(deepFreeze(structuredClone(props))));
  if (typeof m !== "number" || Number.isNaN(m) || m <= 0) return 0;
  return Math.min(cap, Math.ceil(m));
}

/** Runs a modifier like a draw: guarded context, sandbox, no Promise. */
function runApply(
  // biome-ignore lint/suspicious/noExplicitAny: props were resolved against this def's own PropDefs
  def: ModifierDef<any>,
  props: Record<string, unknown>,
  src: CanvasImageSource,
  target: Env,
): void {
  const frozen = deepFreeze(structuredClone(props));
  const size = Object.freeze({ width: target.list.width, height: target.list.height });
  const ret: unknown = withSandbox(() => def.apply(target.guarded, src, frozen, size));
  rejectThenable(ret, def.type);
}

/**
 * A clip with modifiers: drawn (with its transform) into layer 0, then each modifier draws the
 * layer so far onto the next one, in list order (the first is innermost), the last onto the
 * frame. Two layers take turns, so a stack of any length needs two. Layers are the frame plus
 * the stack's summed margin on every side, so parts of the clip just outside the frame still
 * feed a blur or a shadow at the frame's edges: the clip is drawn shifted in by the margin, and
 * the last layer lands on the frame shifted back.
 */
function drawWithModifiers(item: DrawItem, env: Env): void {
  const mods = (item.modifiers ?? []).flatMap((m) => {
    const def = env.modifiers.get(m.type);
    return def ? [{ def, props: m.props }] : [];
  });
  if (mods.length === 0) {
    applyTransform(env.real, item.transform);
    drawNamed(item.component, item.props, item, env);
    return;
  }
  const { layers, list } = env;
  if (!layers) throw new NoLayersError();
  // Capped at one frame: content farther than that from the frame cannot usefully reach it
  // through these effects, and an unbounded margin (a keyframed shadow offset of 100000, a
  // custom modifier's Infinity) would make layers too large to allocate.
  const cap = Math.max(list.width, list.height);
  const margin = Math.min(
    cap,
    mods.reduce((sum, { def, props }) => sum + marginOf(def, props, cap), 0),
  );
  const w = list.width + 2 * margin;
  const h = list.height + 2 * margin;
  // Slot 1 only when the stack has more than one modifier.
  const taken = (mods.length > 1 ? [0, 1] : [0]).map((slot) => layers.layer(slot, w, h));
  const envs = taken.map((l) => layerEnv(env, l.ctx));
  const first = envs[0] as Env;
  onLayer(first, taken[0] as PooledLayer, () => {
    if (margin > 0) first.real.translate(margin, margin);
    applyTransform(first.real, item.transform);
    drawNamed(item.component, item.props, item, first);
  });
  let cur = 0;
  mods.forEach(({ def, props }, i) => {
    const src = (taken[cur] as PooledLayer).canvas;
    if (i === mods.length - 1) {
      scoped(env, () => {
        if (margin > 0) env.real.translate(-margin, -margin);
        runApply(def, props, src, env);
      });
      return;
    }
    const next = 1 - cur;
    const target = envs[next] as Env;
    onLayer(target, taken[next] as PooledLayer, () => runApply(def, props, src, target));
    cur = next;
  });
}

/** Draws a resolved frame. A failing clip draws a placeholder and is reported; the frame survives. */
export function renderFrame(
  list: DrawList,
  ctx: OffscreenCanvasRenderingContext2D,
  components: ComponentRegistry,
  assets: RenderAssets,
  options: RenderOptions = {},
): { errors: ClipError[] } {
  const { skip = new Set(), modifiers = BUILTIN_MODIFIERS, layers } = options;
  const errors: ClipError[] = [];
  const counter = { depth: 0, floor: 0 };
  const env: Env = {
    real: ctx,
    guarded: guardCtx(ctx, counter),
    counter,
    list,
    components,
    modifiers,
    layers,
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
        const before = impureHits();
        drawWithModifiers(item, env);
        const swallowed = lastImpureError();
        if (impureHits() !== before && swallowed) throw swallowed;
      });
    } catch (e) {
      const failure: ClipError = {
        clipId: item.clipId,
        component: item.component,
        frame: list.frame,
        kind: classify(e),
        message: say``,
        said: { form: "non-printable" },
      };
      failure.said = failureSaid(e, failure.kind);
      failure.message = clipErrorText(failure.said);
      try {
        const location = options.locateError?.(e);
        if (location) failure.location = location;
      } catch {
        // A broken locator must never hide the draw failure or prevent its placeholder.
      }
      errors.push(failure);
      placeholder(env, item);
    }
  }
  return { errors };
}
