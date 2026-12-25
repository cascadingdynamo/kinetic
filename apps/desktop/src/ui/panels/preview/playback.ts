/**
 * The preview engine: one per app, outside React, so a panel remount (every layout change
 * rebuilds the dock) never loses the worker, the playing state or the frame. It owns the
 * PreviewWorker, the requestAnimationFrame playback loop and the frame pump; the Preview panel
 * only lends it a canvas to draw into. Everything the user sees (frame, playing, speed, loop,
 * dropping) lives in the store; this module keeps only the clock anchor and what is on screen.
 *
 * The pump keeps at most one frame request in flight: when it answers, it asks for whatever frame
 * the store is on by then. While playing, the rAF loop moves the store's frame with the clock
 * (`nextFrame`) and the pump follows as fast as the worker can draw. A frame is late when the
 * clock moved more than one step while it was being drawn (`isDropping` on the clock's unwrapped
 * position, so a loop wrap is not a drop; a new anchor such as a seek skips the check).
 *
 * The clock is what is heard while there is sound at 1x, else the computer's
 * (`ui/preview/sound/player.ts`).
 *
 * The worker draws the project as the Timeline's solo leaves it (`soloView`, #55): soloed
 * tracks are this computer's view, so only the Preview has them; an export reads project.json.
 */
import { type ClipError, clipErrorText } from "@kinetic/engine";
import { useSyncExternalStore } from "react";
import { componentFiles, publishedTable } from "../../../shared/component-table.js";
import { retryTarget } from "../../../shared/render-recovery.js";
import { soloView } from "../../../shared/solo.js";
import { t } from "../../../shared/strings/index.js";
import { type ComponentInfo, componentsBuilt } from "../../../worker/describe-components.js";
import type { ClipGeometry, LoadPayload } from "../../../worker/protocol.js";
import {
  awaitedAssets,
  gestureInProgress,
  subscribeGesture,
  subscribeHistory,
} from "../../history.js";
import { layout } from "../../layout/index.js";
import { notifyAll } from "../../listeners.js";
import { keepFocusAcross } from "../../look/kit/focus-modality.js";
import { mainDocument } from "../../look/kit/host-window.js";
import { pageComponentFiles, pageComponents, setPageComponents } from "../../page-components.js";
import type { Played } from "../../preview/sound/played.js";
import { createPreviewSound } from "../../preview/sound/preview-sound.js";
import { isSuperseded, PreviewWorker } from "../../preview/worker-client.js";
import { subscribeSettings } from "../../settings/registry.js";
import { soloTracks } from "../../solo.js";
import { playStartFrame, type StoreState, useStore } from "../../store.js";
import { activeRange, type PlayRange } from "../play-range.js";
import { isDropping, nextFrame, playedFrames, rawFrame } from "./clock.js";
import { onGpuBack } from "./gpu-back.js";
import { samePicture } from "./same-picture.js";

/** How long "Dropping frames" stays up after the last late frame, so it doesn't flicker. */
const DROP_HOLD_MS = 1000;

/** What the panel shows besides the picture: the preview full screen, and a drawing failure. */
export interface PreviewUiState {
  full: boolean;
  error: string | null;
  /** Keep the affected checks in place until the new picture answers. */
  retrying: ReadonlySet<string> | null;
  /** The frame that failed to draw; null when the project failed to load in the Preview. */
  errorFrame: number | null;
}

let ui: PreviewUiState = { full: false, error: null, errorFrame: null, retrying: null };
const uiListeners = new Set<() => void>();
function setUi(next: Partial<PreviewUiState>): void {
  const merged = { ...ui, ...next };
  if (merged.full === ui.full && merged.error === ui.error && merged.retrying === ui.retrying)
    return;
  ui = merged;
  layout.setCovering(ui.full ? "preview" : null);
  for (const l of uiListeners) l();
}
export function getPreviewUi(): PreviewUiState {
  return ui;
}
export function usePreviewUi(): PreviewUiState {
  return useSyncExternalStore((l) => {
    uiListeners.add(l);
    return () => uiListeners.delete(l);
  }, getPreviewUi);
}

// ---- the engine ----

