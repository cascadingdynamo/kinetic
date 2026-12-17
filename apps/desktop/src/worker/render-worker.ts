/**
 * Render worker: the only place AI-written component code runs. It has no Node, and the host page's
 * CSP + session filter give it no network. One worker serves one job; the host page terminates it
 * when the job ends, when the watchdog fires, or when the job is cancelled. The UI window runs its
 * own instance for the preview (ui/preview/worker-client.ts), drawing with the same drawFrame.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  boundsEnv,
  type ClipError,
  type ComponentDef,
  type ComponentRegistry,
  clipBounds,
  createLayerPool,
  defineComponent,
  EASING_NAMES,
  ease,
  type LayerPool,
  p,
  projectLength,
  propProblem,
  quoted,
  type RenderAssets,
  renderFrame,
  resolveFrame,
  withSandbox,
} from "@kinetic/engine";
import { type Problem, type Project, validateProject } from "@kinetic/project";
import { type ComponentInfo, describeComponents } from "./describe-components.js";
import { WebCodecsMp4Encoder } from "./encoder.js";
import { fontFamily } from "./font-family.js";
import {
  type ClipBoundsMap,
  type ClipGeometry,
  type DiagMessage,
  type DrawCost,
  disabledMessage,
  type FromWorker,
  type LoadAsset,
  type ToWorker,
} from "./protocol.js";
import { renderLocator } from "./render-location.js";

interface WorkerScope {
  postMessage(m: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: string, fn: (e: Event) => void): void;
  fonts: FontFaceSet;
}
const scope = self as unknown as WorkerScope;
const post = (m: FromWorker, transfer: Transferable[] = []) => scope.postMessage(m, transfer);
const diag = (msg: DiagMessage) => post({ type: "diag", msg });

scope.addEventListener("error", (e) => {
  const ev = e as ErrorEvent;
  ev.preventDefault();
  const err = ev.error as unknown;
  diag({
    type: "crash",
    payload: {
      kind: "worker-error",
      proc: "worker",
      message: String(ev.message || err),
      ...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
    },
  });
});
scope.addEventListener("unhandledrejection", (e) => {
  const ev = e as PromiseRejectionEvent;
  ev.preventDefault();
  const r = ev.reason as unknown;
  diag({
    type: "crash",
    payload: {
      kind: "rejection",
      proc: "worker",
      message: r instanceof Error ? r.message : String(r),
      ...(r instanceof Error && r.stack ? { stack: r.stack } : {}),
    },
  });
});

/** What the bundle's defineComponent returns for a definition it rejects (see loadComponents). */
interface InvalidComponent {
  invalidComponent: { name: string; message: string };
}

function isInvalidComponent(v: unknown): v is InvalidComponent {
  return typeof (v as Partial<InvalidComponent> | null)?.invalidComponent?.message === "string";
}

/**
 * defineComponent for component bundles: a rejected definition (bad name, a prop that is not
 * p.*()) must not stop the whole bundle from loading, so it becomes a marker that loadComponents
 * reports as a problem, and only that component is left out.
 */
function defineComponentInBundle(def: Parameters<typeof defineComponent>[0]): unknown {
  try {
    return defineComponent(def);
  } catch (e) {
    const name = typeof def?.name === "string" ? def.name : "?";
    return { invalidComponent: { name, message: messageOf(e) } } satisfies InvalidComponent;
  }
}

/** The `kinetic` module that component bundles import. */
Object.defineProperty(globalThis, "__KINETIC__", {
  value: Object.freeze({
    defineComponent: defineComponentInBundle,
    p,
    ease,
    EASING_NAMES,
    loading: (file: string) => post({ type: "loading", file }),
  }),
  writable: false,
  configurable: false,
});

