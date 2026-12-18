/**
 * Render host page (hidden window). Owns one render worker per job, relays messages to main and
 * runs the watchdog: a clip whose draw() does not finish in time gets its worker terminated, a
 * fresh worker reloads the project, and the clip is skipped (drawn as a placeholder) from then on
 * (main remembers it across jobs until the component code or project.json changes). A component
 * file whose own code doesn't end makes the project unrenderable, with that file named. Any other phase that makes no
 * progress for `stallTimeoutMs` fails the job. A heartbeat tells main this page itself is alive.
 */
import { type ClipError, quoted, say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { clipErrorsOf, problemsOf } from "../shared/worker-words.js";
import {
  type DiagMessage,
  disabledMessage,
  type FromWorker,
  HEARTBEAT_INTERVAL_MS,
  type HostJob,
  type HostReply,
  type StripPicture,
  type WorkerClipError,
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

type Job = Exclude<HostJob, { type: "cancel" | "strip" }>;

/** The render host's rule for its skips (`skipsFor` in `main/render-host.ts`). */
const until = say`its code or project.json changes`;

class Run {
  private worker: Worker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly skip: Set<string>;
  /** Clips the watchdog stopped during this job (they already have a "stopped" clip error). */
  private readonly newSkips = new Set<string>();
  private readonly watchdogErrors: ClipError[] = [];
  private problems: Problem[] | undefined;
  private reported = 0;
  /** A `check`: the first frame not checked yet. */
  private next = 0;
  private ended = false;

  constructor(
    private readonly job: Job,
    private readonly onEnd: () => void,
  ) {
    this.skip = new Set(job.skip);
    if (job.type === "check") this.next = job.first;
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
    const ms = this.job.loadTimeoutMs;
    this.arm(ms, () => {
      const message = say`${quoted(file)} didn't finish loading in ${ms / 1000} s: a loop that never ends, or slow code outside draw`;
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
        this.stallGuard(this.job.type === "export" ? "starting the encoder" : "starting the frame");
        if (this.problems === undefined) {
          // made here, not in the worker, whose component code could change the words
          this.problems = problemsOf(m.problems, this.job.load.project, m.components);
          this.reply({ type: "loaded", jobId, problems: this.problems, components: m.components });
        }
        if (this.job.type === "inspect") {
          this.reply({ type: "inspected", jobId, components: m.components });
          this.end();
          return;
        }
        this.draw(this.job);
        return;
      case "drawing":
        this.arm(this.job.frameTimeoutMs, () => this.restart(m.clipId, m.component, m.frame));
        return;
      case "drew":
        this.stallGuard(
          this.job.type === "render"
            ? "encoding the PNG"
            : this.job.type === "check"
              ? "finishing a frame"
              : "encoding a frame",
        );
        return;
      case "checked":
        this.checked(m);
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

  /** Tells the worker what to draw, once it has the project. */
  private draw(job: Exclude<Job, { type: "inspect" }>): void {
    const how = { skip: [...this.skip], frameTimeoutMs: job.frameTimeoutMs };
    this.worker?.postMessage(
      job.type === "render"
        ? { type: "render", frame: job.frame, ...how }
        : job.type === "check"
          ? { type: "check", first: this.next, last: job.last, ...how }
          : { type: "export", ...how },
    );
  }

  private checked({ frame, clipErrors, cost }: Extract<FromWorker, { type: "checked" }>): void {
    const { job } = this;
    if (job.type !== "check") return;
    this.stallGuard("drawing the next frame");
    this.next = frame + 1;
    // asked here, where no component code runs
    const ended = frame >= job.last || Date.now() >= job.until;
    this.reply({
      type: "checked",
      jobId: job.jobId,
      frame,
      clipErrors: this.clipErrors(clipErrors),
      ended,
      ...(cost ? { cost } : {}),
    });
    // a clip stopped on this frame is one that stays disabled on the next
    this.watchdogErrors.length = 0;
    this.newSkips.clear();
    if (ended) this.end();
  }

  private clipErrors(fromWorker: WorkerClipError[]): ClipError[] {
    const disabled = disabledMessage(this.job.frameTimeoutMs, until);
    return [
      ...this.watchdogErrors,
      ...clipErrorsOf(fromWorker, disabled).filter((e) => !this.newSkips.has(e.clipId)),
    ];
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

/** Draws the labels here and not in the worker, where component code could change them. */
async function drawStrip({ width, height, crop, cells }: StripPicture): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  ctx.fillStyle = "#303030";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 17px sans-serif";
  ctx.imageSmoothingQuality = "high";
  // one by one: 16 decoded 4K frames would take half a gigabyte
  for (const [i, cell] of cells.entries()) {
    const right = cells[i + 1];
    const room = (right && right.y === cell.y ? right.x : width) - cell.x - 8;
    ctx.save();
    ctx.translate(cell.x, cell.y - 8);
    // not fillText's own limit: Chromium then puts some labels beside their place
    ctx.scale(Math.min(1, room / ctx.measureText(cell.label).width), 1);
    ctx.fillText(cell.label, 0, 0);
    ctx.restore();
    const frame = await createImageBitmap(new Blob([cell.png.slice()], { type: "image/png" }));
    const { x, y } = cell.crop ?? crop;
    ctx.drawImage(
      frame,
      ...([x, y, crop.width, crop.height] as const),
      ...([cell.x, cell.y, cell.width, cell.height] as const),
    );
    if (cell.inset) {
      const { x, y, width, height } = cell.inset;
      // a line around it: its content goes on into the cell's otherwise. None outside the cell
      ctx.save();
      ctx.beginPath();
      ctx.rect(cell.x, cell.y, cell.width, cell.height);
      ctx.clip();
      ctx.fillRect(x - 2, y - 2, width + 4, height + 4);
      ctx.drawImage(frame, x, y, width, height);
      ctx.restore();
    }
    frame.close();
  }
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}

api.onJob((job) => {
  if (job.type === "cancel") {
    runs.get(job.jobId)?.cancel();
    return;
  }
  if (job.type === "strip") {
    const { jobId } = job;
    drawStrip(job.strip).then(
      (png) => api.reply({ type: "strip", jobId, png }),
      (e) => api.reply({ type: "fatal", jobId, message: describe(e).message }),
    );
    return;
  }
  const run = new Run(job, () => runs.delete(job.jobId));
  runs.set(job.jobId, run);
  run.start();
});
api.reply({ type: "ready" });
setInterval(() => api.reply({ type: "heartbeat" }), HEARTBEAT_INTERVAL_MS);