let worker: PreviewWorker | undefined;
let loaded: LoadPayload | undefined;
/** A palette retry releases the Preview watchdog only when main confirms the same request. */
let retryAll: number | undefined;
/** What the worker should draw for `loaded`: the same, or its solo view (`drawnOf`). */
let drawn: LoadPayload | undefined;
let canvas: { element: HTMLCanvasElement; ctx: ImageBitmapRenderingContext } | undefined;
/** A gesture frame may still show intermediate pixels until this same gesture ends. */
let inFlight: "gesture" | "frame" | "before-retry" | null = null;
let loadPending = false;
/** A loss `redrawPreview` leaves alone: the next frame asked for needs a load first. */
let lost = false;
/** The frame on the canvas, or null when the canvas needs drawing (new canvas or new project). */
let shown: PreviewGeometry | null = null;
// Keep equivalent grips hittable while the worker redraws the reloaded view (#364).
let shownView: LoadPayload | undefined;

export type { ClipGeometry };
export interface PreviewGeometry {
  frame: number;
  /** In paint order, with the exact transforms the worker drew. */
  clips: readonly ClipGeometry[];
}

const geometryListeners = new Set<() => void>();
function setShown(next: PreviewGeometry | null): void {
  if (shown === next) return;
  shown = next;
  shownView = next ? drawn : undefined;
  notifyAll(geometryListeners, "preview geometry");
}
function subscribeGeometry(l: () => void): () => void {
  geometryListeners.add(l);
  return () => geometryListeners.delete(l);
}
export function getPreviewGeometry(): PreviewGeometry | null {
  return shown;
}
export function usePreviewGeometry(): PreviewGeometry | null {
  return useSyncExternalStore(subscribeGeometry, getPreviewGeometry);
}

/**
 * The frame whose request last failed: it is not asked for again until the project changes, but
 * any other frame is (one bad frame never stops playback).
 */
let failedFrame: number | null = null;
/** The frame that was last redrawn by itself (`redrawPreview`), until another one, a changed
    project or a new canvas is drawn. */
let redrawn: number | null = null;
/** The frame that waits for a file on its way (`lacksAwaited`): the last picture stays meanwhile. */
let waiting: { view: LoadPayload; frame: number } | null = null;
let raf = 0;
/** Where playback started counting; `gen` changes at every new anchor (play, seek, speed, loop, range). */
let anchor = { frame: 0, gen: 0, range: null as PlayRange | null };
/** The project's sound, and with it the time since the anchor: `sound.player.elapsed()`. */
export const sound = createPreviewSound();
/** The frame the clock itself last set, to tell it apart from a seek while playing. */
let clockFrame: number | null = null;
/** Playback pauses because its last frame has come: that frame's sound is still heard. */
let ending = false;
let lastDropMs = Number.NEGATIVE_INFINITY;
let running = false;
/** Whether entering preview full screen also made the window full screen (undone on exit). */
let madeWindowFull = false;

const store = () => useStore.getState();

let soloCache: { load: LoadPayload; solo: readonly string[]; view: LoadPayload } | undefined;
/** `load` as the Preview draws it, with the soloed tracks (`soloView`): the same object while
    neither changes, and `load` itself when solo changes nothing. */
function drawnOf(load: LoadPayload): LoadPayload {
  const solo = soloTracks();
  if (soloCache?.load === load && soloCache.solo === solo) return soloCache.view;
  const project = soloView(load.project, solo);
  const view = project === load.project ? load : { ...load, project };
  soloCache = { load, solo, view };
  return view;
}

/**
 * Lends the engine the panel's canvas (a `bitmaprenderer` canvas). It is drawn at once with the
 * current frame. Returns a function that takes it back.
 */
export function attachCanvas(c: HTMLCanvasElement): () => void {
  const ctx = c.getContext("bitmaprenderer");
  canvas = ctx ? { element: c, ctx } : undefined;
  redrawn = null; // drawn now because it is asked for, not by itself
  setShown(null);
  pump();
  return () => {
    if (canvas?.element !== c) return;
    canvas = undefined;
    setShown(null);
  };
}

