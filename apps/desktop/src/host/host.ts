/**
 * Render host page (hidden window). Owns one render worker per job, relays messages to main and
 * runs the watchdog: a clip whose draw() does not finish in time gets its worker terminated, a
 * fresh worker reloads the project, and the clip is skipped (drawn as a placeholder) from then on
 * (main remembers it across jobs until the component code or project.json changes). A component
 * file whose own code doesn't end makes the project unrenderable, with that file named. Any other phase that makes no
 * progress for `stallTimeoutMs` fails the job. A heartbeat tells main this page itself is alive.
 */
import { type ClipError, quoted, sampleAtFrame, say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { PRINT_BYTES, PRINT_CANVAS } from "../shared/frame-prints.js";
import { SlowDraw } from "../shared/render-recovery.js";
import { SoundPrinter, unlikeMoments } from "../shared/sound-prints.js";
import { release, SoundFiles } from "../shared/sound-reader.js";
import { exportSoundProblems } from "../shared/sound-words.js";
import {
  type Expected,
  pictureOf,
  workerMessage,
  workerStopped,
} from "../shared/worker-messages.js";
import { checkLoad, clipErrorsOf } from "../shared/worker-words.js";
import {
  type DiagMessage,
  decodesEvery,
  disabledMessage,
  type FromWorker,
  HEARTBEAT_INTERVAL_MS,
  type HostJob,
  type HostReply,
  type StripPicture,
  type VideoSpec,
  type WorkerClipError,
  watchdogMessage,
} from "../worker/protocol.js";
import { type VideoEncoderBackend, WebCodecsMp4Encoder } from "./encoder.js";
import { checkEncoder } from "./encoder-check.js";
import { exportSamples, exportSound, printer } from "./export-comparison.js";
import { BadSoundsError, ExportMix, placesFor, secondsFor } from "./export-mix.js";
import type { HostApi } from "./host-api.js";

const api = (window as unknown as { hostApi: HostApi }).hostApi;

const describe = (e: unknown) =>
  e instanceof Error
    ? { message: e.message, ...(e.stack ? { stack: e.stack } : {}) }
    : { message: String(e) };

/** Running jobs by id (insertion order: the last one is the newest). */
const runs = new Map<number, Pick<Run, "cancel">>();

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

type Job = Exclude<HostJob, { type: "cancel" | "strip" | "compare" | "listen" | "try-encoder" }>;

/** The render host's rule for its skips (`skipsFor` in `main/render-host.ts`). */
const until = say`its code or project.json changes`;

class Run {
  private worker: Worker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly notice = new SlowDraw();
  private readonly skip: Set<string>;
  /** Clips the watchdog stopped during this job (they already have a "stopped" clip error). */
  private readonly newSkips = new Set<string>();
  private readonly watchdogErrors: ClipError[] = [];
  private problems: Problem[] | undefined;
  private encoder: VideoEncoderBackend | undefined;
  private mix: ExportMix | undefined;
  /** The export waits for a sound now. */
  private hearing = false;
  /** Pieces of sounds that main hasn't answered yet. */
  private asked = 0;
  private drawn: OffscreenCanvasRenderingContext2D | undefined;
  /** The prints of the frames drawn so far, for main's check of every frame of the file. */
  private prints: { print: ReturnType<typeof printer>; bytes: Uint8Array } | undefined;
  private readonly errors = new Map<string, ClipError>();
  private readonly picture: ReturnType<typeof pictureOf>;
  private readonly files: Set<string>;
  private readonly drawing = new Set<string>();
  private readonly loading = new Set<string | undefined>();
  private phase: Expected = "load";
  /** The project's frame to draw next, in a `check` or an `export`. */
  private next = 0;
  private ended = false;

  constructor(
    private readonly job: Job,
    private readonly onEnd: () => void,
  ) {
    this.skip = new Set(job.skip);
    this.picture = pictureOf(job.load.project);
    this.files = new Set(job.files);
    if (job.type === "render") this.next = job.frame;
    if (job.type === "check" || job.type === "export") this.next = job.first;
  }

  start(): void {
    const worker = new Worker("render-worker.js", { type: "module" });
    this.worker = worker;
    this.phase = "load";
    this.loading.clear();
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      if (this.worker !== worker) return;
      try {
        this.handle(workerMessage(e.data, this.phase, this.next, this.picture, this.files));
      } catch (err) {
        this.fatal((err as Error).message);
      }
    };
    worker.onerror = (e) => {
      if (this.worker !== worker) return;
      e.preventDefault();
      this.fatal(workerStopped(e.message || "unknown error"));
    };
    this.stallGuard("loading the project");
    const reads = this.job.type === "check" && this.job.motion;
    worker.postMessage({ type: "load", ...this.job.load, ...(reads ? { readsPixels: true } : {}) });
  }

  cancel(): void {
    this.end();
  }

  private reply(m: HostReply): void {
    if (!this.ended) api.reply(m);
  }

  private arm(ms: number, fn: () => void): void {
    this.disarm();
    this.timer = setTimeout(fn, ms);
  }

  /** Fails the job if the current phase makes no progress within stallTimeoutMs. */
  private stallGuard(phase: string): void {
    const ms = this.job.stallTimeoutMs;
    this.arm(ms, () => this.fatal(`rendering made no progress for ${ms} ms while ${phase}`));
  }

  /** The same for one sound, but not while main reads: it limits each read from the disk itself. */
  private soundGuard(): void {
    if (this.asked > 0) this.disarm();
    else this.stallGuard("reading a sound");
    this.hearing = true;
  }

  private async askSound(asset: string, position: number, length: number) {
    // it can also be for a sound that nobody waits for any more: then other work has the timer
    const guard = () => this.hearing && this.soundGuard();
    this.asked++;
    guard();
    try {
      return await api.sound(this.job.jobId, asset, position, length);
    } finally {
      this.asked--;
      guard();
    }
  }

  private disarm(): void {
    this.hearing = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.notice.clear();
  }

  private end(): void {
    if (this.ended) return;
    void this.encoder?.cancel().catch(() => {});
    this.mix?.close();
    this.disarm();
    this.worker?.terminate();
    this.worker = undefined;
    this.ended = true;
    this.onEnd();
  }

  private fatal(message: string, blocked = false, problems?: Problem[], sounds = false): void {
    this.reply({
      type: "fatal",
      jobId: this.job.jobId,
      message,
      ...(blocked ? { blocked } : {}),
      ...(problems ? { problems } : {}),
      ...(sounds ? { sounds } : {}),
    });
    this.end();
  }

  /** Names the component file whose own code doesn't end. */
  private loadGuard(file: string): void {
    const ms = this.job.loadTimeoutMs;
    this.arm(ms, () => {
      const message = say`${quoted(file)} didn't finish loading in ${ms / 1000} s: a loop that never ends, or slow code outside draw`;
      log(this.job.jobId, "warn", "stopped a component that didn't finish loading", { file });
      this.fatal(message, true, [
        { severity: "error", code: "component-build", message, path: [], file },
      ]);
    });
  }

  private handle(m: FromWorker): void {
    const { jobId } = this.job;
    switch (m.type) {
      case "diag":
        api.diagnostics({
          ...m.msg,
          payload: { ...m.msg.payload, proc: "worker" },
          jobId,
        } as DiagMessage & { jobId: number });
        return;
      case "loading":
        if (this.loading.has(m.file) || this.loading.has(undefined)) {
          this.fatal("The render worker sent an invalid message");
          return;
        }
        this.loading.add(m.file);
        this.reply({ type: "loading", jobId, file: m.file ?? null });
        if (m.file === undefined) this.stallGuard("loading the project");
        else this.loadGuard(m.file);
        return;
      case "loaded": {
        this.phase = "busy";
        if (!m.components) {
          this.fatal("The render worker sent an invalid message");
          return;
        }
        const { projectLoaded, problems } = checkLoad(
          m.problems,
          this.job.load.project,
          m.components,
        );
        if (!this.problems || problems.some((p) => p.severity === "error")) {
          this.problems = problems;
          this.reply({ type: "loaded", jobId, problems, components: m.components });
        }
        if (this.job.type === "inspect") {
          this.reply({ type: "inspected", jobId, components: m.components });
          this.end();
          return;
        }
        if (!projectLoaded) {
          this.fatal("The project cannot be rendered", true);
          return;
        }
        if (this.job.type === "export") {
          // Main decides whether the reported problems block output. Do not start encoding them.
          if (problems.some((p) => p.severity === "error")) {
            this.end();
            return;
          }
          if (!this.encoder) {
            void this.startEncoder(this.job);
            return;
          }
        }
        this.draw(this.job);
        return;
      }
      case "drawing":
        if (this.drawing.has(m.clipId) || this.skip.has(m.clipId)) {
          this.fatal("The render worker sent an invalid message");
          return;
        }
        this.drawing.add(m.clipId);
        this.arm(this.job.frameTimeoutMs, () => this.restart(m.clipId, m.component, m.frame));
        // If this process dies, only main can say which draw was in progress.
        this.notice.start(m, (draw) => this.reply({ type: "slow-draw", jobId, draw }));
        return;
      case "drew":
        this.phase =
          this.job.type === "render" ? "frame" : this.job.type === "check" ? "checked" : "bitmap";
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
      case "frame":
        this.phase = "busy";
        void this.pictureReply(m);
        return;
      case "bitmap":
        this.phase = "busy";
        void this.encode(m);
        return;
      case "fatal":
        this.fatal(workerStopped(m.message));
        return;
    }
  }

  private async pictureReply(m: Extract<FromWorker, { type: "frame" }>): Promise<void> {
    try {
      const image = await createImageBitmap(new Blob([m.png.slice()], { type: "image/png" }));
      const matches = image.width === this.picture.width && image.height === this.picture.height;
      image.close();
      if (!matches) throw new Error();
    } catch {
      this.fatal(`Frame ${m.frame} came back as an invalid picture`);
      return;
    }
    this.reply({
      type: "frame",
      jobId: this.job.jobId,
      png: m.png,
      clipErrors: this.clipErrors(m.clipErrors),
      bounds: m.bounds,
    });
    this.end();
  }

  private encoderFailed(error: unknown) {
    if (error instanceof BadSoundsError) {
      const { assets } = this.job.load.project as { assets: { id: string; path: string }[] };
      this.fatal(
        error.message,
        true,
        exportSoundProblems(assets, error.sounds, this.job.stallTimeoutMs / 1000),
        true,
      );
      return;
    }
    // of the picture's encoder and the sound's, nothing says which it was
    this.fatal(
      say`The video file couldn't be encoded (${quoted(describe(error).message)}). Try the export again.`,
    );
  }

  /** A missing comparison never discards an otherwise successful export. */
  private drawnLost(error: unknown): void {
    this.drawn = undefined;
    log(this.job.jobId, "warn", "export comparison: the drawn frames were lost", {
      error: describe(error).message,
    });
  }

  /** Missing prints never discard an otherwise successful export either. */
  private printsLost(error: unknown): void {
    this.prints = undefined;
    log(this.job.jobId, "warn", "export frame check: the prints were lost", {
      error: describe(error).message,
    });
  }

  private async startEncoder(job: Extract<Job, { type: "export" }>): Promise<void> {
    this.stallGuard("starting the encoder");
    if (job.pairs) {
      try {
        this.drawn = stripContext(job.pairs);
      } catch (error) {
        this.drawnLost(error);
      }
    }
    const { total } = job.video;
    // main checks no longer a video frame by frame: it needs no prints
    if (decodesEvery(total)) {
      try {
        this.prints = { print: printer(), bytes: new Uint8Array(total * PRINT_BYTES) };
      } catch (error) {
        this.printsLost(error);
      }
    }
    this.encoder = new WebCodecsMp4Encoder(async (position, data) => {
      if (this.ended || !(await api.chunk(job.jobId, position, data)))
        throw new Error("The export was stopped");
    });
    try {
      if (job.sound) {
        this.mix = new ExportMix(
          job.sound,
          new SoundFiles(
            (asset, at, length) => this.askSound(asset, at, length),
            undefined,
            placesFor(job.sound),
            secondsFor(job.sound),
          ),
          () => this.soundGuard(),
        );
        await this.mix.open();
        this.stallGuard("starting the encoder");
      }
      const samples = job.sound?.length;
      await this.encoder.start(job.video, {
        ...(job.software ? { software: true } : {}),
        ...(samples === undefined ? {} : { samples }),
        ...(job.soundAddOn ? { soundAddOn: true } : {}),
      });
      if (!this.ended) this.draw(job);
    } catch (error) {
      this.encoderFailed(error);
    }
  }

  private async encode(m: Extract<FromWorker, { type: "bitmap" }>): Promise<void> {
    const { job, encoder } = this;
    try {
      if (job.type !== "export" || !encoder) throw new Error("The export was stopped");
      for (const e of this.clipErrors(m.clipErrors)) {
        const key = `${e.clipId}\0${e.kind}`;
        if (!this.errors.has(key)) this.errors.set(key, e);
      }
      if (job.pairs && this.drawn) {
        const cell = job.pairs.cells[2 * job.pairs.frames.indexOf(this.next)];
        if (cell) {
          try {
            this.drawn.drawImage(m.bitmap, cell.x, cell.y, cell.width, cell.height);
          } catch (error) {
            this.drawnLost(error);
          }
          await sendFull(job, this.next, (c) => c.drawImage(m.bitmap, 0, 0));
          if (this.ended) return;
        }
      }
      if (this.prints) {
        try {
          const { bitmap } = m;
          const draw = (c: OffscreenCanvasRenderingContext2D) =>
            c.drawImage(bitmap, 0, 0, PRINT_CANVAS, PRINT_CANVAS);
          this.prints.print(draw, this.prints.bytes, (this.next - job.first) * PRINT_BYTES);
        } catch (error) {
          this.printsLost(error);
        }
      }
      await encoder.addFrame(m.bitmap, this.next - job.first);
      if (job.sound && this.mix) {
        const { fps } = job.video;
        const until = sampleAtFrame(this.next + 1, fps) - job.sound.start;
        for (let more = true; more && !this.ended; ) {
          this.stallGuard("mixing the sound");
          const block = await this.mix.next(until);
          this.stallGuard("encoding the sound");
          if (block && !this.ended) await encoder.addSound(block.left, block.right);
          if (block) release([block.left, block.right]);
          more = block !== null;
        }
      }
    } catch (error) {
      this.encoderFailed(error);
      return;
    } finally {
      m.bitmap.close();
    }
    if (this.ended) return;
    const total = job.video.total;
    const done = ++this.next - job.first;
    this.reply({ type: "progress", jobId: job.jobId, done, total });
    if (done < total) {
      this.draw(job);
      return;
    }
    this.stallGuard("finishing the file");
    try {
      const { delay } = await encoder.finish();
      this.encoder = undefined;
      let drawn: Uint8Array | undefined;
      if (!this.ended && job.pairs && this.drawn) {
        try {
          const { data } = this.drawn.getImageData(0, 0, job.pairs.width, job.pairs.height);
          if (this.drawn.isContextLost()) throw new Error("The canvas was lost");
          drawn = new Uint8Array(data.buffer);
        } catch (error) {
          this.drawnLost(error);
        }
      }
      this.reply({
        type: "done",
        jobId: job.jobId,
        frames: done,
        clipErrors: [...this.errors.values()],
        ...(this.mix
          ? {
              sound: {
                delay,
                cut: this.mix.cut,
                silent: this.mix.print.silent,
                broken: this.mix.brokenOff(job.video.fps),
              },
              mixed: this.mix.print.bytes,
            }
          : {}),
        ...(drawn ? { drawn } : {}),
        ...(this.prints ? { prints: this.prints.bytes } : {}),
      });
      this.end();
    } catch (error) {
      this.encoderFailed(error);
    }
  }

  /** Tells the worker what to draw, once it has the project. */
  private draw(job: Exclude<Job, { type: "inspect" }>): void {
    this.phase = "draw";
    this.drawing.clear();
    this.stallGuard("starting the frame");
    const how = { skip: [...this.skip], frameTimeoutMs: job.frameTimeoutMs };
    this.worker?.postMessage(
      job.type === "render"
        ? { type: "render", frame: job.frame, ...how }
        : job.type === "check"
          ? {
              type: "check",
              first: this.next,
              last: job.last,
              ...how,
              ...(job.motion ? { motion: true as const } : {}),
            }
          : { type: "bitmap", frame: this.next, measure: false, ...how },
    );
  }

  private checked(m: Extract<FromWorker, { type: "checked" }>): void {
    const { frame, clipErrors, cost } = m;
    const { job } = this;
    if (job.type !== "check") return;
    this.stallGuard("drawing the next frame");
    this.next = frame + 1;
    this.phase = "draw";
    this.drawing.clear();
    // asked here, where no component code runs
    const ended = frame >= job.last || Date.now() >= job.until;
    this.reply({
      type: "checked",
      jobId: job.jobId,
      frame,
      clipErrors: this.clipErrors(clipErrors),
      ended,
      ...(cost ? { cost } : {}),
      ...("moved" in m ? { moved: m.moved } : {}),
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
    this.disarm();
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

function stripContext({ width, height }: Pick<StripPicture, "width" | "height">) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  ctx.fillStyle = "#303030";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 17px sans-serif";
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

/** Only the host page places labels. Project code never draws into this canvas. */
function labelCell(
  ctx: OffscreenCanvasRenderingContext2D,
  cell: StripPicture["crop"],
  right: StripPicture["crop"] | undefined,
  label: string,
) {
  const room = (right && right.y === cell.y ? right.x : ctx.canvas.width) - cell.x - 8;
  ctx.save();
  ctx.translate(cell.x, cell.y - 8);
  // not fillText's own limit: Chromium then puts some labels beside their place
  ctx.scale(Math.min(1, room / ctx.measureText(label).width), 1);
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

async function stripPng(ctx: OffscreenCanvasRenderingContext2D) {
  const blob = await ctx.canvas.convertToBlob({ type: "image/png" });
  if (ctx.isContextLost()) throw new Error("The strip canvas was lost");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Sends one frame at its own size, without loss. A failure costs only the look at full size. */
async function sendFull(
  { jobId, video: { width, height } }: { jobId: number; video: VideoSpec },
  frame: number,
  draw: (ctx: OffscreenCanvasRenderingContext2D) => void,
) {
  try {
    // no alpha: over black, as the encoder flattens it
    const ctx = new OffscreenCanvas(width, height).getContext("2d", { alpha: false });
    if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
    draw(ctx);
    api.reply({ type: "full", jobId, frame, png: await stripPng(ctx) });
  } catch (error) {
    log(jobId, "warn", "export comparison: a frame at full size was lost", {
      error: describe(error).message,
    });
  }
}

async function drawStrip({ width, height, crop, cells }: StripPicture): Promise<Uint8Array> {
  const ctx = stripContext({ width, height });
  // one by one: 16 decoded 4K frames would take half a gigabyte
  for (const [i, cell] of cells.entries()) {
    labelCell(ctx, cell, cells[i + 1], cell.label);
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
  return stripPng(ctx);
}

/** Reads a checked export through the job's own channel. */
const readerOf = (jobId: number) => async (position: number, length: number) => {
  const bytes = await api.sample(jobId, position, length);
  if (!bytes) throw new Error("The export sample is unavailable");
  return bytes;
};

async function listenTo(
  { jobId, size, samples, mixed }: Extract<HostJob, { type: "listen" }>,
  signal: AbortSignal,
) {
  const print = new SoundPrinter(samples);
  await exportSound({ size, samples, signal, read: readerOf(jobId) }, (left, right) =>
    print.add(left, right),
  );
  const unlike: number[] = [];
  let rested = performance.now();
  for (const moments of unlikeMoments(mixed, print.bytes)) {
    unlike.push(...moments);
    if (performance.now() - rested < 100) continue;
    // a long sound takes seconds: the page must stay alive for main, and hear a cancel
    await new Promise((done) => setTimeout(done));
    signal.throwIfAborted();
    rested = performance.now();
  }
  return { silent: print.silent, unlike };
}

async function compareExport(
  { jobId, every, pairs, drawn, first, video, size }: Extract<HostJob, { type: "compare" }>,
  signal: AbortSignal,
) {
  const ctx = pairs && drawn ? stripContext(pairs) : undefined;
  if (ctx && pairs && drawn)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(drawn), pairs.width, pairs.height), 0, 0);
  const print = every ? printer() : undefined;
  const prints = every ? new Uint8Array(video.total * PRINT_BYTES) : undefined;
  await exportSamples(
    {
      video,
      size,
      frames: every
        ? Array.from({ length: video.total }, (_, i) => i)
        : (pairs?.frames.map((f) => f - first) ?? []),
      signal,
      read: readerOf(jobId),
    },
    async (at, sample) => {
      if (print && prints)
        print((c) => sample.draw(c, 0, 0, PRINT_CANVAS, PRINT_CANVAS), prints, at * PRINT_BYTES);
      const frame = first + at;
      const i = pairs ? 2 * pairs.frames.indexOf(frame) : -1;
      if (!ctx || !pairs || i < 0) return;
      const left = pairs.cells[i];
      const right = pairs.cells[i + 1];
      if (!left || !right) throw new Error("Missing frame pair");
      labelCell(ctx, left, right, `${frame} drawn`);
      labelCell(ctx, right, pairs.cells[i + 2], `${frame} MP4`);
      sample.draw(ctx, right.x, right.y, right.width, right.height);
      await sendFull({ jobId, video }, frame, (c) => sample.draw(c, 0, 0));
    },
  );
  return { png: ctx ? await stripPng(ctx) : null, ...(prints ? { prints } : {}) };
}

api.onJob((job) => {
  if (job.type === "cancel") {
    runs.get(job.jobId)?.cancel();
    return;
  }
  if (
    job.type === "strip" ||
    job.type === "compare" ||
    job.type === "listen" ||
    job.type === "try-encoder"
  ) {
    const { jobId } = job;
    const stop = new AbortController();
    runs.set(jobId, {
      cancel: () => {
        runs.delete(jobId);
        stop.abort();
      },
    });
    const answer: Promise<HostReply> =
      job.type === "try-encoder"
        ? checkEncoder(job.video, stop.signal, undefined, job.sound?.length).then((r) => ({
            type: "encoder",
            jobId,
            ...r,
          }))
        : job.type === "listen"
          ? listenTo(job, stop.signal).then((r) => ({ type: "heard", jobId, ...r }))
          : (job.type === "strip"
              ? drawStrip(job.strip).then((png) => ({ png }))
              : compareExport(job, stop.signal)
            ).then((r) => ({ type: "strip", jobId, ...r }));
    answer.then(
      (r) => {
        if (runs.delete(jobId)) api.reply(r);
      },
      (e) => {
        if (runs.delete(jobId)) api.reply({ type: "fatal", jobId, message: describe(e).message });
      },
    );
    return;
  }
  const run = new Run(job, () => runs.delete(job.jobId));
  runs.set(job.jobId, run);
  run.start();
});
api.reply({ type: "ready" });
setInterval(() => api.reply({ type: "heartbeat" }), HEARTBEAT_INTERVAL_MS);
