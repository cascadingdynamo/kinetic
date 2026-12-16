/**
 * Render host page (hidden window). Owns one render worker per job, relays messages to main and
 * runs the watchdog: a clip whose draw() does not finish in time gets its worker terminated, a
 * fresh worker reloads the project, and the clip is skipped (drawn as a placeholder) from then on
 * (main remembers it across jobs until the component code or project.json changes). A component
 * file whose own code doesn't end makes the project unrenderable, with that file named. Any other phase that makes no
 * progress for `stallTimeoutMs` fails the job. A heartbeat tells main this page itself is alive.
 */
import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import {
  type DiagMessage,
  type FromWorker,
  HEARTBEAT_INTERVAL_MS,
  type HostJob,
  type HostReply,
  watchdogMessage,
} from "../worker/protocol.js";
import type { HostApi } from "./host-api.js";

const api = (window as unknown as { hostApi: HostApi }).hostApi;

const describe = (e: unknown) =>
  e instanceof Error
    ? { message: e.message, ...(e.stack ? { stack: e.stack } : {}) }
    : { message: String(e) };

/** Running jobs by id (insertion order: the last one is the newest). */
const runs = new Map<number, Run>();

/** Host-page events are tagged with the newest running job, so main applies per-job limits. */
function tag(): { jobId?: number } {
  const ids = [...runs.keys()];
  const last = ids[ids.length - 1];
  return last === undefined ? {} : { jobId: last };
}

window.addEventListener("error", (e) => {
  api.diagnostics({
    type: "crash",
    payload: { kind: "exception", proc: "host", ...describe(e.error ?? e.message) },
    ...tag(),
  });
});
window.addEventListener("unhandledrejection", (e) => {
  api.diagnostics({
    type: "crash",
    payload: { kind: "rejection", proc: "host", ...describe(e.reason) },
    ...tag(),
  });
});

function log(
  jobId: number,
  level: "info" | "warn",
  msg: string,
  data?: Record<string, unknown>,
): void {
  const payload: Extract<DiagMessage, { type: "log" }>["payload"] = {
    t: new Date().toISOString(),
    level,
    proc: "host",
    msg,
  };
  if (data) payload.data = data;
  api.diagnostics({ type: "log", payload, jobId });
}

/** Longest time one component file's own code may run while it loads. */
const LOAD_FILE_MS = 10_000;

type Job = Exclude<HostJob, { type: "cancel" }>;

class Run {
  private worker: Worker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly skip: Set<string>;
  /** Clips the watchdog stopped during this job (they already have a "stopped" clip error). */
  private readonly newSkips = new Set<string>();
  private readonly watchdogErrors: ClipError[] = [];
  private problems: Problem[] | undefined;
  private reported = 0;
  private ended = false;

  constructor(
    private readonly job: Job,
    private readonly onEnd: () => void,
  ) {
    this.skip = new Set(job.skip);
  }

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
    this.stallGuard("loading the project");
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

  /** Fails the job if the current phase makes no progress within stallTimeoutMs. */
  private stallGuard(phase: string): void {
    const ms = this.job.stallTimeoutMs;
    this.arm(ms, () => this.fatal(`rendering made no progress for ${ms} ms while ${phase}`));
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

  private fatal(message: string, blocked = false, problem?: Problem): void {
    this.reply({
      type: "fatal",
      jobId: this.job.jobId,
      message,
      ...(blocked ? { blocked } : {}),
      ...(problem ? { problem } : {}),
    });
    this.end();
  }

  /** Names the component file whose own code doesn't end. */
  private loadGuard(file: string): void {
    const ms = Math.min(LOAD_FILE_MS, this.job.stallTimeoutMs);
    this.arm(ms, () => {
      const message = `${file} doesn't finish loading: its code outside draw ran for ${ms} ms and was stopped. Correct a loop there that never ends.`;
      log(this.job.jobId, "warn", "stopped a component that didn't finish loading", { file });
      this.fatal(message, true, {
        severity: "error",
        code: "component-build",
        message,
        path: [],
        file,
      });
    });
  }

  private handle(m: FromWorker): void {
    const { jobId } = this.job;
    switch (m.type) {
      case "diag":
        api.diagnostics({ ...m.msg, jobId });
        return;
      case "loading":
        if (m.file === undefined) this.stallGuard("loading the project");
        else this.loadGuard(m.file);
        return;
      case "loaded":
        this.stallGuard(this.job.type === "render" ? "starting the frame" : "starting the encoder");
        if (this.problems === undefined) {
          this.problems = m.problems;
          this.reply({ type: "loaded", jobId, problems: m.problems, components: m.components });
        }
        if (this.job.type === "inspect") {
          this.reply({ type: "inspected", jobId, components: m.components });
          this.end();
          return;
        }
        this.worker?.postMessage(
          this.job.type === "render"
            ? {
                type: "render",
                frame: this.job.frame,
                skip: [...this.skip],
                frameTimeoutMs: this.job.frameTimeoutMs,
              }
            : { type: "export", skip: [...this.skip], frameTimeoutMs: this.job.frameTimeoutMs },
        );
        return;
      case "drawing":
        this.arm(this.job.frameTimeoutMs, () => this.restart(m.clipId, m.component, m.frame));
        return;
      case "drew":
        this.stallGuard(this.job.type === "render" ? "encoding the PNG" : "encoding a frame");
        return;
      case "progress":
        this.stallGuard("rendering the next frame or finishing the file");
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
          clipErrors: this.clipErrors(m.clipErrors),
          bounds: m.bounds,
        });
        this.end();
        return;
      case "done":
        this.reply({
          type: "done",
          jobId,
          mp4: m.mp4,
          clipErrors: this.clipErrors(m.clipErrors),
        });
        this.end();
        return;
      case "fatal":
        this.fatal(m.message, m.blocked === true);
        return;
    }
  }

  private clipErrors(fromWorker: ClipError[]): ClipError[] {
    return [...this.watchdogErrors, ...fromWorker.filter((e) => !this.newSkips.has(e.clipId))];
  }

  private restart(clipId: string, component: string, frame: number): void {
    const ms = this.job.frameTimeoutMs;
    this.worker?.terminate();
    this.worker = undefined;
    log(this.job.jobId, "warn", "watchdog stopped a frozen draw()", {
      clipId,
      frame,
      timeoutMs: ms,
    });
    this.skip.add(clipId);
    this.newSkips.add(clipId);
    this.reply({ type: "skipped", jobId: this.job.jobId, clipId });
    this.watchdogErrors.push({
      clipId,
      component,
      frame,
      kind: "timed-out",
      message: watchdogMessage(ms),
    });
    this.start();
  }
}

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
setInterval(() => api.reply({ type: "heartbeat" }), HEARTBEAT_INTERVAL_MS);