/** Loads everything and draws the current frame again: the canvas lost it, and components their own
    canvases (gpu-back.ts). The grips stay meanwhile. With the Preview closed it only loads.
    Only once for a frame, however late the next loss comes: the load or the drawing may be what
    ends the GPU process, and would again. */
function redrawPreview(): void {
  worker?.forget();
  const { frame } = store().playback;
  lost = frame === redrawn;
  if (lost) return;
  loadPending = true;
  redrawn = frame;
  if (inFlight) inFlight = "before-retry"; // it may have been drawn before the loss
  failedFrame = null;
  shownView = undefined;
  pump();
}

/** Starts the engine (once); returns a function that stops it and stops the worker. */
export function startPlayback(): () => void {
  if (running) return () => {};
  running = true;
  const off = useStore.subscribe(sync);
  // for the app's life: a loss counts with the Preview closed too, a new canvas is none
  const offGpu = onGpuBack(mainDocument(), redrawPreview);
  const offGesture = subscribeGesture(() => {
    if (inFlight === "gesture") inFlight = "frame";
  });
  // a change the disk refused brings no files: what waited for them is drawn as it is
  const offHistory = subscribeHistory(pump);
  // Solo and the play range can change without a store update.
  const offSettings = subscribeSettings(() => sync(store(), store()));
  sync(store(), { ...store(), project: null, playback: { ...store().playback, playing: false } });
  return () => {
    off();
    offGpu();
    offSettings();
    offGesture();
    offHistory();
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
    sound.close();
    worker?.dispose();
    worker = undefined;
    loaded = undefined;
    retryAll = undefined;
    drawn = undefined;
    loadPending = false;
    lost = false;
    inFlight = null;
    setShown(null);
    clockFrame = null;
    failedFrame = null;
    redrawn = null;
    waiting = null;
    if (ui.full) void setPreviewFull(false);
    setUi({ error: null, retrying: null });
  };
}

function sync(s: StoreState, prev: StoreState): void {
  const load = s.project?.load;
  const previousSolo = soloCache?.solo;
  const view = load && !load.readOnly ? drawnOf(load) : load;
  const opened = s.opens !== prev.opens;
  if (opened || load !== loaded || view !== drawn) {
    // showDocument replaces only the project. A file reload or solo change breaks the drag's
    // continuity even when the selected clip and frame number stay the same.
    if (
      inFlight === "gesture" &&
      (s.project?.dir !== prev.project?.dir ||
        load?.assets !== loaded?.assets ||
        load?.componentCode !== loaded?.componentCode ||
        previousSolo !== soloCache?.solo)
    ) {
      inFlight = "frame";
    }
    const codeChanged = loaded?.componentCode !== load?.componentCode;
    const paused = load?.recovery?.unknown === 2;
    if (
      load?.previewId !== loaded?.previewId ||
      load?.recovery?.revision !== loaded?.recovery?.revision
    ) {
      if (
        retryAll !== undefined &&
        retryAll === load?.previewId &&
        load.recovery &&
        !load.recovery.crashes.length &&
        (load.recovery.retries?.some(
          (r) => r.component === null && r.revision === load.recovery?.revision,
        ) ??
          load.recovery.unknown === 0)
      )
        worker?.retry();
      else if (worker?.disabled.size && load?.recovery && load.previewId === loaded?.previewId) {
        // Checks retries the component, including its other instances. Wait for main's
        // published release and leave unrelated watchdog stops alone.
        const held = new Set(load.recovery.crashes.map((c) => c.component));
        for (const e of prev.clipErrors)
          if (e.kind === "crashed" && !held.has(e.component)) worker.retry(e.clipId);
      }
      retryAll = undefined;
      setUi({ retrying: null });
    }
    loaded = load;
    drawn = view;
    failedFrame = null;
    redrawn = null;
    if (opened || previousSolo !== soloCache?.solo || !samePicture(prev.project, s.project))
      setShown(null);
    if (opened || !load || load.readOnly || paused) {
      // Even projects with identical component code and clip ids have separate watchdogs.
      worker?.dispose();
      worker = undefined;
      inFlight = null;
      loadPending = false;
      setUi({ error: null, retrying: null });
      if (load) clearCanvas();
      else if (ui.full) void setPreviewFull(false);
      if (paused && s.project) publishComponents(s.project.dir, null, false);
    }
    if (load && !load.readOnly && !paused) {
      if (codeChanged && ui.retrying) setUi({ retrying: null });
      worker ??= new PreviewWorker();
      loadPending = true;
    }
  }

  const p = s.playback;
  const q = prev.playback;
  // what the picture shows of the project, its solo too, is what sounds
  sound.sync(s, view?.project, q.playing && p.playing && p.speed === 1 ? played(s) : null);
  if (p.playing) {
    const range = activeRange();
    const changed = range?.in !== anchor.range?.in || range?.out !== anchor.range?.out;
    const fps = s.project?.fps !== prev.project?.fps;
    const seek = p.frame !== q.frame && p.frame !== clockFrame;
    if (!q.playing || p.speed !== q.speed || p.loop !== q.loop || changed || seek || fps) {
      // A new range or loop mode must count from the visible frame, never past wraps.
      // Outside the range, move the anchor itself back inside before counting elapsed time.
      const frame =
        range && (p.frame < range.in || p.frame > range.out)
          ? playStartFrame(p.frame, p.speed > 0 ? 1 : -1, p.loop, range, range.out)
          : p.frame;
      anchor = { frame, gen: anchor.gen + 1, range };
      sound.player.anchor(p.speed === 1 ? played(s) : null);
      clockFrame = frame;
      if (frame !== p.frame) s.setFrame(frame);
    }
  }
  if (p.playing && raf === 0) raf = requestAnimationFrame(tick);
  if (!p.playing && q.playing) {
    cancelAnimationFrame(raf);
    raf = 0;
    clockFrame = null;
    if (ending) sound.player.letOut();
    else sound.player.stop();
    if (p.dropping) store().setDropping(false);
  }
  // a jump, also while the last frame's sound is still heard; an asset's own sound goes on
  else if (!p.playing && p.frame !== q.frame && s.playingAsset === null) sound.player.stop();
  pump();
}

