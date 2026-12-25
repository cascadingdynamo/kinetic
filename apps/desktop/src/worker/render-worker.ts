/**
 * Render worker: the only place AI-written component code runs. It has no Node, and the host page's
 * CSP + session filter give it no network. One worker serves one job; the host page terminates it
 * when the job ends, when the watchdog fires, or when the job is cancelled. The UI window runs its
 * own instance for the preview (ui/preview/worker-client.ts), drawing with the same drawFrame.
 */
import {
  BUILTIN_MODIFIERS,
  boundsEnv,
  type ClipError,
  type ClipSaid,
  type ComponentRegistry,
  clipBounds,
  createLayerPool,
  EASING_NAMES,
  ease,
  jsonBytes,
  type LayerPool,
  p,
  type RenderAssets,
  renderFrame,
  resolveFrame,
  withSandbox,
} from "@kinetic/engine";
import { type Project, validateProject } from "@kinetic/project";
import { type ChangedBox, changedBox } from "../shared/picture-motion.js";
import { componentsOf, defineComponentInBundle, loadFailed, messageOf } from "./component-load.js";
import { type ComponentInfo, describeComponents } from "./describe-components.js";
import type {
  ClipBoundsMap,
  ClipGeometry,
  DiagMessage,
  DrawCost,
  FromWorker,
  LoadAsset,
  ToWorker,
  WorkerClipError,
  WorkerProblem,
} from "./protocol.js";
import { MAX_ERROR_BYTES } from "./protocol.js";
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

/** What the worker made of a load's asset files. */
interface Files {
  assets: RenderAssets;
  /** The decoded pictures in `assets`, by their bytes' `contentHash`: the next load uses them again. */
  pictures: Map<string, ImageBitmap>;
  /** The registered fonts in `assets`: the same. */
  faces: Map<string, FontFace>;
  /** The files it couldn't read, but for their place: each project has its own. */
  failed: Omit<Extract<WorkerProblem, { form: "asset-failed" }>, "index">[];
}
interface Loaded extends Files {
  locateError: ReturnType<typeof renderLocator>;
  project: Project;
  components: ComponentRegistry;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  /** Offscreen layers for clips with modifiers, kept for the whole job. */
  layers: LayerPool;
}
let loaded: Loaded | undefined;
/** What the last `load` brought, for the edits after it: importing the code again would keep it twice,
    as a worker never gives a module back. `files`: their bytes only until they are read. `untold`: once
    the components' props were told, what was wrong with that. */
let brought:
  | {
      code: ReturnType<typeof loadComponents>;
      files: LoadAsset[] | Files;
      untold?: WorkerProblem[];
    }
  | undefined;
// A failed reload keeps drawing the last valid project, whose handles cannot edit the new one.
let current = false;

async function loadComponents(code: string) {
  const problems: WorkerProblem[] = [];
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
    problems.push(loadFailed(e));
    mod = {};
  } finally {
    URL.revokeObjectURL(url);
    post({ type: "loading" });
  }
  return { ...componentsOf(mod, problems), locateError, problems };
}

async function loadAssets(assets: LoadAsset[]): Promise<Files> {
  const images = new Map<string, ImageBitmap>();
  const pictures: Files["pictures"] = new Map();
  const faces: Files["faces"] = new Map();
  const failed: Files["failed"] = [];
  const fonts = new Map<string, string>();
  const fail = (a: LoadAsset, what: "a font" | "an image", e: unknown) =>
    failed.push({ form: "asset-failed", id: a.id, as: what, thrown: messageOf(e) });
  for (const a of assets) {
    if (a.kind === "font") {
      // Register AND await before any draw uses the family: the worker looks up a family once for
      // each size and keeps what it found, the fallback font or one that was replaced since. So the
      // family is the bytes' own, not the asset's. A failed font is never registered.
      let face = faces.get(a.contentHash) ?? loaded?.faces.get(a.contentHash);
      if (!face) {
        face = new FontFace(`kinetic-font-${a.contentHash}`, a.bytes.slice().buffer);
        try {
          scope.fonts.add(face);
          await face.load();
        } catch (e) {
          scope.fonts.delete(face);
          fail(a, "a font", e);
          continue;
        }
      }
      faces.set(a.contentHash, face);
      fonts.set(a.id, face.family);
    } else if (a.kind === "image") {
      try {
        let picture = pictures.get(a.contentHash) ?? loaded?.pictures.get(a.contentHash);
        // component code may have given the picture away: then it has no size
        if (!picture?.width) {
          picture = await createImageBitmap(new Blob([a.bytes]));
          picture.close = () => {}; // for component code: every later draw needs the picture
        }
        pictures.set(a.contentHash, picture);
        images.set(a.id, picture);
      } catch (e) {
        fail(a, "an image", e);
      }
    }
  }
  return { assets: { images, fonts }, pictures, faces, failed };
}

