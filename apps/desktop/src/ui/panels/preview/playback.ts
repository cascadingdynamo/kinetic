/**
 * The preview engine: one per app, outside React, so a panel remount (every layout change
 * rebuilds the dock) never loses the worker, the playing state or the frame. It owns the
 * PreviewWorker, the requestAnimationFrame playback loop and the frame pump; the Preview panel
 * only lends it a canvas to draw into. Everything the user sees (frame, playing, speed, loop,
 * dropping) lives in the store; this module keeps only the clock anchor and what is on screen.
 *
 * The pump keeps at most one frame request in flight: when it answers, it asks for whatever frame
 * the store is on by then. While playing, the rAF loop moves the store's frame with the clock
 * (`nextFrame`) and the pump follows as fast as the worker can draw; `isDropping` compares the
 * frame drawn with the frame the clock wanted.
 */
import { useSyncExternalStore } from "react";
import type { LoadPayload } from "../../../worker/protocol.js";
import { isSuperseded, PreviewWorker } from "../../preview/worker-client.js";
import { type StoreState, useStore } from "../../store.js";
import { isDropping, nextFrame } from "./clock.js";

/** How long "Dropping frames" stays up after the last late frame, so it doesn't flicker. */
const DROP_HOLD_MS = 1000;

/** What the panel shows besides the picture: the preview full screen, and a drawing failure. */
export interface PreviewUiState {
  full: boolean;
  error: string | null;
}

let ui: PreviewUiState = { full: false, error: null };
const uiListeners = new Set<() => void>();
function setUi(next: Partial<PreviewUiState>): void {
  const merged = { ...ui, ...next };
  if (merged.full === ui.full && merged.error === ui.error) return;
  ui = merged;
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
let canvas: HTMLCanvasElement | undefined;
let inFlight = false;
/** The frame on the canvas, or null when the canvas needs drawing (new canvas or new project). */
let shown: number | null = null;
/** The last request failed: wait for a new project or a move before asking again. */
let broken = false;
let raf = 0;
let anchor = { frame: 0, ms: 0 };
/** The frame the clock itself last set, to tell it apart from a seek while playing. */
let clockFrame: number | null = null;
let lastDropMs = Number.NEGATIVE_INFINITY;
let lastClipErrors = "[]";
let running = false;
/** Whether entering preview full screen also made the window full screen (undone on exit). */
let madeWindowFull = false;

const store = () => useStore.getState();

/**
 * Lends the engine the panel's canvas (a `bitmaprenderer` canvas). It is drawn at once with the
 * current frame. Returns a function that takes it back.
 */
export function attachCanvas(c: HTMLCanvasElement): () => void {
  canvas = c;
  shown = null;
  pump();
  return () => {
    if (canvas === c) canvas = undefined;
  };
}

/** Starts the engine (once); returns a function that stops it and stops the worker. */
export function startPlayback(): () => void {
  if (running) return () => {};
  running = true;
  const off = useStore.subscribe(sync);
  sync(store(), { ...store(), project: null, playback: { ...store().playback, playing: false } });
  return () => {
    off();
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
    worker?.dispose();
    worker = undefined;
    loaded = undefined;
    inFlight = false;
    shown = null;
    clockFrame = null;
    setUi({ full: false, error: null });
  };
}

function sync(s: StoreState, prev: StoreState): void {
  const load = s.project?.load;
  if (load !== loaded) {
    loaded = load;
    broken = false;
    shown = null;
    if (!load) {
      worker?.dispose();
      worker = undefined;
      inFlight = false;
      setUi({ error: null });
      if (ui.full) void setPreviewFull(false);
    } else {
      worker ??= new PreviewWorker();
      const w = worker;
      w.load(load).catch((e: unknown) => {
        if (w === worker && loaded === load) setUi({ error: messageOf(e) });
      });
    }
  }

  const p = s.playback;
  const q = prev.playback;
  if (p.playing && (!q.playing || p.speed !== q.speed)) {
    reanchor(p.frame);
  } else if (p.playing && p.frame !== q.frame && p.frame !== clockFrame) {
    reanchor(p.frame); // moved while playing (Home, a scrub, a reload)
  }
  if (!p.playing && p.frame !== q.frame) broken = false;
  if (p.playing && raf === 0) raf = requestAnimationFrame(tick);
  if (!p.playing && q.playing) {
    cancelAnimationFrame(raf);
    raf = 0;
    clockFrame = null;
    if (p.dropping) store().setDropping(false);
  }
  pump();
}

function reanchor(frame: number): void {
  anchor = { frame, ms: performance.now() };
  clockFrame = frame;
}

function tick(now: number): void {
  raf = 0;
  const s = store();
  const project = s.project;
  if (!s.playback.playing || !project) return;
  const { frame, ended } = nextFrame({
    startFrame: anchor.frame,
    startMs: anchor.ms,
    nowMs: now,
    fps: project.fps,
    speed: s.playback.speed,
    duration: project.durationFrames,
    loop: s.playback.loop,
  });
  if (s.playback.dropping && performance.now() - lastDropMs > DROP_HOLD_MS) s.setDropping(false);
  raf = requestAnimationFrame(tick);
  if (frame !== s.playback.frame) {
    clockFrame = frame;
    s.setFrame(frame);
  }
  if (ended) store().pause();
}

/** Asks the worker for the store's frame when nothing is in flight and the canvas is behind. */
function pump(): void {
  const w = worker;
  if (!w || !loaded || inFlight || broken || !canvas) return;
  const want = store().playback.frame;
  if (want === shown) return;
  inFlight = true;
  w.frame(want).then(
    ({ bitmap, clipErrors }) => {
      inFlight = false;
      if (w !== worker) {
        bitmap.close();
        return;
      }
      present(bitmap, want);
      const errs = JSON.stringify(clipErrors);
      if (errs !== lastClipErrors) {
        lastClipErrors = errs;
        store().setClipErrors(clipErrors);
      }
      setUi({ error: null });
      const s = store();
      if (s.playback.playing) {
        const speed = Math.abs(s.playback.speed);
        // At 2× or 4× the clock skips frames on purpose; count only frames beyond that.
        if (isDropping(s.playback.frame / speed, want / speed)) {
          lastDropMs = performance.now();
          if (!s.playback.dropping) s.setDropping(true);
        }
      }
      pump();
    },
    (e: unknown) => {
      inFlight = false;
      if (w !== worker) return;
      if (!isSuperseded(e)) {
        broken = true;
        setUi({ error: messageOf(e) });
      }
      pump();
    },
  );
}

function present(bitmap: ImageBitmap, frame: number): void {
  const c = canvas;
  if (!c) {
    bitmap.close();
    return;
  }
  if (c.width !== bitmap.width) c.width = bitmap.width;
  if (c.height !== bitmap.height) c.height = bitmap.height;
  const ctx = c.getContext("bitmaprenderer");
  if (ctx) ctx.transferFromImageBitmap(bitmap);
  bitmap.close(); // already handed to the canvas; closing frees nothing twice
  shown = frame;
  c.dataset.shown = String(frame);
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---- preview full screen ----

/** Shows the preview alone, filling the screen (F), or puts it back (F again, Esc). */
export async function setPreviewFull(full: boolean): Promise<void> {
  if (full === ui.full) return;
  setUi({ full });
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