/** What is played from the anchor on, for the sound. */
function played(s: StoreState): Played | null {
  if (!s.project) return null;
  const range = anchor.range ? { from: anchor.range.in, to: anchor.range.out } : undefined;
  return {
    frame: anchor.frame,
    ...playedFrames(s.project.length, range),
    loop: s.playback.loop,
    fps: s.project.fps,
  };
}

/**
 * Tells main which props the open project's components declare (or null: they didn't build), for
 * the operations' component table (spec §4.1): in the app they compile only in this worker. An edit
 * leaves them as they are: then nobody is told, as every reader of the table would work again.
 */
function publishComponents(
  dir: string,
  components: Record<string, ComponentInfo> | null,
  complete: boolean,
): void {
  const table = publishedTable(components, complete);
  const files = components ? componentFiles(components) : undefined;
  // the files too: while a component doesn't build there is no table to know an edit by
  if (files && files === pageComponentFiles() && table === pageComponents()) return;
  // the page runs each change on its own copy first, with the same table (ui/history.ts), and
  // the Inspector reads its words and sections from it
  if (typeof window !== "undefined")
    window.kinetic?.project?.publishComponents(dir, components, complete);
  setPageComponents(table, files);
}

/** The clock's unwrapped position now (it keeps counting past the end while looping). */
function clockRaw(): number | null {
  const s = store();
  if (!s.playback.playing || !s.project) return null;
  return rawFrame({
    startFrame: anchor.frame,
    startMs: 0,
    nowMs: sound.player.elapsed(),
    fps: s.project.fps,
    speed: s.playback.speed,
  });
}

function tick(): void {
  raf = 0;
  const s = store();
  const project = s.project;
  if (!s.playback.playing || !project) return;
  const { frame, ended } = nextFrame({
    startFrame: anchor.frame,
    startMs: 0,
    nowMs: sound.player.elapsed(),
    fps: project.fps,
    speed: s.playback.speed,
    duration: project.length,
    loop: s.playback.loop,
    range: anchor.range ? { from: anchor.range.in, to: anchor.range.out } : undefined,
  });
  if (s.playback.dropping && performance.now() - lastDropMs > DROP_HOLD_MS) s.setDropping(false);
  raf = requestAnimationFrame(tick);
  if (frame !== s.playback.frame) {
    clockFrame = frame;
    s.setFrame(frame);
  }
  if (ended) {
    ending = true;
    store().pause();
    ending = false;
  }
}