/** What a project of this size is drawn on: the last one's, as long as the code that drew there is the
    same. One lost with the GPU process may come back only later. */
function surface(
  components: ComponentRegistry,
  { width, height }: { width: number; height: number },
  readsPixels = false,
): Pick<Loaded, "canvas" | "ctx" | "layers"> {
  if (
    loaded?.components === components &&
    loaded.canvas.width === width &&
    loaded.canvas.height === height &&
    !loaded.ctx.isContextLost()
  )
    return loaded;
  const canvas = new OffscreenCanvas(width, height);
  // only then: a canvas read often is kept in memory, drawn without the GPU
  const ctx = canvas.getContext("2d", readsPixels ? { willReadFrequently: true } : undefined);
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  return { canvas, ctx, layers: createLayerPool(newLayer) };
}

async function load(m: Extract<ToWorker, { type: "load" | "project" }>): Promise<void> {
  current = false;
  if (m.type === "load") brought = { code: loadComponents(m.componentCode), files: m.assets };
  if (!brought) throw new Error("An edit came before the project's code and assets");
  const { components, locateError, sources, problems: found } = await brought.code;
  const problems = [...found];
  let v: ReturnType<typeof validateProject>;
  try {
    v = validateProject(m.project, components, BUILTIN_MODIFIERS);
  } catch (e) {
    // A component that slipped past the checks above must not crash the job.
    v = { project: null, problems: [] };
    problems.push({ form: "validation-failed", thrown: messageOf(e) });
  }
  if (v.project) {
    const reads = m.type === "load" && m.readsPixels;
    const { canvas, ctx, layers } = surface(components, v.project.settings, reads);
    if (Array.isArray(brought.files)) brought.files = await loadAssets(brought.files);
    const { files } = brought;
    const declared = (m.project as { assets?: { id?: unknown }[] } | null)?.assets ?? [];
    for (const failed of files.failed)
      problems.push({ ...failed, index: declared.findIndex((a) => a?.id === failed.id) });
    const before = loaded;
    loaded = { ...files, project: v.project, locateError, components, canvas, ctx, layers };
    current = true;
    // only now does nothing draw the replaced and removed ones any more
    for (const [hash, picture] of before?.pictures ?? [])
      if (files.pictures.get(hash) !== picture) ImageBitmap.prototype.close.call(picture);
    for (const [hash, face] of before?.faces ?? [])
      if (!files.faces.has(hash)) scope.fonts.delete(face);
  }
  let info: Record<string, ComponentInfo> | undefined;
  if (!brought.untold) {
    info = {};
    brought.untold = [];
    try {
      info = describeComponents(components, sources);
    } catch (e) {
      brought.untold.push({ form: "describe-failed", thrown: messageOf(e) });
    }
  }
  problems.push(...brought.untold);
  post({ type: "loaded", problems, ...(info ? { components: info } : {}) });
}

function newLayer(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  return { canvas, ctx };
}

interface Skip {
  ids: ReadonlySet<string>;
}