interface Loaded {
  locateError: ReturnType<typeof renderLocator>;
  project: Project;
  components: ComponentRegistry;
  assets: RenderAssets;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  /** Offscreen layers for clips with modifiers, kept for the whole job. */
  layers: LayerPool;
}
let loaded: Loaded | undefined;
// A failed reload keeps drawing the last valid project, whose handles cannot edit the new one.
let current = false;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Why `v` is not a usable component (re-checked: the export may not come from defineComponent). */
function componentProblem(v: unknown): string | undefined {
  const o = v as { name?: unknown; draw?: unknown; props?: unknown; bounds?: unknown } | null;
  if (
    typeof o?.name !== "string" ||
    typeof o.draw !== "function" ||
    typeof o.props !== "object" ||
    o.props === null
  ) {
    return "A component file's default export is not a defineComponent(...) result";
  }
  if (o.bounds !== undefined && typeof o.bounds !== "function") {
    return `Component ${quoted(o.name)}: bounds must be a function`;
  }
  for (const [key, pd] of Object.entries(o.props)) {
    const why = propProblem(key, pd);
    if (why) return `Component ${quoted(o.name)}: ${why}`;
  }
  return undefined;
}

async function loadComponents(code: string, problems: Problem[]) {
  // biome-ignore lint/suspicious/noExplicitAny: registry holds components of heterogeneous prop types
  const registry = new Map<string, ComponentDef<any>>(BUILTIN_COMPONENTS);
  const sources = new Map<string, string>();
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const locateError = renderLocator(code, url);
  let mod: { default?: unknown; files?: unknown };
  try {
    // Only the synchronous start of evaluation is inside the sandbox; module code that runs after
    // an await (top-level await, imports) is contained by the CSP and the session filter instead.
    mod = await withSandbox(
      () => import(/* @vite-ignore */ url) as Promise<{ default?: unknown; files?: unknown }>,
    );
  } catch (e) {
    problems.push({
      severity: "error",
      code: "component-build",
      message: `Component code failed to load: ${quoted(messageOf(e))}`,
      path: [],
    });
    return { components: registry, locateError, sources };
  } finally {
    URL.revokeObjectURL(url);
    post({ type: "loading" });
  }
  const defs = Array.isArray(mod.default) ? (mod.default as unknown[]) : [];
  const files = Array.isArray(mod.files) ? (mod.files as unknown[]) : [];
  for (const [i, exported] of defs.entries()) {
    const file = typeof files[i] === "string" ? { file: files[i] as string } : {};
    const why = isInvalidComponent(exported)
      ? exported.invalidComponent.message
      : componentProblem(exported);
    if (why !== undefined) {
      problems.push({
        severity: "error",
        code: "component-build",
        message: `${why}; the component was left out, its clips draw placeholders`,
        path: [],
        ...file,
      });
      continue;
    }
    const def = exported as ComponentDef<unknown>;
    const previous = sources.get(def.name);
    if (previous || BUILTIN_COMPONENTS.has(def.name)) {
      problems.push({
        severity: "warning",
        code: "component-build",
        message: previous
          ? `Component ${quoted(def.name)} replaces the export from ${previous}. Rename one component to use both.`
          : `Project component ${quoted(def.name)} replaces the built-in component of the same name`,
        ...file,
        path: [],
      });
    }
    registry.set(def.name, def);
    if (file.file) sources.set(def.name, file.file);
    else sources.delete(def.name);
  }
  return { components: registry, locateError, sources };
}

async function loadAssets(
  assets: LoadAsset[],
  json: unknown,
  problems: Problem[],
): Promise<RenderAssets> {
  const images = new Map<string, ImageBitmap>();
  const fonts = new Map<string, string>();
  const declared = (json as { assets?: { id?: unknown }[] } | null)?.assets ?? [];
  const indexOf = (id: string) => declared.findIndex((a) => a?.id === id);
  const fail = (a: LoadAsset, what: string, e: unknown) =>
    problems.push({
      severity: "error",
      code: "missing-asset-file",
      message: `Asset ${quoted(a.id)} could not be loaded as ${what}: ${quoted(messageOf(e))}`,
      path: ["assets", indexOf(a.id), "path"],
    });
  for (const a of assets) {
    if (a.kind === "font") {
      // Register AND await before any draw uses the family; a family drawn before it is loaded
      // stays on the fallback font (spike finding). A failed font is never registered.
      const face = new FontFace(fontFamily(a.id), a.bytes.slice().buffer);
      try {
        scope.fonts.add(face);
        await face.load();
        fonts.set(a.id, face.family);
      } catch (e) {
        scope.fonts.delete(face);
        fail(a, "a font", e);
      }
    } else if (a.kind === "image") {
      try {
        images.set(a.id, await createImageBitmap(new Blob([a.bytes.slice()])));
      } catch (e) {
        fail(a, "an image", e);
      }
    }
  }
  return { images, fonts };
}