function loadWorker(w: PreviewWorker, load: LoadPayload, view: LoadPayload): void {
  lost = false;
  const dir = store().project?.dir ?? "";
  w.load(view).then(
    // Schema, props and asset-decoding problems are found only here: into Live Checks.
    (r) => {
      if (w !== worker || loaded !== load || drawn !== view) return;
      store().setWorkerProblems(load, r.problems);
      publishComponents(dir, r.components, componentsBuilt(r.problems));
    },
    (e: unknown) => {
      if (w !== worker || loaded !== load || drawn !== view) return;
      store().settleChecks(load);
      setUi({ error: messageOf(e), errorFrame: null });
      publishComponents(dir, null, false);
    },
  );
}

function heldByMain(clip?: string | null): boolean {
  const recovery = loaded?.recovery;
  if (!recovery) return false;
  if (clip === null) return recovery.unknown === 2;
  if (clip === undefined) return recovery.unknown === 2 || recovery.crashes.length > 0;
  return store().clipErrors.some((e) => e.clipId === clip && e.kind === "crashed");
}

function previewRetry(clip?: string | null) {
  if (heldByMain(clip)) return ui.retrying ? undefined : { held: true };
  if (clip === null) return;
  const disabled = worker?.disabled;
  if (!disabled?.size) return;
  if (clip !== undefined)
    return disabled.has(clip) && !ui.retrying?.has(clip) ? { held: false } : undefined;
  // During a second timeout the skip returns before the replacement worker answers.
  if (ui.retrying && [...ui.retrying].some((id) => disabled.has(id))) return;
  if (loaded?.previewId === undefined) return { held: false };
  const timedOut = retryTarget(loaded.project, disabled);
  if (timedOut !== undefined) return { held: false, timedOut };
}

export function canRetryPreview(clip?: string | null): boolean {
  return previewRetry(clip) !== undefined;
}

/** Repaint even a paused or failed frame. The old bitmap still has the placeholder. */
export function retryPreview(clip?: string | null): boolean {
  const retry = previewRetry(clip);
  if (!retry) return false;
  const id = loaded?.previewId;
  const { held, timedOut } = retry;
  if (held || timedOut !== undefined) {
    const state = loaded?.recovery;
    if (id === undefined || (!state && timedOut === undefined)) return false;
    const ids = store()
      .clipErrors.filter((e) => e.kind === "crashed")
      .map((e) => e.clipId);
    if (clip === undefined) {
      retryAll = id;
      if (worker) ids.push(...worker.disabled);
    }
    setUi({ retrying: new Set(ids) });
    // The main process publishes a new state before we redraw. Never optimistically release a skip.
    void window.kinetic.project
      .retryRender(id, state?.revision, timedOut === undefined ? clip : { timedOut })
      .catch(() => false)
      .then((ok) => {
        if (ok || id !== loaded?.previewId || state !== loaded.recovery) return;
        retryAll = undefined;
        setUi({ retrying: null });
        store().toast(t("preview.retryFailed"), "bad");
      });
    return true;
  }
  if (!worker || clip === null) return false;
  const ids = worker.retry(clip);
  if (inFlight) inFlight = "before-retry";
  failedFrame = null;
  setShown(null);
  setUi({ retrying: new Set([...(ui.retrying ?? []), ...ids]) });
  pump();
  return true;
}

/** Whether a frame failed to draw a clip only for want of a file that is on its way. */
function lacksAwaited(errors: readonly ClipError[], awaited: readonly string[]): boolean {
  if (awaited.length === 0) return false;
  const words = new Set<string>(
    awaited.map((id) => clipErrorText({ form: "missing-asset", id, assetKind: "" })),
  );
  return errors.some((e) => e.kind === "missing-asset" && words.has(e.message));
}

