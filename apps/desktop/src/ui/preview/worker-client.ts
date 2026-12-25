/**
 * The preview's render worker: the UI window runs its own instance of the same render-worker module
 * the export path uses, so a preview frame is the exact pixels export draws. The worker draws into
 * its own OffscreenCanvas and hands each frame over as an ImageBitmap. AI-written component code
 * runs only in that worker (no preload access; the UI window's CSP and session filter apply).
 *
 * Watchdog, as the render host's `Run` (host/host.ts): when a clip's draw() does not finish within
 * `frameTimeoutMs`, the worker is terminated, the clip is skipped (drawn as a placeholder), a new
 * worker reloads the project and the request is sent again. Skips last until the user retries,
 * opens a project or changes component code. Any other phase (loading the project, which
 * runs the components' module code, or handing a frame over) that makes no progress for
 * `stallTimeoutMs` terminates the worker and
 * fails what is waiting. A load with new component code replaces a worker that still has
 * unanswered work, so fixing frozen code recovers the preview. Only one frame request is in
 * flight; a newer request supersedes a queued one.
 */
import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { disabledClips, SlowDraw } from "../../shared/render-recovery.js";
import { pictureOf, workerMessage, workerStopped } from "../../shared/worker-messages.js";
import { checkLoad, clipErrorsOf } from "../../shared/worker-words.js";
import type { ComponentInfo } from "../../worker/describe-components.js";
import {
  type ClipGeometry,
  type DiagMessage,
  disabledMessage,
  type FromWorker,
  type LoadAsset,
  type LoadPayload,
  type ToWorker,
  watchdogMessage,
} from "../../worker/protocol.js";
import { sendWorkerDiag } from "../diagnostics.js";
import { addBusyProbe } from "../settled.js";

export const DEFAULT_FRAME_TIMEOUT_MS = 3000;
/** Same limit as the render host's stall guard. */
export const DEFAULT_STALL_TIMEOUT_MS = 30000;

/**
 * The watchdog's hold, which the integration tests set (window.__kineticPreview, test hooks
 * only): while `until` is set, a watchdog that fires waits for it before it stops the worker. A
 * test then checks what happens while a draw() hangs by events, not by racing the 3 s timer on a
 * loaded machine. `fired` counts the watchdogs that fired while held, so the test can wait until
 * the hang is past the watchdog's timer. Unset (always, outside tests) it changes nothing.
 */
export const watchdogHold: { until: Promise<void> | null; fired: number } = {
  until: null,
  fired: 0,
};

export interface PreviewFrame {
  /** The caller owns it: `close()` it once it has been shown, or its memory stays held. */
  bitmap: ImageBitmap;
  clips: ClipGeometry[];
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

/** Message for a phase that made no progress (same wording as the render host's). */
export function stallMessage(ms: number, phase: string): string {
  return `rendering made no progress for ${ms} ms while ${phase}`;
}

interface Waiter<T> {
  resolve(v: T): void;
  reject(e: unknown): void;
}

interface FrameRequest extends Waiter<PreviewFrame> {
  frame: number;
  previewId: number | undefined;
  /** A retry belongs to the next request, even if this one has to restart. */
  skip: string[];
  /** Clips the watchdog stopped while drawing this request (they get a "stopped" clip error). */
  stopped: Set<string>;
  watchdogErrors: ClipError[];
  /** Component code the worker was running when this request was sent. */
  code: string;
}

/** A load's answer: the worker's problems, and the props of the components it loaded, which are the
    same object as long as they are the same. */
export interface Loaded {
  problems: Problem[];
  components: Record<string, ComponentInfo>;
}

/** What the worker will answer next, in order (it handles its messages one after another). */
/** `project`: the project.json that load sent, checked here against the components it describes. */
type Expect =
  | { kind: "load"; waiters: Waiter<Loaded>[]; project: unknown }
  | { kind: "frame"; req: FrameRequest };

/** By what the bytes are: main sends new objects whenever it reads the files again. */
const sameAssets = (a: readonly LoadAsset[], b: readonly LoadAsset[]) =>
  a.length === b.length &&
  a.every((x, i) => {
    const y = b[i];
    return x.id === y?.id && x.kind === y.kind && x.contentHash === y.contentHash;
  });

export class PreviewWorker {
  private readonly frameTimeoutMs: number;
  private readonly stallTimeoutMs: number;
  private worker: Worker | undefined;
  /** What `worker` was sent last and still has: it needs that again only when it has changed. */
  private has: Pick<LoadPayload, "componentCode" | "assets"> | undefined;
  /** What `worker` told of its components: the same object until it tells anew. */
  private components: Record<string, ComponentInfo> | undefined;
  private payload: LoadPayload | undefined;
  private activation: { id: number; accepted: boolean } | undefined;
  private readonly skip = new Set<string>();
  private crashed: string[] = [];
  private readonly notice = new SlowDraw();
  private readonly seen = new Set<string>();
  private expecting: Expect[] = [];
  private inFlight: FrameRequest | undefined;
  private queued: { frame: number; waiter: Waiter<PreviewFrame> } | undefined;
  /** One timer, as in the host's Run: the per-clip watchdog or the stall guard. */
  private timer: ReturnType<typeof setTimeout> | undefined;
  private drawing = false;
  private drew = false;
  private picture = pictureOf(null);
  private disposed = false;