async function load(m: Extract<ToWorker, { type: "load" }>): Promise<void> {
  current = false;
  const problems: Problem[] = [];
  const { components, locateError, sources } = await loadComponents(m.componentCode, problems);
  let v: ReturnType<typeof validateProject>;
  try {
    v = validateProject(m.project, components, BUILTIN_MODIFIERS);
  } catch (e) {
    // A component that slipped past the checks above must not crash the job.
    v = { project: null, problems: [] };
    problems.push({
      severity: "error",
      code: "component-build",
      message: `The project could not be validated against its components: ${quoted(messageOf(e))}`,
      path: [],
    });
  }
  problems.push(...v.problems);
  if (v.project) {
    const { width, height } = v.project.settings;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
    const assets = await loadAssets(m.assets, m.project, problems);
    loaded = {
      project: v.project,
      locateError,
      components,
      assets,
      canvas,
      ctx,
      layers: createLayerPool(newLayer),
    };
    current = true;
  }
  let info: Record<string, ComponentInfo> = {};
  try {
    info = describeComponents(components, sources);
  } catch (e) {
    problems.push({
      severity: "error",
      code: "component-build",
      message: `A component's props could not be described: ${quoted(messageOf(e))}`,
      path: [],
    });
  }
  post({ type: "loaded", problems, components: info });
}

function newLayer(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  return { canvas, ctx };
}

interface Skip {
  ids: ReadonlySet<string>;
  frameTimeoutMs: number;
  /** When a skipped clip runs again (`disabledMessage`); none: the Preview's own rule. */
  until?: string;
}

/**
 * Draws one frame. Sends `drawing` before each clip so the host's watchdog knows who froze, and
 * `drew` after the last one. Skipped clips are placeholders with a "disabled" clip error. With
 * `measurements` (Preview clips or single-frame boxes), each clip that drew without an error
 * has its bounds measured right after it, inside the same watchdog window. `cost` gets the time
 * that drawing took, without the bounds.
 */
function drawFrame(
  l: Loaded,
  frame: number,
  s: Skip,
  measurements?: ClipGeometry[] | ClipBoundsMap,
  cost?: DrawCost,
): ClipError[] {
  const started = performance.now();
  const skip = s.ids;
  const list = resolveFrame(l.project, l.components, frame, BUILTIN_MODIFIERS);
  l.ctx.reset();
  const opts = { locateError: l.locateError, skip, modifiers: BUILTIN_MODIFIERS, layers: l.layers };
  const errors = renderFrame({ ...list, items: [] }, l.ctx, l.components, l.assets, opts).errors;
  if (cost) cost.ms = performance.now() - started;
  const clear = { ...list, background: "rgba(0,0,0,0)" };
  const env = measurements ? boundsEnv(l.ctx, l.assets, list.width, list.height) : undefined;
  for (const item of list.items) {
    if (skip.has(item.clipId)) {
      errors.push({
        clipId: item.clipId,
        component: item.component,
        frame,
        kind: "timed-out",
        message: disabledMessage(s.frameTimeoutMs, s.until),
      });
    } else {
      post({ type: "drawing", clipId: item.clipId, component: item.component, frame });
    }
    const before = performance.now();
    const r = renderFrame({ ...clear, items: [item] }, l.ctx, l.components, l.assets, opts);
    if (cost) {
      const ms = performance.now() - before;
      cost.ms += ms;
      cost.clips.push([item.clipId, ms]);
    }
    errors.push(...r.errors);
    const def = l.components.get(item.component);
    if (measurements && env && def && !skip.has(item.clipId) && r.errors.length === 0) {
      const b = clipBounds(def, item.props, env);
      if (Array.isArray(measurements)) {
        measurements.push({ clipId: item.clipId, transform: item.transform, bounds: b ?? null });
      } else if (b !== undefined) measurements[item.clipId] = b;
    }
  }
  post({ type: "drew", frame });
  return errors;
}

class BlockedError extends Error {}

function requireLoaded(): Loaded {
  if (!loaded) throw new BlockedError("The project has errors and cannot be rendered");
  return loaded;
}

