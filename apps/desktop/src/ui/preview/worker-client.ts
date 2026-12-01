/**
 * The preview's render worker: the UI window runs its own instance of the same render-worker module
 * the export path uses, so a preview frame is the exact pixels export draws. The worker draws into
 * its own OffscreenCanvas and hands each frame over as an ImageBitmap. AI-written component code
 * runs only in that worker (no preload access; the UI window's CSP and session filter apply).
 *
 * Watchdog, as the render host's `Run` (host/host.ts): when a clip's draw() does not finish within
 * `frameTimeoutMs`, the worker is terminated, the clip is skipped (drawn as a placeholder), a new
 * worker reloads the project and the request is sent again. Skips last until the component code
 * changes. Only one frame request is in flight; a newer request supersedes a queued one.
 */
import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import {
  type FromWorker,
  type LoadPayload,
  type ToWorker,
  watchdogMessage,
} from "../../worker/protocol.js";

export const DEFAULT_FRAME_TIMEOUT_MS = 3000;

export interface PreviewFrame {
  bitmap: ImageBitmap;
  clipErrors: ClipError[];
}

/** A frame request replaced by a newer one before it was sent to the worker. */
export class SupersededError extends Error {
  constructor(frame: number) {
    super(`frame ${frame} was superseded by a newer request`);
    this.name = "SupersededError";
  }
}
export function isSuperseded(e: unknown): e is SupersededError {
  return e instanceof SupersededError;
}

/** The worker's error answer (`blocked`: the project has errors that make it unrenderable). */
export class PreviewRenderError extends Error {
  constructor(
    message: string,
    readonly blocked = false,
  ) {
    super(message);
    this.name = "PreviewRenderError";
  }
}

interface Waiter<T> {
  resolve(v: T): void;
  reject(e: unknown): void;
}

interface FrameRequest extends Waiter<PreviewFrame> {
  frame: number;
  /** Clips the watchdog stopped while drawing this request (they get a "stopped" clip error). */
  stopped: Set<string>;
  watchdogErrors: ClipError[];
  /** Component code the worker was running when this request was sent. */
  code: string;
}

/** What the worker will answer next, in order (it handles its messages one after another). */
type Expect =
  | { kind: "load"; waiters: Waiter<{ problems: Problem[] }>[] }
  | { kind: "frame"; req: FrameRequest };

export class PreviewWorker {
  private readonly frameTimeoutMs: number;
  private worker: Worker | undefined;
  private payload: LoadPayload | undefined;
  private readonly skip = new Set<string>();
  private expecting: Expect[] = [];
  private inFlight: FrameRequest | undefined;
  private queued: { frame: number; waiter: Waiter<PreviewFrame> } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(o: { frameTimeoutMs?: number } = {}) {
    this.frameTimeoutMs = o.frameTimeoutMs ?? DEFAULT_FRAME_TIMEOUT_MS;
  }

  /** Loads (or reloads) the project; resolves with the worker's problems. */
  load(p: LoadPayload): Promise<{ problems: Problem[] }> {
    if (this.disposed) return Promise.reject(new Error("the preview worker is disposed"));
    if (this.payload && this.payload.componentCode !== p.componentCode) this.skip.clear();
    this.payload = p;
    return new Promise((resolve, reject) => {
      this.post({ type: "load", ...p });
      this.expecting.push({ kind: "load", waiters: [{ resolve, reject }] });
    });
  }

  /** Draws frame `n`. Rejects with a SupersededError when a newer request replaces it. */
  frame(n: number): Promise<PreviewFrame> {
    if (this.disposed) return Promise.reject(new Error("the preview worker is disposed"));
    if (!this.payload) return Promise.reject(new Error("no project is loaded in the preview"));
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      if (this.inFlight) {
        if (this.queued) this.queued.waiter.reject(new SupersededError(this.queued.frame));
        this.queued = { frame: n, waiter };
        return;
      }
      this.send(n, waiter);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disarm();
    this.worker?.terminate();
    this.worker = undefined;
    const err = new Error("the preview worker is disposed");
    for (const e of this.expecting) {
      if (e.kind === "load") for (const w of e.waiters) w.reject(err);
      else e.req.reject(err);
    }
    this.expecting = [];
    this.inFlight = undefined;
    this.queued?.waiter.reject(err);
    this.queued = undefined;
  }