/** A long exception still gets its placeholder. Keep whole code points and count JSON escapes. */
function errorFacts(said: ClipSaid = { form: "non-printable" }): ClipSaid {
  if (jsonBytes(said, MAX_ERROR_BYTES) <= MAX_ERROR_BYTES) return said;
  if (said.form !== "threw") return { form: "non-printable" };
  let left = MAX_ERROR_BYTES - jsonBytes({ form: "threw", text: "…" }, MAX_ERROR_BYTES);
  let text = "";
  for (const ch of said.text) {
    left -= jsonBytes(ch, MAX_ERROR_BYTES) - 2; // omit the two surrounding quotes
    if (left < 0) break;
    text += ch;
  }
  return { form: "threw", text: `${text}…` };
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
): WorkerClipError[] {
  const started = performance.now();
  const skip = s.ids;
  const list = resolveFrame(l.project, l.components, frame, BUILTIN_MODIFIERS);
  l.ctx.reset();
  const opts = { locateError: l.locateError, skip, modifiers: BUILTIN_MODIFIERS, layers: l.layers };
  const errors: WorkerClipError[] = [];
  const facts = (e: ClipError): WorkerClipError => {
    const { message: _words, said, ...rest } = e;
    return { ...rest, said: errorFacts(said) };
  };
  errors.push(
    ...renderFrame({ ...list, items: [] }, l.ctx, l.components, l.assets, opts).errors.map(facts),
  );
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
        said: { form: "disabled" },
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
    errors.push(...r.errors.map(facts));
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

function requireLoaded(): Loaded {
  if (!loaded) throw new Error("The project has errors and cannot be rendered");
  return loaded;
}

async function render(frame: number, skip: Skip): Promise<void> {
  const l = requireLoaded();
  const bounds: ClipBoundsMap = {};
  const clipErrors = drawFrame(l, frame, skip, bounds);
  const blob = await l.canvas.convertToBlob({ type: "image/png" });
  const png = new Uint8Array(await blob.arrayBuffer());
  post({ type: "frame", frame, png, clipErrors, bounds }, [png.buffer]);
}

/** Preview or export frame: the same drawFrame as render/export, handed over as the canvas's own bitmap. */
function bitmap(frame: number, skip: Skip, measure = true): void {
  const l = requireLoaded();
  const clips: ClipGeometry[] = [];
  const clipErrors = drawFrame(l, frame, skip, current && measure ? clips : undefined);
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

/** Clip errors come from running the clip's code, so no frame's pixels are read but with `motion`.
    But only a read tells that the canvas is larger than one can be: the first frame is made a
    picture, as `render` does. */
async function check(first: number, last: number, skip: Skip, motion = false): Promise<void> {
  const l = requireLoaded();
  const { width, height } = l.project.settings;
  let before: Uint8ClampedArray | undefined;
  for (let frame = first; frame <= last; frame++) {
    // the boxes aren't used, but a bounds() that never ends is an error as well
    const cost: DrawCost = { ms: 0, clips: [] };
    const clipErrors = drawFrame(l, frame, skip, {}, cost);
    if (cost.ms <= 1000 / l.project.settings.fps) cost.clips = [];
    if (frame === first) await l.canvas.convertToBlob({ type: "image/png" });
    await nextTurn();
    if (frame - first < WARM_UP_FRAMES) cost.warmUp = true;
    let moved: { moved?: ChangedBox | null } = {};
    if (motion) {
      const now = l.ctx.getImageData(0, 0, width, height).data;
      if (before) moved = { moved: changedBox(before, now, width, height) };
      before = now;
    }
    post({ type: "checked", frame, clipErrors, cost, ...moved });
  }
}

let queue: Promise<void> = Promise.resolve();
scope.addEventListener("message", (e) => {
  const m = (e as MessageEvent<ToWorker>).data;
  queue = queue.then(async () => {
    try {
      if (m.type === "load" || m.type === "project") await load(m);
      else if (m.type === "render") await render(m.frame, { ids: new Set(m.skip) });
      else if (m.type === "bitmap") bitmap(m.frame, { ids: new Set(m.skip) }, m.measure);
      else if (m.type === "check")
        await check(m.first, m.last, { ids: new Set(m.skip) }, m.motion === true);
    } catch (err) {
      post({
        type: "fatal",
        message: messageOf(err),
      });
    }
  });
});