  private readonly onDiag: (m: DiagMessage) => void;
  /** Ends the whenSettled probe (test hooks only): busy while a load or frame is owed. */
  private readonly offProbe = addBusyProbe(() =>
    this.expecting.length > 0 || this.inFlight || this.queued ? "preview render" : null,
  );

  /** `onDiag` receives the worker's crash events and the watchdog's stops (default: to main, on
      the worker channel, where main labels them proc "worker" whatever they claim). */
  constructor(
    o: {
      frameTimeoutMs?: number;
      stallTimeoutMs?: number;
      onDiag?: (m: DiagMessage) => void;
      /** A one-frame snapshot has already passed main's separate beginSnapshot check. */
      snapshotId?: number;
    } = {},
  ) {
    this.onDiag = o.onDiag ?? sendWorkerDiag;
    if (o.snapshotId !== undefined) this.activation = { id: o.snapshotId, accepted: true };
    this.frameTimeoutMs = o.frameTimeoutMs ?? DEFAULT_FRAME_TIMEOUT_MS;
    this.stallTimeoutMs = o.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  }

  /** Loads (or reloads) the project; resolves with the worker's problems and its description of
      the components it loaded. */
  load(p: LoadPayload): Promise<Loaded> {
    if (this.disposed) return Promise.reject(new Error("the preview worker is disposed"));
    if (p.recovery?.unknown === 2)
      return Promise.reject(new PreviewRenderError("Rendering paused after a crash", true));
    // A frame can already be queued behind this load before the worker replies. On a schema
    // failure it keeps drawing the prior project, so keep that project's holds and restart data.
    const retained =
      this.payload &&
      (this.crashed.length || this.skip.size) &&
      !checkLoad([], p.project, {}).projectLoaded;
    const codeChanged =
      !retained && this.payload !== undefined && this.payload.componentCode !== p.componentCode;
    const recoveryChanged = !retained && this.payload?.recovery?.revision !== p.recovery?.revision;
    if (!retained) {
      if (codeChanged) this.skip.clear();
      this.crashed = disabledClips(p.project, p.recovery).map(({ error }) => error.clipId);
      if (recoveryChanged && this.payload) this.activation = undefined;
      this.payload = p;
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      if (recoveryChanged && this.worker)
        this.failAll(new SupersededError(this.inFlight?.frame ?? 0));
      if (codeChanged && this.worker && this.expecting.length > 0) {
        // The old code may be frozen (e.g. a loop at module top level): start over with the new.
        this.respawn([waiter]);
        return;
      }
      this.postLoad(p);
      // it still draws the project before, with other code
      if (retained) this.has = undefined;
      this.expecting.push({ kind: "load", waiters: [waiter], project: p.project });
      this.guard();
    });
  }

  /**
   * Draws frame `n`. The caller owns the returned bitmap and must `close()` it after showing it.
   * Rejects with a SupersededError when a newer request replaces it while it waits.
   */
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

  /** The next load sends everything again. The GPU process ended, and with it what component code
      keeps on canvases of its own (a WebGL context): only loading the code again makes them anew. */
  forget(): void {
    this.has = undefined;
  }

  get disabled(): ReadonlySet<string> {
    return this.skip;
  }

  /** Only clips stopped by this watchdog qualify. A worker's own errors never do. */
  retry(clip?: string): string[] {
    if (clip !== undefined) return this.skip.delete(clip) ? [clip] : [];
    const all = [...this.skip];
    this.skip.clear();
    return all;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.offProbe();
    this.failAll(new Error("the preview worker is disposed"));
  }