  // ---- internals ----

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // Relative to the page: kinetic-ui://app/render-worker.js, the module the render host uses.
    const worker = new Worker("render-worker.js", { type: "module" });
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      if (this.worker === worker) this.handle(e.data);
    };
    worker.onerror = (e) => {
      if (this.worker !== worker) return;
      e.preventDefault();
      this.failAll(`render worker failed: ${e.message || "unknown error"}`);
    };
    return worker;
  }

  private post(m: ToWorker): void {
    this.ensureWorker().postMessage(m);
  }

  private send(frame: number, waiter: Waiter<PreviewFrame>): void {
    const req: FrameRequest = {
      frame,
      ...waiter,
      stopped: new Set(),
      watchdogErrors: [],
      code: this.payload?.componentCode ?? "",
    };
    this.inFlight = req;
    this.postFrame(req);
  }

  private postFrame(req: FrameRequest): void {
    this.post({
      type: "bitmap",
      frame: req.frame,
      skip: [...this.skip],
      frameTimeoutMs: this.frameTimeoutMs,
    });
    this.expecting.push({ kind: "frame", req });
  }

  /** The in-flight request is answered: send the queued one, if any. */
  private next(): void {
    this.inFlight = undefined;
    const q = this.queued;
    this.queued = undefined;
    if (q) this.send(q.frame, q.waiter);
  }

  private disarm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private handle(m: FromWorker): void {
    switch (m.type) {
      case "drawing":
        clearTimeout(this.timer);
        this.timer = setTimeout(
          () => this.restart(m.clipId, m.component, m.frame),
          this.frameTimeoutMs,
        );
        return;
      case "drew":
        this.disarm();
        return;
      case "loaded": {
        const e = this.expecting.shift();
        if (e?.kind === "load") for (const w of e.waiters) w.resolve({ problems: m.problems });
        return;
      }
      case "bitmap": {
        this.disarm();
        const e = this.expecting.shift();
        if (e?.kind !== "frame") {
          m.bitmap.close();
          return;
        }
        const req = e.req;
        req.resolve({
          bitmap: m.bitmap,
          clipErrors: [
            ...req.watchdogErrors,
            ...m.clipErrors.filter((c) => !req.stopped.has(c.clipId)),
          ],
        });
        this.next();
        return;
      }
      case "fatal": {
        this.disarm();
        const e = this.expecting.shift();
        const err = new PreviewRenderError(m.message, m.blocked === true);
        if (e?.kind === "load") for (const w of e.waiters) w.reject(err);
        else if (e?.kind === "frame") {
          e.req.reject(err);
          this.next();
        }
        return;
      }
      case "diag":
        if (m.msg.type === "crash") console.warn("preview worker:", m.msg.payload.message);
        return;
      default:
        return;
    }
  }

  /** Watchdog fired: stop the frozen worker, skip the clip, reload and send the request again. */
  private restart(clipId: string, component: string, frame: number): void {
    this.timer = undefined;
    this.worker?.terminate();
    this.worker = undefined;
    const ms = this.frameTimeoutMs;
    const req = this.inFlight;
    // A skip belongs to the code that froze; newer code gets its own chance.
    if (!req || req.code === this.payload?.componentCode) this.skip.add(clipId);
    if (req && !req.stopped.has(clipId)) {
      req.stopped.add(clipId);
      req.watchdogErrors.push({
        clipId,
        component,
        frame,
        kind: "timed-out",
        message: watchdogMessage(ms),
      });
    }
    // Loads not yet answered are answered by the reload of the newest project.
    const waiters = this.expecting.flatMap((e) => (e.kind === "load" ? e.waiters : []));
    this.expecting = [];
    if (!this.payload) return;
    this.post({ type: "load", ...this.payload });
    this.expecting.push({ kind: "load", waiters });
    if (req) {
      req.code = this.payload.componentCode;
      this.postFrame(req);
    }
  }

  private failAll(message: string): void {
    this.disarm();
    this.worker?.terminate();
    this.worker = undefined;
    const err = new PreviewRenderError(message);
    for (const e of this.expecting) {
      if (e.kind === "load") for (const w of e.waiters) w.reject(err);
      else e.req.reject(err);
    }
    this.expecting = [];
    this.inFlight = undefined;
    const q = this.queued;
    this.queued = undefined;
    q?.waiter.reject(err);
  }
}