async function render(frame: number, skip: Skip): Promise<void> {
  const l = requireLoaded();
  const bounds: ClipBoundsMap = {};
  const clipErrors = drawFrame(l, frame, skip, bounds);
  const blob = await l.canvas.convertToBlob({ type: "image/png" });
  const png = new Uint8Array(await blob.arrayBuffer());
  post({ type: "frame", png, clipErrors, bounds }, [png.buffer]);
}

/** Preview frame: the same drawFrame as render/export, handed over as the canvas's own bitmap. */
function bitmap(frame: number, skip: Skip): void {
  const l = requireLoaded();
  const clips: ClipGeometry[] = [];
  const clipErrors = drawFrame(l, frame, skip, current ? clips : undefined);
  const bmp = l.canvas.transferToImageBitmap();
  post({ type: "bitmap", frame, bitmap: bmp, clipErrors, clips }, [bmp]);
}

const { port1, port2 } = new MessageChannel();
/** Ends this turn of the event loop, so that what a draw left behind (a rejected promise) is heard.
    Not a timer: browsers hold nested ones back for 4 ms. */
const nextTurn = () =>
  new Promise<void>((resolve) => {
    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });

/** The first frames a worker draws say little about the others: its code isn't compiled for speed yet, and
    components fill their caches. */
const WARM_UP_FRAMES = 10;

/** Clip errors come from running the clip's code, so no frame's pixels are read. But only a read
    tells that the canvas is larger than one can be: the first frame is made a picture, as `render` does. */
async function check(first: number, last: number, skip: Skip): Promise<void> {
  const l = requireLoaded();
  for (let frame = first; frame <= last; frame++) {
    // the boxes aren't used, but a bounds() that never ends is an error as well
    const cost: DrawCost = { ms: 0, clips: [] };
    const clipErrors = drawFrame(l, frame, skip, {}, cost);
    if (cost.ms <= 1000 / l.project.settings.fps) cost.clips = [];
    if (frame === first) await l.canvas.convertToBlob({ type: "image/png" });
    await nextTurn();
    if (frame - first < WARM_UP_FRAMES) cost.warmUp = true;
    post({ type: "checked", frame, clipErrors, cost });
  }
}

async function exportMp4(skip: Skip): Promise<void> {
  const l = requireLoaded();
  const { width, height, fps } = l.project.settings;
  const length = projectLength(l.project);
  const encoder = new WebCodecsMp4Encoder();
  const seen = new Set<string>();
  const clipErrors: ClipError[] = [];
  try {
    await encoder.start({ width, height, fps });
    for (let f = 0; f < length; f++) {
      for (const e of drawFrame(l, f, skip)) {
        // one entry per clip and problem, at the first frame it happened
        const key = `${e.clipId}\u0000${e.kind}\u0000${e.message}`;
        if (!seen.has(key)) {
          seen.add(key);
          clipErrors.push(e);
        }
      }
      await encoder.addFrame(l.canvas, f);
      post({ type: "progress", done: f + 1, total: length });
    }
    const mp4 = await encoder.finish();
    post({ type: "done", mp4, clipErrors }, [mp4.buffer as ArrayBuffer]);
  } catch (e) {
    await encoder.cancel().catch(() => {});
    throw e;
  }
}

/** The render host's rule for its skips (`skipsFor` in `main/render-host.ts`). */
const until = "its code or project.json changes";

let queue: Promise<void> = Promise.resolve();
scope.addEventListener("message", (e) => {
  const m = (e as MessageEvent<ToWorker>).data;
  queue = queue.then(async () => {
    try {
      if (m.type === "load") await load(m);
      else if (m.type === "render")
        await render(m.frame, { ids: new Set(m.skip), frameTimeoutMs: m.frameTimeoutMs, until });
      else if (m.type === "bitmap")
        bitmap(m.frame, { ids: new Set(m.skip), frameTimeoutMs: m.frameTimeoutMs });
      else if (m.type === "export")
        await exportMp4({ ids: new Set(m.skip), frameTimeoutMs: m.frameTimeoutMs, until });
      else if (m.type === "check")
        await check(m.first, m.last, {
          ids: new Set(m.skip),
          frameTimeoutMs: m.frameTimeoutMs,
          until,
        });
    } catch (err) {
      post({
        type: "fatal",
        message: messageOf(err),
        ...(err instanceof BlockedError ? { blocked: true } : {}),
      });
    }
  });
});
