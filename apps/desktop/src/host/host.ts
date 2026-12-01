/**
 * Render host page (hidden window). Owns one render worker per job, relays messages to main and
 * runs the watchdog: a clip whose draw() does not finish in time gets its worker terminated, a
 * fresh worker reloads the project, and the clip is skipped (drawn as a placeholder) from then on.
 */
import type { ClipError } from "@video-app/engine";
import type { Problem } from "@video-app/project";
import {
  type DiagMessage,
  type FromWorker,
  type HostJob,
  type HostReply,
  watchdogMessage,
} from "../worker/protocol.js";
import type { HostApi } from "./host-api.js";

const api = (window as unknown as { hostApi: HostApi }).hostApi;

/** Loading (component module evaluation, fonts, images) gets a generous fixed budget. */
const LOAD_TIMEOUT_MS = 30000;

const describe = (e: unknown) =>
  e instanceof Error
    ? { message: e.message, ...(e.stack ? { stack: e.stack } : {}) }
    : { message: String(e) };

window.addEventListener("error", (e) => {
  api.diagnostics({
    type: "crash",
    payload: { kind: "exception", proc: "host", ...describe(e.error ?? e.message) },
  });
});
window.addEventListener("unhandledrejection", (e) => {
  api.diagnostics({
    type: "crash",
    payload: { kind: "rejection", proc: "host", ...describe(e.reason) },
  });
});

function log(level: "info" | "warn", msg: string, data?: Record<string, unknown>): void {
  const payload: Extract<DiagMessage, { type: "log" }>["payload"] = {
    t: new Date().toISOString(),
    level,
    proc: "host",
    msg,
  };
  if (data) payload.data = data;
  api.diagnostics({ type: "log", payload });
}

type Job = Exclude<HostJob, { type: "cancel" }>;

class Run {
  private worker: Worker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly skip = new Set<string>();
  private readonly watchdogErrors: ClipError[] = [];
  private problems: Problem[] | undefined;
  private reported = 0;
  private ended = false;

  constructor(
    private readonly job: Job,
    private readonly onEnd: () => void,
  ) {}

  start(): void {
    const worker = new Worker("render-worker.js", { type: "module" });
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      if (this.worker === worker) this.handle(e.data);
    };
    worker.onerror = (e) => {
      if (this.worker !== worker) return;
      e.preventDefault();
      this.fatal(`render worker failed to start: ${e.message || "unknown error"}`);
    };
    this.arm(LOAD_TIMEOUT_MS, () =>
      this.fatal(`component code did not finish loading within ${LOAD_TIMEOUT_MS} ms`),
    );
    worker.postMessage({ type: "load", ...this.job.load });
  }

  cancel(): void {
    this.end();
  }

  private reply(m: HostReply): void {
    if (!this.ended) api.reply(m);
  }

  private arm(ms: number, fn: () => void): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
  }

  private disarm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private end(): void {
    this.disarm();
    this.worker?.terminate();
    this.worker = undefined;
    this.ended = true;
    this.onEnd();
  }

  private fatal(message: string, blocked = false): void {
    this.reply({ type: "fatal", jobId: this.job.jobId, message, ...(blocked ? { blocked } : {}) });
    this.end();
  }

  private handle(m: FromWorker): void {
    const { jobId } = this.job;
    switch (m.type) {
      case "diag":
        api.diagnostics(m.msg);
        return;
      case "loaded":
        this.disarm();
        if (this.problems === undefined) {
          this.problems = m.problems;
          this.reply({ type: "loaded", jobId, problems: m.problems });
        }
        this.worker?.postMessage(
          this.job.type === "render"
            ? { type: "render", frame: this.job.frame, skip: [...this.skip] }
            : { type: "export", skip: [...this.skip] },
        );
        return;
      case "drawing":
        this.arm(this.job.frameTimeoutMs, () => this.restart(m.clipId, m.component, m.frame));
        return;
      case "progress":
        this.disarm();
        // after a watchdog restart the export starts over; report only new progress
        if (m.done > this.reported) {
          this.reported = m.done;
          this.reply({ type: "progress", jobId, done: m.done, total: m.total });
        }
        return;
      case "frame":
        this.reply({
          type: "frame",
          jobId,
          png: m.png,
          clipErrors: [...this.watchdogErrors, ...m.clipErrors],
        });
        this.end();
        return;
      case "done":
        this.reply({
          type: "done",
          jobId,
          mp4: m.mp4,
          clipErrors: [...this.watchdogErrors, ...m.clipErrors],
        });
        this.end();
        return;
      case "fatal":
        this.fatal(m.message, m.blocked === true);
        return;
    }
  }

  private restart(clipId: string, component: string, frame: number): void {
    const ms = this.job.frameTimeoutMs;
    this.worker?.terminate();
    this.worker = undefined;
    log("warn", "watchdog stopped a frozen draw()", { clipId, frame, timeoutMs: ms });
    this.skip.add(clipId);
    this.watchdogErrors.push({
      clipId,
      component,
      frame,
      kind: "draw-threw",
      message: watchdogMessage(ms),
    });
    this.start();
  }
}

const runs = new Map<number, Run>();

api.onJob((job) => {
  if (job.type === "cancel") {
    runs.get(job.jobId)?.cancel();
    return;
  }
  const run = new Run(job, () => runs.delete(job.jobId));
  runs.set(job.jobId, run);
  run.start();
});
api.reply({ type: "ready" });