/** Asks the worker for the store's frame when nothing is in flight and the canvas is behind. */
function pump(): void {
  const w = worker;
  if (!w || !loaded || !drawn) return;
  // Only the latest move needs loading when the current gesture frame finishes. Other loads
  // still reach the worker immediately, including code changes that can rescue a frozen draw.
  if (loadPending && inFlight !== "gesture") {
    loadPending = false;
    loadWorker(w, loaded, drawn);
  }
  if (inFlight || !canvas) return;
  const want = store().playback.frame;
  if ((want === shown?.frame && shownView === drawn) || want === failedFrame) return;
  if (waiting?.view === drawn && waiting.frame === want && awaitedAssets().length > 0) return;
  waiting = null;
  if (want !== redrawn) redrawn = null;
  if (lost) loadWorker(w, loaded, drawn);
  inFlight = gestureInProgress() ? "gesture" : "frame";
  const asked = { view: drawn, gen: anchor.gen, raw: clockRaw(), awaited: awaitedAssets() };
  w.frame(want).then(
    ({ bitmap, clips, clipErrors }) => {
      if (w !== worker) {
        bitmap.close();
        return;
      }
      const interim = inFlight === "gesture" && want === store().playback.frame;
      const stale = inFlight === "before-retry";
      inFlight = null;
      if (stale || asked.view !== drawn) {
        // Keep a continuous drag moving, but never expose obsolete handles or clip errors.
        if (interim && !lacksAwaited(clipErrors, asked.awaited)) present(bitmap, want, null);
        else bitmap.close();
        pump();
        return;
      }
      failedFrame = null;
      if (lacksAwaited(clipErrors, awaitedAssets())) {
        bitmap.close();
        waiting = { view: asked.view, frame: want };
        pump();
        return;
      }
      present(bitmap, want, clips);
      store().setClipErrors(clipErrors);
      setUi({ error: null, retrying: null });
      const s = store();
      const raw = clockRaw();
      if (raw !== null && asked.raw !== null && asked.gen === anchor.gen) {
        const speed = Math.abs(s.playback.speed);
        // At 2× or 4× the clock skips frames on purpose; count only frames beyond that.
        if (isDropping(raw / speed, asked.raw / speed)) {
          lastDropMs = performance.now();
          if (!s.playback.dropping) s.setDropping(true);
        }
      }
      pump();
    },
    (e: unknown) => {
      if (w !== worker) return;
      const stale = inFlight === "before-retry";
      inFlight = null;
      if (!stale && asked.view === drawn) {
        // Main can retire this document before the next reload reaches us.
        if (isSuperseded(e)) return;
        // Show it and move on: the next frame is asked for as usual.
        failedFrame = want;
        setShown(null);
        setUi({ error: messageOf(e), errorFrame: want, retrying: null });
      }
      pump();
    },
  );
}

function present(bitmap: ImageBitmap, frame: number, clips: readonly ClipGeometry[] | null): void {
  if (!canvas) {
    bitmap.close();
    return;
  }
  const { element: c, ctx } = canvas;
  if (c.width !== bitmap.width) c.width = bitmap.width;
  if (c.height !== bitmap.height) c.height = bitmap.height;
  ctx.transferFromImageBitmap(bitmap);
  bitmap.close(); // already handed to the canvas; closing frees nothing twice
  c.dataset.shown = String(frame);
  setShown(clips ? { frame, clips } : null);
}

/** Empties the picture (an earlier project's frame must not stay on screen). */
function clearCanvas(): void {
  if (!canvas) return;
  canvas.ctx.transferFromImageBitmap(null);
  delete canvas.element.dataset.shown;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---- preview full screen ----

/** Shows the preview alone, filling the screen (F), or puts it back (F again, Esc). The panel's
    body moves between the dock and the window's top layer, drawn anew, so the keyboard follows
    the control that had it. */
export async function setPreviewFull(full: boolean): Promise<void> {
  if (full === ui.full) return;
  keepFocusAcross(() => setUi({ full }));
  const win = window.kinetic?.window;
  if (!win) return;
  try {
    if (full) {
      madeWindowFull = !(await win.isFullScreen());
      if (madeWindowFull) await win.setFullScreen(true);
    } else if (madeWindowFull) {
      madeWindowFull = false;
      await win.setFullScreen(false);
    }
  } catch {
    // the preview still fills the window
  }
}