  // ---- internals ----

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // Relative to the page: kinetic-ui://app/render-worker.js, the module the render host uses.
    const worker = new Worker("render-worker.js", { type: "module" });
    this.worker = worker;
    this.has = undefined;
    this.components = undefined;
    this.picture = pictureOf(null);
    this.drew = false;
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      if (this.worker !== worker) return;
      const head = this.expecting[0];
      const phase =
        head?.kind === "load"
          ? "load"
          : head?.kind === "frame"
            ? this.drew
              ? "bitmap"
              : "draw"
            : "busy";
      const frame = head?.kind === "frame" ? head.req.frame : -1;
      try {
        this.handle(workerMessage(e.data, phase, frame, this.picture));
      } catch (err) {
        this.failAll(new PreviewRenderError((err as Error).message));
      }
    };
    worker.onerror = (e) => {
      if (this.worker !== worker) return;
      e.preventDefault();
      this.failAll(new PreviewRenderError(workerStopped(e.message || "unknown error")));
    };
    return worker;
  }

  private post(m: ToWorker): void {
    this.ensureWorker().postMessage(m);
  }

  /** An edit sends the project alone: copying the code and every asset at each step of a drag is
      memory the page has to collect, and the worker would import the code again (#211). */
  private postLoad({ project, componentCode, assets }: LoadPayload): void {
    this.ensureWorker();
    const had = this.has;
    this.has = { componentCode, assets };
    if (had?.componentCode === componentCode && sameAssets(had.assets, assets))
      this.post({ type: "project", project });
    else this.post({ type: "load", project, componentCode, assets });
  }

  private send(frame: number, waiter: Waiter<PreviewFrame>): void {
    if (
      this.activation &&
      !this.activation.accepted &&
      this.payload?.previewId === this.activation.id
    ) {
      waiter.reject(new SupersededError(frame));
      return;
    }
    if (!this.worker && this.payload) {
      // The last worker was stopped (a stall or a crash): load the project into a new one first.
      this.postLoad(this.payload);
      this.expecting.push({ kind: "load", waiters: [], project: this.payload.project });
    }
    const req: FrameRequest = {
      frame,
      ...waiter,
      previewId: this.payload?.previewId,
      skip: [...this.skip],
      stopped: new Set(),
      watchdogErrors: [],
      code: this.payload?.componentCode ?? "",
    };
    this.inFlight = req;
    this.postFrame(req);
    this.guard();
  }

  /** Only the first frame of each live document waits for main to retain its source. */
  private async activate(req: FrameRequest, id: number): Promise<void> {
    const worker = this.worker;
    const load = this.payload;
    try {
      const accepted = await window.kinetic.project.beginPreview(id, load?.recovery?.revision);
      if (this.worker !== worker || this.inFlight !== req) return;
      this.activation = { id, accepted };
      if (accepted && this.payload === load) this.postFrame(req);
      else {
        req.reject(new SupersededError(req.frame));
        this.next();
      }
      this.guard();
    } catch (e) {
      if (this.worker === worker && this.inFlight === req) this.failAll(e as Error);
    }
  }

  private postFrame(req: FrameRequest): void {
    if (req.previewId !== undefined && req.previewId !== this.activation?.id) {
      void this.activate(req, req.previewId);
      return;
    }
    this.seen.clear();
    this.post({
      type: "bitmap",
      frame: req.frame,
      skip: [...req.skip, ...this.crashed],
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

  private warn(msg: string, data: Record<string, unknown>): void {
    this.onDiag({
      type: "log",
      payload: { t: new Date().toISOString(), level: "warn", proc: "worker", msg, data },
    });
  }

  private disarm(): void {
    this.notice.clear();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.drawing = false;
  }

  /** Arms the stall guard for what the worker owes next (left alone while a clip is drawing). */
  private guard(): void {
    if (this.drawing) return;
    const head = this.expecting[0];
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!head && !this.inFlight) return;
    const phase = head?.kind === "load" ? "loading the project" : "drawing the frame";
    const ms = this.stallTimeoutMs;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.warn("preview worker stopped: no progress", { phase, timeoutMs: ms });
      this.failAll(new PreviewRenderError(stallMessage(ms, phase)));
    }, ms);
  }

  private handle(m: FromWorker): void {
    switch (m.type) {
      case "drawing": {
        if (
          this.seen.has(m.clipId) ||
          this.inFlight?.skip.includes(m.clipId) ||
          this.crashed.includes(m.clipId)
        )
          throw new PreviewRenderError("The render worker sent an invalid message");
        this.seen.add(m.clipId);
        this.disarm();
        const id = this.inFlight?.previewId;
        if (id !== undefined)
          this.notice.start(m, (draw) => window.kinetic.project.slowDraw(id, draw));
        this.drawing = true;
        this.timer = setTimeout(() => {
          const stop = () => this.restart(m.clipId, m.component, m.frame);
          const held = watchdogHold.until;
          if (!held) return stop();
          watchdogHold.fired++;
          // still frozen on that clip once the hold ends (nothing else ends a hung draw())
          void held.then(() => !this.disposed && this.drawing && stop());
        }, this.frameTimeoutMs);
        return;
      }
      case "drew":
        this.notice.clear();
        this.drew = true;
        this.drawing = false;
        this.guard();
        return;
      case "loaded": {
        this.components = m.components ?? this.components;
        const { components } = this;
        if (!components) throw new PreviewRenderError("The render worker sent an invalid message");
        const e = this.expecting.shift();
        if (e?.kind === "load") {
          // made here, not in the worker, whose component code could change the words
          const { problems, projectLoaded } = checkLoad(m.problems, e.project, components);
          // A failed reload keeps drawing the previous valid project, without editable handles.
          if (projectLoaded) this.picture = pictureOf(e.project);
          for (const w of e.waiters) w.resolve({ problems, components });
        }
        this.guard();
        return;
      }
      case "bitmap": {
        this.drew = false;
        this.drawing = false;
        const e = this.expecting.shift();
        if (e?.kind !== "frame") {
          m.bitmap.close();
          this.guard();
          return;
        }
        const req = e.req;
        req.resolve({
          bitmap: m.bitmap,
          clips: m.clips,
          clipErrors: [
            ...req.watchdogErrors,
            ...clipErrorsOf(m.clipErrors, disabledMessage(this.frameTimeoutMs)).filter(
              (c) => !req.stopped.has(c.clipId),
            ),
          ],
        });
        this.next();
        this.guard();
        return;
      }
      case "fatal": {
        this.notice.clear();
        this.drew = false;
        this.drawing = false;
        const e = this.expecting.shift();
        const err = new PreviewRenderError(workerStopped(m.message));
        if (e?.kind === "load") for (const w of e.waiters) w.reject(err);
        else if (e?.kind === "frame") {
          e.req.reject(err);
          this.next();
        }
        this.guard();
        return;
      }
      case "diag":
        // Main records it as proc "worker" (see asWorker): component code must not pass for the UI.
        this.onDiag(m.msg);
        return;
      default:
        return;
    }
  }

  /** Watchdog fired: stop the frozen worker, skip the clip, reload and send the request again. */
  private restart(clipId: string, component: string, frame: number): void {
    const ms = this.frameTimeoutMs;
    const req = this.inFlight;
    this.warn("preview worker stopped by the watchdog", {
      clipId,
      component,
      frame,
      timeoutMs: ms,
    });
    // A skip belongs to the code that froze; newer code gets its own chance.
    if (!req || req.code === this.payload?.componentCode) this.skip.add(clipId);
    if (req && !req.stopped.has(clipId)) {
      req.skip = [...req.skip, clipId];
      req.stopped.add(clipId);
      req.watchdogErrors.push({
        clipId,
        component,
        frame,
        kind: "timed-out",
        message: watchdogMessage(ms),
      });
    }
    this.respawn([]);
  }

  /**
   * Replaces the worker: loads the newest project into a fresh one (answering every load still
   * waiting, plus `extra`) and sends the in-flight request again.
   */
  private respawn(extra: Waiter<Loaded>[]): void {
    this.disarm();
    this.worker?.terminate();
    this.worker = undefined;
    const waiters = [
      ...this.expecting.flatMap((e) => (e.kind === "load" ? e.waiters : [])),
      ...extra,
    ];
    this.expecting = [];
    if (!this.payload) return;
    this.postLoad(this.payload);
    this.expecting.push({ kind: "load", waiters, project: this.payload.project });
    const req = this.inFlight;
    if (req) {
      req.previewId = this.payload.previewId;
      if (req.code !== this.payload.componentCode) {
        req.code = this.payload.componentCode;
        req.skip = [];
        req.stopped.clear();
        req.watchdogErrors = [];
      }
      this.postFrame(req);
    }
    this.guard();
  }

  /** Stops the worker and fails everything waiting; the next frame() or load() starts afresh. */
  private failAll(err: Error): void {
    this.disarm();
    this.worker?.terminate();
    this.worker = undefined;
    for (const e of this.expecting) {
      if (e.kind === "load") for (const w of e.waiters) w.reject(err);
    }
    this.inFlight?.reject(err);
    this.expecting = [];
    this.inFlight = undefined;
    const q = this.queued;
    this.queued = undefined;
    q?.waiter.reject(err);
  }
}
