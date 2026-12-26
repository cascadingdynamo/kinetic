/**
 * RenderHost: renders frames and exports MP4 in a hidden, sandboxed Electron window.
 *
 * Containment for AI-written component code (it runs in the host page's worker only):
 * - the window has no Node (sandbox, contextIsolation, no nodeIntegration in page or worker) and
 *   a preload that exposes only `hostApi` (onJob, reply, chunk, sample, sound, diagnostics);
 * - its own in-memory session serves the page from a custom scheme with a strict CSP
 *   (`connect-src 'none'`, scripts only from the app and blob:) and cancels every request whose
 *   scheme is not blob:, data: or that custom scheme (see request-filter.ts);
 * - the page's watchdog terminates a worker whose draw() freezes (see host/host.ts); clips it
 *   stopped stay disabled here until the component code or project.json changes.
 *
 * Liveness: the host page sends a heartbeat every second from its own main thread. If none
 * arrives for `heartbeatTimeoutMs` (`coldHeartbeatTimeoutMs` for the first window until the host
 * has drawn its first frame: Chromium holds the page while a cold GPU process starts), pending
 * jobs fail, the renderer is killed and a fresh window is loaded, without waiting for Electron's
 * render-process-gone (which can take over a minute on SteamOS while the system collects a core
 * dump). Silence is measured on a monotonic clock and ignored across a suspend (see liveness.ts).
 * A window that never becomes ready (frozen, or its process died) is retried with backoff, then
 * the host is marked broken and jobs fail with "render host failed to start".
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  fileNamed,
  jsonBytes,
  named,
  projectLength,
  quoted,
  SOUND_RATE,
  say,
} from "@kinetic/engine";
import { markMuted, type Problem, validateProject } from "@kinetic/project";
import { app, BrowserWindow, powerMonitor, type Session, session } from "electron";
import { DIAGNOSTICS_CHANNEL, type Diagnostics, initDiagnostics } from "../diagnostics/index.js";
import { RENDER_HOST_CSP } from "../host/csp.js";
import { type ComponentTable, tableAfterLoad } from "../shared/component-table.js";
import { meanDrift, PRINT_BYTES, unlikeFrames } from "../shared/frame-prints.js";
import type { ChangedBox } from "../shared/picture-motion.js";
import {
  clipRecovery,
  crashProblems,
  type DisabledClip,
  withCrashes,
} from "../shared/render-recovery.js";
import { type SoundCheck, soundCheck, soundKey } from "../shared/sound-check.js";
import { exportSoundProblems } from "../shared/sound-words.js";
import { MAX_REPLY_BYTES, pictureOf, validPng } from "../shared/worker-messages.js";
import type { ComponentInfo } from "../worker/describe-components.js";
import type {
  ClipBoundsMap,
  DrawCost,
  DrawNotice,
  ExportPairs,
  ExportSound,
  HostJob,
  HostReply,
  JobLimits,
  LoadPayload,
  StripPicture,
  VideoSpec,
} from "../worker/protocol.js";
import {
  CHUNK_CHANNEL,
  decodesEvery,
  exportFrames,
  JOB_CHANNEL,
  MAX_FULL_BYTES,
  REPLY_CHANNEL,
  SAMPLE_CHANNEL,
  SOUND_CHANNEL,
} from "../worker/protocol.js";
import {
  checkSpace,
  ExportRefusedError,
  framesAt,
  type HeardSound,
  hasOddSize,
  type LowSpace,
  type MixedInto,
  noEncoder,
  noSoundEncoder,
  noSpace,
  STALL_MS,
  soundOf,
  whyNotSaved,
} from "./export-checks.js";
import {
  CannotWriteError,
  type ClaimedPartial,
  type ClaimOptions,
  claimPartial,
  writeVideoChunk,
} from "./export-partial.js";
import { layoutOf } from "./frame-strip.js";
import { freeBytes, RESERVE } from "./free-space.js";
import { HostDiagnosticsRelay } from "./host-diagnostics.js";
import { HeartbeatMonitor, ReopenTimer, RestartPolicy } from "./liveness.js";
import { buildLoadPayload } from "./load-payload.js";
import { checkMp4, sampleReader } from "./mp4-check.js";
import { whyNotThrough, whyNotWrite } from "./output-guard.js";
import type { LoadedProject } from "./project-folder.js";
import { newerProjectHeader } from "./project-upgrade.js";
import { RenderRecovery, recoveryFile, verifiedDraw } from "./render-recovery.js";
import { RENDER_HOST_ALLOWED, RENDER_HOST_SCHEME, requestScheme } from "./request-filter.js";
import { registerSchemes } from "./schemes.js";
import { unlessStopped } from "./unless-stopped.js";
import { type ExportSounds, exportSounds } from "./waveform-files.js";

declare const __APP_VERSION__: string | undefined;

export { RENDER_HOST_SCHEME };

const MAX_CHUNK_BYTES = 16 * 1024 * 1024;
/** How much an export writes between two looks at the free space. */
const SPACE_EVERY = 64e6;
/** How long an answer of the encoder serves the export it was asked for: as long as a question to
    the user waits. Later ones ask again. */
const ENCODER_MS = 10 * 60_000;
/** Without the graphics hardware; the sound with the encoder that comes with Kinetic; whether the
    sound's encoder gave no answer. */
type Encoders = { software: boolean; soundAddOn?: true; soundUnchecked?: true };
/** The sound's length counts: some encoders can't end a very short one. */
const encoderKey = ({ width, height, fps }: VideoSpec, sound?: ExportSound) =>
  `${width} ${height} ${fps} ${sound?.length ?? ""}`;
const ORIGIN = `${RENDER_HOST_SCHEME}://host`;
/** The only files the custom scheme serves (from the folder holding the bundles). */
const SERVED: Record<string, string> = {
  "/host.html": "text/html; charset=utf-8",
  "/host.js": "text/javascript; charset=utf-8",
  "/render-worker.js": "text/javascript; charset=utf-8",
  "/sound-worker.js": "text/javascript; charset=utf-8",
  "/mediabunny-aac-encoder.worker.js": "text/javascript; charset=utf-8",
};

/** Must run before the app is ready. Importing this module does it automatically. */
export function registerRenderHostScheme(): void {
  registerSchemes();
}
if (typeof app?.isReady === "function" && !app.isReady()) registerRenderHostScheme();

/**
 * An export of a project 0 frames long (#273: its length matches the final clip, and it has
 * none): there is nothing to write, so it is refused before anything starts.
 */
export class NothingToExportError extends Error {
  readonly said =
    say`nothing to export: the project is 0 frames long (it has no clips). Add a clip, or set a length.`;
  constructor() {
    super();
    this.message = this.said;
    this.name = "NothingToExportError";
  }
}

/** The project can't be rendered, or load errors prevent exporting it. `problems` is the agents' complete list, a muted one
    marked with its reason (`markMuted` with the project's document), as every other answer's. */
export class RenderBlockedError extends Error {
  readonly problems: Problem[];
  /** `sounds`: its errors are the sounds that stopped an export or a measurement; the project itself can be drawn. */
  constructor(
    problems: Problem[],
    doc: unknown,
    readonly sounds = false,
    cannot = "The project cannot be rendered",
  ) {
    const first = problems.find((p) => p.severity === "error");
    super(`${cannot}: ${first?.message ?? "unknown problem"}`);
    this.name = "RenderBlockedError";
    this.problems = markMuted(problems, doc);
  }
}

export interface RenderHostOptions {
  /** Per-clip draw() budget before the watchdog stops it. Default 3000. */
  frameTimeoutMs?: number;
  /** Longest time loading, encoding or finishing a file may go without progress. Default 30000. */
  stallTimeoutMs?: number;
  /** Missing host page heartbeats for this long means the page is frozen. Default 5000. */
  heartbeatTimeoutMs?: number;
  /**
   * The heartbeat limit until the host has drawn its first frame. Default 30000 (as long as a
   * stall): on a cold start Chromium holds the page's main thread while the GPU process starts.
   */
  coldHeartbeatTimeoutMs?: number;
  /** Diagnostics to report to. Default: initDiagnostics({ proc: "main" }). */
  diagnostics?: Diagnostics;
}

/** What one job may ask for itself. */
export interface JobOptions {
  /** Longest time one component file's own code may take while it loads. Default: the host's
      `stallTimeoutMs`, as any other phase. */
  loadTimeoutMs?: number;
}

type Result = Extract<
  HostReply,
  { type: "frame" | "checked" | "done" | "inspected" | "strip" | "heard" | "measured" | "encoder" }
>;

interface ExportStream {
  recovery: string;
  /** The project's frame that is the file's frame 0. */
  first: number;
  spec: VideoSpec;
  out: string;
  handle: ClaimedPartial["handle"];
  frames: number;
  bytes: number;
  /** `bytes` at which to look at the free space again. */
  spaceAt: number;
  loaded: boolean;
  writing?: Promise<number>;
}

/** `compareAgain`: without a picture, whether another export may give one. */
interface Comparison {
  comparison: Uint8Array | null;
  compareAgain?: boolean;
  /** The same pairs at the video's own size, or why they weren't kept. */
  full?: FullPairs | NoFullPairs;
}

/** Each compared frame at the video's own size, as PNG, in the order of the frames asked for. */
export interface FullPairs {
  width: number;
  height: number;
  pairs: { drawn: Uint8Array; decoded: Uint8Array }[];
}

/** Why the pairs aren't there at full size. `busy`: other exports used the room. `newer`: a later
    comparison took their place. `again`: compared frames that another export can keep. */
export interface NoFullPairs {
  why: "large" | "busy" | "lost" | "newer";
  again: number[];
}

/** Collects the pairs as the page sends them. `room` counts what all running exports hold: together
    at most `MAX_FULL_BYTES`. */
function fullPairs(
  frames: readonly number[],
  { width, height }: VideoSpec,
  room: { bytes: number },
) {
  const sides = { drawn: new Map<number, Uint8Array>(), decoded: new Map<number, Uint8Array>() };
  const sizes = { drawn: new Map<number, number>(), decoded: new Map<number, number>() };
  let held = 0;
  let refused = false;
  const release = () => {
    room.bytes -= held;
    held = 0;
    for (const kept of Object.values(sides)) kept.clear();
  };
  const keep = (side: keyof typeof sides) => (frame: number, png: Uint8Array | "tooLarge") => {
    if (!frames.includes(frame)) return;
    if (png !== "tooLarge" && !validPng(png, { width, height })) return;
    const bytes = png === "tooLarge" ? Number.POSITIVE_INFINITY : png.byteLength;
    // also after a refusal: `again` needs every size
    sizes[side].set(frame, bytes);
    if (refused) return;
    if (png === "tooLarge" || room.bytes + bytes > MAX_FULL_BYTES) {
      refused = true;
      release();
      return;
    }
    held += bytes;
    room.bytes += bytes;
    sides[side].set(frame, new Uint8Array(png));
  };
  return {
    keep,
    release,
    /** All of them, or none. */
    all(): FullPairs | NoFullPairs {
      const pairs = frames.flatMap((frame) => {
        const [drawn, decoded] = [sides.drawn.get(frame), sides.decoded.get(frame)];
        return drawn && decoded ? [{ drawn, decoded }] : [];
      });
      if (pairs.length === frames.length) return { width, height, pairs };
      const sizeOf = (frame: number, lost: number) =>
        (sizes.drawn.get(frame) ?? lost) + (sizes.decoded.get(frame) ?? lost);
      if (frames.reduce((sum, frame) => sum + sizeOf(frame, 0), 0) <= MAX_FULL_BYTES)
        return { why: refused ? "busy" : "lost", again: [...frames] };
      let left = MAX_FULL_BYTES;
      const again = frames.filter((frame) => {
        const bytes = sizeOf(frame, Number.POSITIVE_INFINITY);
        if (bytes > left) return false;
        left -= bytes;
        return true;
      });
      return { why: "large", again };
    },
  };
}
type OnFull = ReturnType<ReturnType<typeof fullPairs>["keep"]>;
const TOO_LARGE = "The video is too large to decode every frame";

/** The frames of the file unlike the drawn ones (`unlikeFrames`), by the project's numbers; null:
    not checked. */
interface FrameCheck {
  unlikeFrames: number[] | null;
}

interface Pending {
  recovery: string;
  disabled: DisabledClip[];
  retries: Map<string, string>;
  files: string[];
  loading?: string | null;
  stream?: ExportStream;
  reader?: ReturnType<typeof sampleReader>;
  sounds?: ExportSounds;
  /** Only jobs that draw have a range. Its notice stays undefined until the load reply. */
  draw: { frame: number; last: number; notice?: DrawNotice | null } | undefined;
  /** Task 8 load problems of the project, reported along with the worker's. */
  loadProblems: Problem[];
  /** The project's document, for marking muted problems. */
  doc: unknown;
  problems: Problem[];
  /** Key prefix and hash for remembering watchdog skips. */
  project: string;
  hash: string;
  /** Clips the watchdog stopped in this job; in a `check`, on the frame it is at. */
  stopped: string[];
  resolve(r: Result): void;
  reject(e: Error): void;
  onProgress?: (done: number, total: number) => void;
  onChecked?: OnChecked;
  onFull?: OnFull;
}
/** `moved`: as the check's reply gives it (worker/protocol.ts), with `motion` only. */
type OnChecked = (
  frame: number,
  clipErrors: ClipError[],
  cost?: DrawCost,
  moved?: ChangedBox | null,
) => void;
type JobFailure = Error | ((pending: Pending) => Error);

function drawRange(job: HostJob): Pending["draw"] {
  if (job.type === "render") return { frame: job.frame, last: job.frame };
  if (job.type === "check") return { frame: job.first, last: job.last };
  if (job.type === "export") return { frame: job.first, last: job.first + job.video.total - 1 };
  return undefined;
}

/** Unattributed losses can name the requested frame or a verified module being loaded. */
function processGone(reason: string, draw: DrawNotice | undefined, job?: Pending): Error {
  if (!draw) {
    const frame =
      job?.draw && job.draw.frame <= job.draw.last ? ` for frame ${job.draw.frame}` : "";
    const file = job?.loading ? ` while loading ${quoted(job.loading)}` : "";
    return new Error(
      `render host process gone (${reason}); the job was not completed${frame}${file}`,
    );
  }
  const { frame, clipId, component } = draw;
  return new Error(
    say`render host process gone (${named(reason)}) while drawing clip ${quoted(clipId)} (${quoted(component)}) at frame ${frame}. Kinetic disabled this component. Change its code or choose Try again in Live Checks.`,
  );
}

/** The agents' complete list: the load's problems, then the worker's, a muted one marked with its
    reason (#15), never left out. */
const found = (p: LoadedProject, worker: Problem[]): Problem[] =>
  markMuted([...p.problems, ...worker], p.json);

const bundleDir = dirname(fileURLToPath(import.meta.url));
let instances = 0;

/** `stopped`: the clips the watchdog had stopped by then. */
const abortError = (stopped: string[] = []) =>
  Object.assign(new DOMException("The job was aborted", "AbortError"), { stopped });

export class RenderHost {
  private readonly ses: Session;
  private readonly partition: string;
  private win!: BrowserWindow;
  private ready: Promise<void> = Promise.resolve();
  private markReady: () => void = () => {};
  private readonly heartbeat: HeartbeatMonitor;
  private readonly restarts = new RestartPolicy();
  private readonly liveness: ReturnType<typeof setInterval>;
  private readonly onResume = () => this.heartbeat.reset();
  /** The current window has said "ready". */
  private windowReady = false;
  /** The delayed reopen (backoff), if one is scheduled. */
  private readonly reopening = new ReopenTimer();
  /** Set when the host gave up restarting its page; every job fails with it. */
  private broken: Error | undefined;
  private readonly pending = new Map<number, Pending>();
  private readonly relay: HostDiagnosticsRelay;
  private readonly recovery: RenderRecovery;
  /** Watchdog stops by project and clip, for a particular build, document and user retry. */
  private readonly skips = new Map<
    string,
    { hash: string; retry: string | undefined; jobId: number }
  >();
  /** The component table of each project, from its last load (`componentTable`). */
  private readonly tables = new Map<string, ComponentTable | null>();
  private readonly tableListeners = new Set<(dir: string, table: ComponentTable | null) => void>();
  private nextJob = 1;
  /** The bytes of pictures at full size that the running exports hold. */
  private readonly fullRoom = { bytes: 0 };
  private closed = false;
  /** Which encoders to use, so that one export request asks once: `exportMp4` takes the
      answer out. A new map for each page and GPU process: a try that they interrupt then notes its
      answer in a map nobody reads. */
  private encoders = new Map<string, { use: Encoders; until: number }>();
  private readonly onChildGone = (_e: unknown, { type }: { type: string }) => {
    if (type === "GPU") this.encoders = new Map();
  };

  private constructor(
    private readonly limits: { frameTimeoutMs: number; stallTimeoutMs: number },
    heartbeat: { timeoutMs: number; coldTimeoutMs: number },
    private readonly diag: Diagnostics,
  ) {
    this.relay = new HostDiagnosticsRelay(diag);
    this.recovery = new RenderRecovery(app.getPath("userData"), diag);
    this.heartbeat = new HeartbeatMonitor({ ...heartbeat, tickMs: 500 });
    powerMonitor.on("resume", this.onResume);
    app.on("child-process-gone", this.onChildGone);
    this.partition = `render-host-${++instances}`;
    this.ses = session.fromPartition(this.partition, { cache: false });
    this.ses.protocol.handle(RENDER_HOST_SCHEME, async (req) => {
      const path = new URL(req.url).pathname;
      const type = SERVED[path];
      if (!type) return new Response("not found", { status: 404 });
      const body = await readFile(join(bundleDir, path.slice(1)));
      return new Response(body, {
        headers: { "content-type": type, "content-security-policy": RENDER_HOST_CSP },
      });
    });
    this.ses.webRequest.onBeforeRequest((details, cb) => {
      const { scheme, allowed } = requestScheme(details.url, RENDER_HOST_ALLOWED);
      if (!allowed) this.diag.log("warn", "render host blocked a request", { scheme });
      cb({ cancel: !allowed });
    });
    this.ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    this.liveness = setInterval(() => this.checkHeartbeat(), 500);
  }

  private lastReply: { type: string; at: number } | undefined;

  /** It can't draw any more: its page kept failing. */
  get gaveUp(): boolean {
    return this.broken !== undefined;
  }

  static async start(opts: RenderHostOptions = {}): Promise<RenderHost> {
    await app.whenReady();
    const diag =
      opts.diagnostics ??
      initDiagnostics({
        proc: "main",
        appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev",
      });
    const host = new RenderHost(
      {
        frameTimeoutMs: opts.frameTimeoutMs ?? 3000,
        stallTimeoutMs: opts.stallTimeoutMs ?? STALL_MS,
      },
      {
        timeoutMs: opts.heartbeatTimeoutMs ?? 5000,
        coldTimeoutMs: opts.coldHeartbeatTimeoutMs ?? 30000,
      },
      diag,
    );
    host.openWindow();
    try {
      await host.ready;
    } catch (error) {
      await host.close();
      throw error;
    }
    return host;
  }

  /** Creates and loads a fresh host window; events of any older window are ignored. */
  private openWindow(): void {
    // Whatever opens a window now, a backoff reopen still pending must not open a second one.
    this.reopening.cancel();
    const win = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      webPreferences: {
        partition: this.partition,
        preload: join(bundleDir, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        sandbox: true,
        backgroundThrottling: false,
        spellcheck: false,
      },
    });
    this.win = win;
    const wc = win.webContents;
    const current = () => this.win === win;
    wc.on("preload-error", (_e, _path, err) => {
      if (current()) this.diag.log("error", "render host preload failed", { error: err.message });
    });
    wc.on("did-fail-load", (_e, code, desc) => {
      if (current()) this.diag.log("error", "render host page failed to load", { code, desc });
    });
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    wc.ipc.on(REPLY_CHANNEL, (_e, msg: HostReply) => {
      if (!current()) return;
      if (msg.type !== "heartbeat") this.lastReply = { type: String(msg.type), at: Date.now() };
      // Measure structured data before walking it. Pictures count their bytes, and video
      // chunks are only accepted on the positional write channel.
      if (
        msg.type === "done" &&
        [msg.drawn, msg.prints, msg.mixed].some((bytes) => bytes instanceof Uint8Array)
      ) {
        // Optional pixels may use the space left by the clip errors, never displace them.
        const { drawn, prints, mixed, ...done } = msg;
        let used = jsonBytes(done, MAX_REPLY_BYTES);
        if (used > MAX_REPLY_BYTES) {
          this.tooLarge(done);
          return;
        }
        const kept: { drawn?: Uint8Array; prints?: Uint8Array; mixed?: Uint8Array } = {};
        // the prints first: they are small, and check every frame
        for (const [key, bytes, what] of [
          ["prints", prints, "export frame check: no room for the prints"],
          ["mixed", mixed, "export sound check: no room for the print of the mix"],
          ["drawn", drawn, "export comparison: no room for the drawn frames"],
        ] as const) {
          if (!(bytes instanceof Uint8Array)) continue;
          if (bytes.byteLength <= MAX_REPLY_BYTES - used) {
            kept[key] = bytes;
            used += bytes.byteLength;
          } else this.diag.log("warn", what, { bytes: bytes.byteLength, used });
        }
        this.onReply({ ...done, ...kept });
        return;
      }
      const png =
        (msg.type === "frame" || msg.type === "strip" || msg.type === "full") &&
        msg.png instanceof Uint8Array
          ? msg.png
          : undefined;
      const prints =
        msg.type === "strip" && msg.prints instanceof Uint8Array ? msg.prints : undefined;
      const rest = png || prints ? { ...msg, png: null, prints: null } : msg;
      const bytes = (png?.byteLength ?? 0) + (prints?.byteLength ?? 0);
      if (jsonBytes(rest, MAX_REPLY_BYTES) + bytes > MAX_REPLY_BYTES) {
        // a picture nothing depends on: never at the export's cost
        if (msg.type === "full") this.pending.get(msg.jobId)?.onFull?.(msg.frame, "tooLarge");
        else this.tooLarge(msg);
      } else this.onReply(msg);
    });
    wc.ipc.handle(
      CHUNK_CHANNEL,
      (_e, id: number, position: number, bytes: Uint8Array) =>
        current() && this.chunk(id, position, bytes),
    );
    wc.ipc.handle(SAMPLE_CHANNEL, async (_e, id: number, position: number, length: number) => {
      const reader = current() && this.pending.get(id)?.reader;
      if (!reader) return null;
      try {
        const bytes = await reader.range(position, length);
        return this.pending.has(id) ? bytes : null;
      } catch {
        this.stop(id, new Error("The export sample is unavailable"));
        return null;
      }
    });
    wc.ipc.handle(
      SOUND_CHANNEL,
      async (_e, id: number, asset: unknown, position: unknown, length: unknown) =>
        (current() &&
          (await this.pending
            .get(id)
            ?.sounds?.piece(asset, position, length, this.limits.stallTimeoutMs))) ||
        null,
    );
    wc.ipc.on(DIAGNOSTICS_CHANNEL, (_e, msg: unknown) => {
      if (current()) this.relay.accept(msg, (id) => this.pending.has(id));
    });
    wc.on("render-process-gone", (_e, details) => {
      if (!current()) return;
      // The crash report itself comes from the diagnostics capture (app "render-process-gone").
      this.diag.log("error", "render host process gone", { reason: details.reason });
      // A page that dies before it is ready counts as a failed start: backoff, then give up.
      const decision = this.restarts.lost(this.windowReady);
      if (decision.action === "give-up") {
        this.markBroken("crashed before becoming ready, repeatedly");
        return;
      }
      // One process may serve several jobs. Count a loss once per build, and leave unrelated
      // projects alone when we have a validated draw.
      const active = new Map<Pending, DrawNotice>();
      const unknown = new Set<string>();
      if (details.reason !== "clean-exit") {
        for (const p of this.pending.values()) {
          if (!p.recovery) continue;
          const draw = verifiedDraw(p.doc, p.draw?.notice);
          if (draw && !p.disabled.some(({ error }) => error.component === draw.component)) {
            active.set(p, draw);
            this.recovery.lost(p.recovery, draw);
          } else unknown.add(p.recovery);
        }
        if (!active.size) for (const file of unknown) this.recovery.lost(file, undefined);
      }
      this.replaceWindow(
        (p) => processGone(details.reason, active.get(p), active.size ? undefined : p),
        decision.delayMs,
      );
    });

    this.windowReady = false;
    this.heartbeat.newPage();
    const releaseOld = this.markReady;
    this.ready = new Promise<void>((res, rej) => {
      this.markReady = res;
      win.loadURL(`${ORIGIN}/host.html`).catch(rej);
    });
    this.ready.catch(() => {});
    // Anyone waiting on the old page now waits for this one (see run()).
    releaseOld();
  }

  /** The page is gone, and its jobs with it. */
  private failPending(err: JobFailure): void {
    this.encoders = new Map();
    for (const [id, p] of [...this.pending]) {
      this.finish(id);
      p.reject(typeof err === "function" ? err(p) : err);
    }
    this.relay.endAll();
  }

  /** Fails every pending job with `err` and swaps in a fresh window (after `delayMs`). */
  private replaceWindow(err: JobFailure, delayMs = 0): void {
    this.failPending(err);
    const old = this.win;
    if (this.closed) return;
    if (delayMs <= 0) {
      this.openWindow();
    } else {
      // Jobs arriving meanwhile wait for the window opened after the delay (see run()).
      const releaseOld = this.markReady;
      this.ready = new Promise<void>((res) => {
        this.markReady = res;
      });
      releaseOld();
      this.reopening.schedule(delayMs, () => {
        if (!this.closed && !this.broken) this.openWindow();
      });
    }
    if (!old.isDestroyed()) old.destroy();
  }

  private markBroken(attempts: string): void {
    this.reopening.cancel();
    this.broken = new Error(`render host failed to start: its page ${attempts}`);
    this.diag.log("error", "render host gave up restarting its page", {});
    this.failPending(this.broken);
    if (!this.win.isDestroyed()) this.win.destroy();
    const releaseOld = this.markReady;
    this.ready = Promise.resolve();
    releaseOld();
  }

  private checkHeartbeat(): void {
    if (this.closed || this.broken || this.reopening.pending) return;
    const silence = this.heartbeat.tick();
    if (silence === undefined) return;
    const silentMs = Math.round(silence);
    const wasReady = this.windowReady;
    const wc = this.win.webContents;
    const pid = wc.isDestroyed() ? 0 : wc.getOSProcessId();
    // shortcut: diagnostic for #570 (Windows stalls): what the page did last; drop once understood
    const last = this.lastReply && {
      type: this.lastReply.type,
      ago: Date.now() - this.lastReply.at,
    };
    this.diag.log("error", "render host stopped responding", {
      silentMs,
      pending: this.pending.size,
      mainLagMs: Math.round(this.heartbeat.lagMs),
      ...(last ? { last } : {}),
    });
    this.diag
      .reportCrash({
        kind: "renderer-gone",
        proc: "host",
        message: `Render host stopped responding (no heartbeat for ${silentMs} ms); it was restarted`,
        details: { reason: "unresponsive", silentMs, pendingJobs: this.pending.size },
      })
      .catch(() => {});
    if (pid > 0) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
    const decision = this.restarts.lost(wasReady);
    if (decision.action === "give-up") {
      this.markBroken("never became ready after repeated restarts");
      return;
    }
    this.replaceWindow(
      new Error(
        `render host stopped responding (no heartbeat for ${silentMs} ms); the job was not completed`,
      ),
      decision.delayMs,
    );
  }

  private finish(jobId: number): Pending | undefined {
    const p = this.pending.get(jobId);
    this.pending.delete(jobId);
    p?.sounds?.close();
    this.relay.endJob(jobId);
    return p;
  }

  private stop(id: number, err: Error): void {
    const pending = this.finish(id);
    if (!pending) return;
    const wc = this.win.webContents;
    if (!wc.isDestroyed()) wc.send(JOB_CHANNEL, { type: "cancel", jobId: id });
    pending.reject(err);
  }

  /** One write at a time through the claimed handle. A job ID cannot select a pathname. */
  private async chunk(id: number, position: number, bytes: Uint8Array): Promise<boolean> {
    const stream = this.pending.get(id)?.stream;
    if (!stream) return false;
    const { width, height, total } = stream.spec;
    // Allow raw pictures plus container and per-packet overhead. Never allow a sparse seek
    // beyond the largest file this particular job could reasonably produce.
    const limit = Math.min(2 ** 40, MAX_CHUNK_BYTES + total * (width * height * 4 + 65536));
    if (
      !stream.loaded ||
      stream.writing ||
      !(bytes instanceof Uint8Array) ||
      !bytes.length ||
      bytes.length > MAX_CHUNK_BYTES ||
      !Number.isSafeInteger(position) ||
      position < 0 ||
      position > stream.bytes ||
      position + bytes.length > limit
    ) {
      this.stop(id, new Error("The render host sent an invalid video chunk"));
      return false;
    }
    try {
      stream.writing = this.write(stream, position, bytes);
      stream.bytes = await stream.writing;
      return this.pending.has(id);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "write failed";
      this.stop(
        id,
        error instanceof ExportRefusedError
          ? error
          : Object.assign(
              new CannotWriteError(say`cannot write ${fileNamed(stream.out)}: ${named(code)}`),
              { code },
            ),
      );
      return false;
    } finally {
      delete stream.writing;
    }
  }

  /** Writes a chunk, unless the drive is down to the reserve: other programs need room too. */
  private async write(stream: ExportStream, position: number, bytes: Uint8Array): Promise<number> {
    if (stream.bytes >= stream.spaceAt) {
      stream.spaceAt = stream.bytes + SPACE_EVERY;
      const free = await freeBytes(dirname(stream.out));
      if (free !== undefined && free < RESERVE) throw noSpace(free, "writing");
    }
    return writeVideoChunk(stream.handle, position, bytes, stream.bytes);
  }

  /** A reply over `MAX_REPLY_BYTES`: its job fails, nothing of it is used. */
  private tooLarge(msg: HostReply): void {
    this.diag.log("warn", "render host reply too large: dropped", { type: String(msg.type) });
    const id = "jobId" in msg ? msg.jobId : undefined;
    const p = typeof id === "number" ? this.pending.get(id) : undefined;
    if (!p || typeof id !== "number") return;
    this.stop(id, new Error("The render worker sent a reply too large to use"));
  }

  private onReply(msg: HostReply): void {
    if (msg.type === "heartbeat") {
      this.heartbeat.beat();
      return;
    }
    if (msg.type === "ready") {
      this.heartbeat.beat();
      this.windowReady = true;
      this.restarts.ready();
      this.markReady();
      return;
    }
    const p = this.pending.get(msg.jobId);
    if (!p) return;
    if (msg.type === "full") {
      p.onFull?.(msg.frame, msg.png);
      return;
    }
    if (
      p.reader &&
      msg.type !== "fatal" &&
      ((msg.type !== "strip" && msg.type !== "heard") || !p.reader.complete())
    ) {
      this.stop(msg.jobId, new Error("Incomplete export comparison"));
      return;
    }
    // Any further reply for this job supersedes its previous draw, including a watchdog skip.
    if (p.draw?.notice) p.draw.notice = null;
    switch (msg.type) {
      case "loading":
        p.loading = msg.file !== null && p.files.includes(msg.file) ? msg.file : null;
        return;
      case "slow-draw":
        if (p.draw?.notice !== undefined) {
          p.draw.notice =
            msg.draw?.frame === p.draw.frame && p.draw.frame <= p.draw.last ? msg.draw : null;
        }
        return;
      case "loaded": {
        p.loading = null;
        if (p.draw) p.draw.notice = null;
        for (const problem of msg.problems) p.problems.push(problem);
        const table = tableAfterLoad([...p.loadProblems, ...msg.problems], msg.components);
        if (p.stream) {
          // Only after the component definitions arrive can main validate their props.
          const { problems } = validateProject(
            p.doc,
            new Map([...BUILTIN_COMPONENTS, ...(table ?? [])]),
            BUILTIN_MODIFIERS,
          );
          const all = [...p.loadProblems, ...p.problems];
          if (
            all.some((x) => x.severity === "error") ||
            problems.some((x) => x.severity === "error")
          ) {
            this.stop(
              msg.jobId,
              new RenderBlockedError(
                all.some((x) => x.severity === "error") ? all : [...all, ...problems],
                p.doc,
              ),
            );
          } else p.stream.loaded = true;
        }
        this.tables.set(p.project, table);
        for (const l of [...this.tableListeners]) l(p.project, table);
        return;
      }
      case "progress":
        if (
          !p.stream?.loaded ||
          msg.total !== p.stream.spec.total ||
          msg.done !== p.stream.frames + 1 ||
          msg.done > msg.total
        ) {
          this.stop(msg.jobId, new Error("The render host sent invalid export progress"));
          return;
        }
        p.stream.frames = msg.done;
        if (p.draw) p.draw.frame++;
        this.heartbeat.warm();
        p.onProgress?.(msg.done, msg.total);
        return;
      case "measuring":
        p.onProgress?.(msg.done, msg.total);
        return;
      case "checked":
        this.heartbeat.warm();
        if (p.draw) p.draw.frame++;
        p.stopped.length = 0; // they are in its clip errors
        p.onChecked?.(
          msg.frame,
          withCrashes(msg.clipErrors, p.disabled, msg.frame),
          msg.cost,
          msg.moved,
        );
        if (!msg.ended) return;
        this.finish(msg.jobId);
        p.resolve(msg);
        return;
      case "skipped":
        if (typeof msg.clipId === "string") {
          const key = `${p.project}\0${msg.clipId}`;
          // A job from before a retry can finish after the new one stopped the same clip.
          if ((this.skips.get(key)?.jobId ?? 0) < msg.jobId)
            this.skips.set(key, {
              hash: p.hash,
              retry: p.retries.get(msg.clipId),
              jobId: msg.jobId,
            });
          p.stopped.push(msg.clipId);
        }
        return;
      case "fatal":
        this.finish(msg.jobId);
        p.reject(
          msg.blocked
            ? new RenderBlockedError(
                [...p.loadProblems, ...p.problems, ...(msg.problems ?? [])],
                p.doc,
                msg.sounds,
              )
            : // without a place: it would be this line, whatever failed in the page (failed-calls.ts)
              Object.assign(new Error(msg.message), { stack: `Error: ${msg.message}` }),
        );
        return;
      case "done":
        if (
          !p.stream?.loaded ||
          p.stream.writing ||
          msg.frames !== p.stream.spec.total ||
          p.stream.frames !== p.stream.spec.total
        ) {
          this.stop(
            msg.jobId,
            new Error(
              `The export ended after ${p.stream?.frames ?? 0} of ${p.stream?.spec.total ?? 0} frames`,
            ),
          );
          return;
        }
        this.heartbeat.warm();
        this.finish(msg.jobId);
        p.resolve(msg);
        return;
      case "frame":
        this.heartbeat.warm();
        this.finish(msg.jobId);
        p.resolve({ ...msg, clipErrors: withCrashes(msg.clipErrors, p.disabled, p.draw?.frame) });
        return;
      case "inspected":
      case "strip":
      case "heard":
      case "measured":
      case "encoder":
        this.finish(msg.jobId);
        p.resolve(msg);
        return;
    }
  }

  private async payload(p: LoadedProject): Promise<LoadPayload> {
    const load = await buildLoadPayload(p);
    if (!load) throw new RenderBlockedError(p.problems, p.json);
    return load;
  }

  /** Watchdog skips still valid for this code and project.json (a clip can freeze on its props);
      drops the project's older entries. */
  private skipsFor(project: string, current: string, retries: Map<string, string>): string[] {
    const out: string[] = [];
    const prefix = `${project}\0`;
    for (const [key, stop] of this.skips) {
      if (!key.startsWith(prefix)) continue;
      const clip = key.slice(prefix.length);
      const retry = retries.get(clip);
      if (stop.hash === current && (!retry || retry === stop.retry)) out.push(clip);
      else this.skips.delete(key);
    }
    return out;
  }

  private checkRecovery(file: string, doc: unknown, exporting: boolean) {
    const state = file ? this.recovery.read(file) : undefined;
    const { disabled, retries } = clipRecovery(doc, state);
    if (state?.unknown === 2 || (exporting && disabled.length))
      throw new RenderBlockedError(crashProblems(state, disabled), doc);
    return { disabled, retries };
  }

  /** `signal` stops the job, also while it waits for the page: the result is an `abortError`. */
  private async run(
    p: LoadedProject,
    load: LoadPayload,
    job: (jobId: number, limits: JobLimits) => HostJob,
    signal?: AbortSignal,
    o: JobOptions & {
      stream?: ExportStream;
      reader?: ReturnType<typeof sampleReader>;
      sounds?: ExportSounds;
      onProgress?: ((done: number, total: number) => void) | undefined;
      onChecked?: OnChecked;
      onFull?: OnFull | undefined;
    } = {},
  ): Promise<{ result: Promise<Result>; problems: Problem[] }> {
    if (this.closed) throw new Error("render host is closed");
    // A crash while waiting replaces `ready` with the new window's promise: wait for the current one.
    let onAbort = () => {};
    const aborted = new Promise<void>((res) => {
      onAbort = res;
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    let ready: Promise<void>;
    do {
      ready = this.ready;
      if (!signal?.aborted) await Promise.race([ready, aborted]);
      if (signal?.aborted) throw abortError();
    } while (ready !== this.ready);
    signal?.removeEventListener("abort", onAbort);
    if (this.closed) throw new Error("render host is closed");
    if (this.broken) throw this.broken;
    const project = resolve(p.dir);
    const hash = createHash("sha256")
      .update(JSON.stringify([load.componentCode, load.project]))
      .digest("hex");
    const jobId = this.nextJob++;
    const limits: JobLimits = {
      ...this.limits,
      files: p.componentFiles,
      loadTimeoutMs: o.loadTimeoutMs ?? this.limits.stallTimeoutMs,
      skip: [],
    };
    const request = job(jobId, limits);
    const recovery =
      request.type === "strip" ||
      request.type === "compare" ||
      request.type === "listen" ||
      request.type === "measure" ||
      request.type === "try-encoder"
        ? ""
        : (o.stream?.recovery ?? recoveryFile(project, load.componentCode));
    const { disabled, retries } = this.checkRecovery(recovery, p.json, !!o.stream);
    if ("skip" in request) {
      const skip = new Set(this.skipsFor(project, hash, retries));
      for (const { error } of disabled) skip.add(error.clipId);
      request.skip.push(...skip);
    }
    const problems: Problem[] = [];
    const stopped: string[] = [];
    let stop = () => {};
    const result = new Promise<Result>((res, rej) => {
      stop = () => this.stop(jobId, abortError(stopped));
      this.pending.set(jobId, {
        recovery,
        disabled,
        retries,
        files: p.componentFiles,
        draw: drawRange(request),
        loadProblems: p.problems,
        doc: p.json,
        problems,
        project,
        hash,
        stopped,
        resolve: res,
        reject: rej,
        ...(o.stream ? { stream: o.stream } : {}),
        ...(o.reader ? { reader: o.reader } : {}),
        ...(o.sounds ? { sounds: o.sounds } : {}),
        ...(o.onProgress ? { onProgress: o.onProgress } : {}),
        ...(o.onChecked ? { onChecked: o.onChecked } : {}),
        ...(o.onFull ? { onFull: o.onFull } : {}),
      });
    });
    signal?.addEventListener("abort", stop, { once: true });
    result.catch(() => {}).finally(() => signal?.removeEventListener("abort", stop));
    try {
      this.win.webContents.send(JOB_CHANNEL, request);
    } catch (error) {
      this.finish(jobId)?.reject(
        error instanceof Error ? error : new Error("Could not start rendering"),
      );
    }
    return { result, problems };
  }

  /**
   * The props each component of the project at `dir` declares, from the last time a job loaded it
   * (spec §4.1: published after each compile, for the operations' context). Null when its
   * components failed to compile, or no job has loaded it yet.
   */
  componentTable(dir: string): ComponentTable | null {
    return this.tables.get(resolve(dir)) ?? null;
  }

  /** Calls `listener` each time a job loads a project, with its new table. Returns the unsubscribe. */
  onComponentTable(listener: (dir: string, table: ComponentTable | null) => void): () => void {
    this.tableListeners.add(listener);
    return () => this.tableListeners.delete(listener);
  }

  /**
   * Loads the project in the worker without drawing: the full validation (props against the
   * components' schemas, assets) and a plain-data description of every component's props.
   */
  async inspect(
    p: LoadedProject,
    signal?: AbortSignal,
    o?: JobOptions,
  ): Promise<{ problems: Problem[]; components: Record<string, ComponentInfo> }> {
    const load = await this.payload(p);
    const { result, problems } = await this.run(
      p,
      load,
      (jobId, limits) => ({ type: "inspect", jobId, load, ...limits }),
      signal,
      o,
    );
    const r = await result;
    if (r.type !== "inspected") throw new Error("render host sent an unexpected reply");
    return { problems: found(p, problems), components: r.components };
  }

  /** Stopped by `signal`, it rejects with an AbortError whose `stopped` names the clips that froze
      until then: they stay disabled, so a next try gets past them. `saved`: what to draw, read
      from `p` before; left out, it is read now. */
  async renderFrame(
    p: LoadedProject,
    frame: number,
    signal?: AbortSignal,
    o?: JobOptions,
    saved?: LoadPayload,
  ): Promise<{
    png: Uint8Array;
    problems: Problem[];
    clipErrors: ClipError[];
    bounds: ClipBoundsMap;
  }> {
    const load = saved ?? (await this.payload(p));
    const { result, problems } = await this.run(
      p,
      load,
      (jobId, limits) => ({ type: "render", jobId, load, frame, ...limits }),
      signal,
      o,
    );
    const r = await result;
    if (r.type !== "frame") throw new Error("render host sent an unexpected reply");
    if (!validPng(r.png, pictureOf(load.project)))
      throw new Error(`Frame ${frame} came back as an invalid picture`);
    return {
      png: new Uint8Array(r.png),
      problems: found(p, problems),
      clipErrors: r.clipErrors,
      bounds: r.bounds,
    };
  }

  /**
   * Draws the frames `first` to `last` in one job and makes no picture: `onChecked` gets each one's
   * clip errors as it is done, and how long drawing it took; with `motion` also which part of the
   * frame changed since the one before. From `until` on
   * (as `Date.now()`) no new frame is started, but one is always drawn. Stopped by `signal`, it
   * rejects as `renderFrame` does, about the frame it was at.
   */
  async checkFrames(
    p: LoadedProject,
    range: { first: number; last: number; until: number; motion?: true },
    onChecked: OnChecked,
    signal?: AbortSignal,
    o?: JobOptions,
  ): Promise<void> {
    const load = await this.payload(p);
    const { result } = await this.run(
      p,
      load,
      (jobId, limits) => ({ type: "check", jobId, load, ...range, ...limits }),
      signal,
      { ...o, onChecked },
    );
    await result;
  }

  /** Puts frames that are drawn already into one labelled picture (frame-strip.ts). */
  async strip(p: LoadedProject, strip: StripPicture, signal?: AbortSignal): Promise<Uint8Array> {
    // the same load as the frames had: with another, `run` would forget the clips that froze
    const load = await this.payload(p);
    const job = (jobId: number): HostJob => ({ type: "strip", jobId, strip });
    const { result } = await this.run(p, load, job, signal);
    const r = await result;
    if (r.type !== "strip") throw new Error("render host sent an unexpected reply");
    if (!validPng(r.png, { width: strip.width, height: strip.height }))
      throw new Error("The strip came back as an invalid picture");
    return new Uint8Array(r.png);
  }

  /** The video is saved without its comparison: the cause goes to the log, never to the agent. */
  private noComparison(error: string, compareAgain: boolean): Comparison {
    this.diag.log("warn", "export comparison unavailable", { error, compareAgain });
    return { comparison: null, compareAgain };
  }

  /** Every frame is saved unchecked: the cause goes to the log, never to the agent. */
  private noFrameCheck(error: string): FrameCheck {
    this.diag.log("warn", "export frame check unavailable", { error });
    return { unlikeFrames: null };
  }

  /** No project code, write channel or paths accompany the read-only comparison job. It decodes
      every frame to check it against its print (`prints`), and draws the `pairs` asked for. */
  private async compareExport(
    p: LoadedProject,
    load: LoadPayload,
    stream: ExportStream,
    asked: { pairs?: ExportPairs; drawn?: Uint8Array; prints?: Uint8Array },
    signal?: AbortSignal,
    onFull?: OnFull,
  ): Promise<Partial<Comparison> & FrameCheck> {
    const { handle, bytes: size, first, spec: video } = stream;
    const { pairs, drawn, prints } = asked;
    let compared: Comparison | undefined;
    let checked: FrameCheck | undefined;
    if (pairs && !drawn) compared = this.noComparison("The drawn frames didn't arrive", true);
    else if (
      pairs &&
      (!(drawn instanceof Uint8Array) || drawn.byteLength !== pairs.width * pairs.height * 4)
    )
      compared = this.noComparison("The drawn frames have the wrong size", false);
    if (!decodesEvery(video.total, size)) checked = this.noFrameCheck(TOO_LARGE);
    else if (!(prints instanceof Uint8Array) || prints.byteLength !== video.total * PRINT_BYTES)
      checked = this.noFrameCheck("The prints of the drawn frames didn't arrive");
    const draws = pairs && drawn && !compared ? { pairs, drawn } : {};
    // nothing left to decode
    if (checked && !draws.pairs) return { ...compared, ...checked };
    const reader = sampleReader(handle, size);
    const cancel = new AbortController();
    const every = !checked;
    // shortcut: a fixed allowance per decoded frame; measure real exports before tightening it
    const allowed =
      this.limits.stallTimeoutMs +
      (every ? 20 * video.total : 0) +
      // each pair is also made a picture at full size
      1000 * (draws.pairs?.frames.length ?? 0);
    const timer = setTimeout(() => cancel.abort(), allowed);
    const stop = signal ? AbortSignal.any([signal, cancel.signal]) : cancel.signal;
    const { win } = this;
    const started = Date.now();
    try {
      const { result } = await this.run(
        p,
        load,
        (jobId) => ({ type: "compare", jobId, every, first, video, size, ...draws }),
        stop,
        { reader, onFull },
      );
      const reply = await result;
      if (reply.type !== "strip") throw new Error("render host sent an unexpected reply");
      if (draws.pairs)
        compared = validPng(reply.png, draws.pairs)
          ? { comparison: new Uint8Array(reply.png as Uint8Array) }
          : this.noComparison("The comparison came back as an invalid picture", false);
      if (!checked && prints) {
        const decoded = reply.prints;
        const fits = decoded instanceof Uint8Array && decoded.byteLength === prints.byteLength;
        checked = fits
          ? { unlikeFrames: unlikeFrames(prints, decoded, video.total).map((f) => first + f) }
          : this.noFrameCheck("The prints of the decoded frames didn't arrive");
        this.diag.log("info", "export frame check", {
          frames: video.total,
          ms: Date.now() - started,
          unlike: checked.unlikeFrames?.length ?? null,
          // how far this encoder is steadily off, in brightness levels
          drift: fits ? Math.round(meanDrift(prints, decoded) * 100) / 100 : null,
        });
      }
    } catch (error) {
      // Failure to decode affects the comparison only. Closing or canceling stops publication.
      if (signal?.aborted || this.closed) throw error;
      const why = cancel.signal.aborted
        ? "The comparison took too long"
        : error instanceof Error
          ? error.message
          : String(error);
      // a page that died was replaced, or is about to be; any other failure would come again
      const again = cancel.signal.aborted || this.win !== win || this.reopening.pending;
      if (draws.pairs) compared = this.noComparison(why, again);
      checked ??= this.noFrameCheck(why);
    } finally {
      clearTimeout(timer);
      await reader.drain();
    }
    return { ...compared, ...(checked ?? { unlikeFrames: null }) };
  }

  /** What the sound of the checked file is, against the print of the mix; null when that can't be
      found out, which goes to the log. Like `compareExport`, the job gets no project code or paths. */
  private async listenTo(
    p: LoadedProject,
    load: LoadPayload,
    { handle, bytes: size, first, spec }: ExportStream,
    { length: samples }: ExportSound,
    mixSilent: boolean,
    mixed: Uint8Array | undefined,
    signal?: AbortSignal,
  ): Promise<HeardSound | null> {
    const seconds = samples / SOUND_RATE;
    const reader = sampleReader(handle, size, seconds);
    // shortcut: a fixed allowance, 20 times faster than it plays; measure slow computers before
    // tightening it
    const late = AbortSignal.timeout(this.limits.stallTimeoutMs + Math.ceil(50 * seconds));
    const started = Date.now();
    try {
      if (!(mixed instanceof Uint8Array)) throw new Error("The print of the mix didn't arrive");
      const { result } = await this.run(
        p,
        load,
        (jobId) => ({ type: "listen", jobId, size, samples, mixed }),
        signal ? AbortSignal.any([signal, late]) : late,
        { reader },
      );
      const reply = await result;
      if (reply.type !== "heard") throw new Error("render host sent an unexpected reply");
      const { silent, unlike } = reply;
      const wronglySilent = silent && !mixSilent;
      this.diag.log("info", "export sound check", {
        seconds: Math.round(seconds),
        ms: Date.now() - started,
        silent,
        wronglySilent,
        unlike: unlike.length,
      });
      return { silent, wronglySilent, unlike: framesAt(unlike, first, spec) };
    } catch (error) {
      // the video is there: only who cancels or closes stops it
      if (signal?.aborted || this.closed) throw error;
      this.diag.log("warn", "export sound check unavailable", {
        error: late.aborted ? "It took too long" : String(error),
      });
      return null;
    } finally {
      await reader.drain();
    }
  }

  /**
   * Measures the sound of the saved project `p`, mixed as an export would, and never changes
   * anything. The app, agents and the command line all ask here, with what `loadProjectFolder` read
   * and no check of their own: it refuses (`RenderBlockedError`) only a project that can't be read
   * and a sound that is heard and can't be used. Nothing else matters to a sound: not a missing
   * picture, not a component that doesn't build. `onProgress`: seconds of sound. `key`: what the
   * answer was measured from (`soundKey`).
   */
  async measureSound(
    p: LoadedProject,
    o: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
  ): Promise<{ check: SoundCheck; key: string }> {
    const { signal, onProgress } = o;
    const refused = (problems: Problem[], sounds: boolean) =>
      new RenderBlockedError(problems, p.json, sounds, "The sound can't be measured");
    if (signal?.aborted) throw abortError();
    const loadErrors = p.problems.filter((x) => x.severity === "error");
    // a file that is only `null` was read, and validating says what is wrong with it
    if (p.json === null && loadErrors.length > 0) throw refused(p.problems, false);
    const { project, problems } = validateProject(p.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    // which components there are only the worker knows
    if (!project)
      throw refused(
        problems.filter((x) => x.code !== "unknown-component"),
        false,
      );
    const sound = soundOf(project);
    if (!sound) return { check: soundCheck(project, null), key: soundKey(project, {}) };
    const heard = new Set(sound.items.map((item) => item.clipId));
    const used = new Set(sound.items.map((item) => item.asset));
    const wrong = [
      ...problems.filter(
        ({ code, clipId = "" }) =>
          (code === "unknown-asset" || code === "asset-kind-mismatch") && heard.has(clipId),
      ),
      ...loadErrors.filter(({ asset }) => asset !== undefined && used.has(asset)),
    ];
    const { stallTimeoutMs } = this.limits;
    // The page can name missing files alongside damaged ones. Only the loader knows why access failed.
    if (wrong.some(({ code }) => code !== "missing-asset-file")) {
      const stalled = new Map<string, "slow">();
      for (const id of p.silentSounds ?? []) if (used.has(id)) stalled.set(id, "slow");
      wrong.push(...exportSoundProblems(project.assets, stalled, stallTimeoutMs / 1000, "measure"));
      throw refused(wrong, true);
    }
    // a disk that is gone can keep this for good
    const sounds = await unlessStopped(exportSounds(p, stallTimeoutMs), signal);
    const key = soundKey(project, sounds.tokens);
    try {
      const { result } = await this.run(
        // a refusal for a sound then names nothing else that is wrong
        { ...p, problems: [] },
        // nothing of the project is loaded for it
        { project: p.json, componentCode: "", assets: [] },
        (jobId) => ({
          type: "measure",
          jobId,
          sound,
          fps: project.settings.fps,
          assets: project.assets.map(({ id, path }) => ({ id, path })),
          stallTimeoutMs,
        }),
        signal,
        { sounds, onProgress },
      );
      const r = await result;
      if (r.type !== "measured") throw new Error("render host sent an unexpected reply");
      return { check: soundCheck(project, r), key };
    } catch (e) {
      throw e instanceof RenderBlockedError ? refused(e.problems, true) : e;
    } finally {
      sounds.close();
    }
  }

  /** The video an export of `range` makes, or why the project has none. */
  private exportSpec(p: LoadedProject, range?: { first: number; last: number }) {
    // A newer file has only a version header. Its timeline length is unknown.
    const header = newerProjectHeader(p.json);
    if (header) {
      const { problems } = validateProject(header, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
      throw new RenderBlockedError(problems, header);
    }
    const valid = validateProject(p.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    if (!valid.project || p.problems.some((x) => x.severity === "error"))
      throw new RenderBlockedError(
        [...p.problems, ...(!valid.project ? valid.problems : [])],
        p.json,
      );
    const recovery = recoveryFile(p.dir, p.componentCode ?? "");
    this.checkRecovery(recovery, p.json, true);
    const length = projectLength(valid.project);
    if (length === 0) throw new NothingToExportError();
    const { first, last } = range ?? { first: 0, last: length - 1 };
    // who asks for a range has refused a wrong one in its own words
    if (![first, last].every(Number.isSafeInteger) || first < 0 || first > last || last >= length)
      throw new Error("Invalid export range");
    const { width, height, fps } = valid.project.settings;
    return {
      recovery,
      first,
      last,
      video: { width, height, fps, total: last - first + 1 },
      sound: soundOf(valid.project, { first, last }),
    };
  }

  /**
   * The checks before an export (#442), without making a file: throws what `exportMp4` would when
   * the export can't start (`ExportRefusedError` for want of room or of an encoder). For a question
   * put before the export; `exportMp4` checks again by itself. `out`: left out while its drive may
   * not be looked at. The answer: which encoders to use, and what is known when room may run short.
   */
  async checkExport(
    p: LoadedProject,
    out: string | undefined,
    range?: { first: number; last: number },
    signal?: AbortSignal,
  ): Promise<Encoders & { space?: LowSpace }> {
    const { video, sound } = this.exportSpec(p, range);
    const to = out === undefined ? undefined : resolve(out);
    const asar = to === undefined ? null : await whyNotThrough(to, p.dir);
    if (asar) throw new CannotWriteError(asar);
    return this.beforeStart(p, to, video, sound, signal);
  }

  private async beforeStart(
    p: LoadedProject,
    out: string | undefined,
    video: VideoSpec,
    sound: ExportSound | undefined,
    signal?: AbortSignal,
  ) {
    const space = out === undefined ? undefined : await checkSpace(out, video, !!sound);
    const use = await this.encodersFor(p, video, sound, signal);
    return { ...use, ...(space ? { space } : {}) };
  }

  /** Has the page try the encoder. No answer is no refusal: the export then finds out. */
  private async encodersFor(
    p: LoadedProject,
    video: VideoSpec,
    sound: ExportSound | undefined,
    signal?: AbortSignal,
  ) {
    if (hasOddSize(video)) throw noEncoder(video);
    const started = Date.now();
    const { encoders } = this;
    const known = encoders.get(encoderKey(video, sound));
    if (known && started < known.until) return known.use;
    const keep = (use: Encoders) => {
      encoders.set(encoderKey(video, sound), { use, until: Date.now() + ENCODER_MS });
      return use;
    };
    let answer: Extract<Result, { type: "encoder" }>;
    try {
      // nothing of the project is loaded for it
      const load = { project: p.json, componentCode: "", assets: [] };
      const job = (jobId: number): HostJob => ({
        type: "try-encoder",
        jobId,
        video,
        ...(sound ? { sound } : {}),
      });
      const r = await (await this.run(p, load, job, signal)).result;
      if (r.type !== "encoder") throw new Error("render host sent an unexpected reply");
      answer = r;
    } catch (error) {
      if (signal?.aborted || this.closed) throw error;
      this.diag.log("warn", "export encoder check unavailable", { error: String(error) });
      return keep({ software: false, ...(sound ? { soundUnchecked: true } : {}) });
    }
    const { software, failed = false, errors } = answer;
    const use = { software, ...(answer.soundAddOn ? { soundAddOn: true as const } : {}) };
    const heard = answer.sound ? { sound: answer.sound } : {};
    const told = { ...video, ...use, failed, ...heard, errors, ms: Date.now() - started };
    this.diag.log(errors.length ? "warn" : "info", "export encoder check", told);
    if (failed) throw noEncoder(video);
    if (answer.sound === "failed") throw noSoundEncoder();
    return keep({ ...use, ...(answer.sound === "unclear" ? { soundUnchecked: true } : {}) });
  }

  /** Every frame number given and answered is the project's; the file itself starts at 0. */
  async exportMp4(
    p: LoadedProject,
    outPath: string,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
    /** Runs once the video is written, right before it gets its name (`ClaimOptions`), in place of
        the second `whyNotWrite`: who gives it asks that in it. */
    beforeRename?: ClaimOptions["beforeRename"],
    compare?: readonly number[],
    /** The frames to export, both included. Left out: all of them. */
    range?: { first: number; last: number },
    /** The project's files as `buildLoadPayload` and `exportSounds` took them before. Left out:
        taken now. */
    saved?: { load: LoadPayload; sounds: ExportSounds },
  ): Promise<
    {
      problems: Problem[];
      clipErrors: ClipError[];
      /** What checkMp4 found the file to be: `bytes` long, with one video track,
          and a sound track when `sound` isn't null. */
      video?: VideoSpec & { bytes: number };
      /** What was mixed into it; null: there was nothing to hear, so it has no sound track. */
      sound?: MixedInto | null;
      /** Set when room could have run short, and when it was encoded without the graphics hardware
          or its sound's encoder gave no answer (`checkWarnings`). */
      space?: LowSpace;
      software?: true;
      soundUnchecked?: true;
    } & Partial<Comparison & FrameCheck>
  > {
    const { recovery, first, last, video, sound } = this.exportSpec(p, range);
    const frames = compare === undefined ? undefined : exportFrames(compare, { first, last });
    const pairs = frames ? { ...layoutOf(2 * frames.length, video, 2), frames } : undefined;
    const full = frames && fullPairs(frames, video, this.fullRoom);
    const out = resolve(outPath);
    const partial = `${out}.partial`;
    const folder = dirname(out);
    const asar = await whyNotThrough(out, p.dir);
    if (asar) throw new CannotWriteError(asar);
    // Fail before rendering anything if the file cannot be written.
    let drive: number;
    try {
      const there = await stat(folder);
      if (!there.isDirectory()) throw new Error("not a folder");
      await access(folder, constants.W_OK);
      drive = there.dev;
    } catch (e) {
      const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      throw new CannotWriteError(
        say`cannot write ${fileNamed(out)}: the folder ${fileNamed(folder)} is missing or not writable (${named(why)})`,
      );
    }
    const spareProject = async () => {
      const why = await whyNotWrite(out, p);
      if (why) throw new CannotWriteError(why);
      return "replace" as const;
    };
    await spareProject();
    const { software, soundAddOn, soundUnchecked, space } = await this.beforeStart(
      p,
      out,
      video,
      sound,
      signal,
    );
    this.encoders.delete(encoderKey(video, sound));
    // Removes the .partial a killed export left (only ours), or says why it can't start.
    let claimed: Awaited<ReturnType<typeof claimPartial>>;
    try {
      claimed = await claimPartial(out, {
        // again: the project may have changed while this was drawn
        beforeRename: beforeRename ?? spareProject,
      });
    } catch (e) {
      const known = await whyNotSaved(out, drive, e);
      if (known) throw known;
      if ((e as Error).message.startsWith("cannot write")) throw e;
      const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      throw new CannotWriteError(
        say`cannot write ${fileNamed(out)}: ${fileNamed(partial)} can't be replaced (${named(why)})`,
      );
    }
    const stream: ExportStream = {
      recovery,
      first,
      spec: video,
      out,
      handle: claimed.handle,
      frames: 0,
      bytes: 0,
      spaceAt: SPACE_EVERY,
      loaded: false,
    };
    try {
      if (signal?.aborted) throw abortError();
      const load = saved?.load ?? (await this.payload(p));
      const started = await this.run(
        p,
        load,
        (jobId, limits) => ({
          type: "export",
          jobId,
          load,
          first,
          video,
          ...(sound ? { sound } : {}),
          ...(software ? { software } : {}),
          ...(soundAddOn ? { soundAddOn } : {}),
          ...limits,
          ...(pairs ? { pairs } : {}),
        }),
        signal,
        {
          onProgress,
          stream,
          // a disk that is gone can keep this for good
          sounds:
            saved?.sounds ??
            (await unlessStopped(exportSounds(p, this.limits.stallTimeoutMs), signal)),
          onFull: full?.keep("drawn"),
        },
      );
      const r = await started.result;
      if (r.type !== "done") throw new Error("render host sent an unexpected reply");
      if (signal?.aborted) throw abortError();
      if (!sound !== !r.sound) throw new Error("render host sent an unexpected reply");
      const verify = async (length: number) => {
        // Another process may have lost this component while we encoded the video.
        this.checkRecovery(recovery, p.json, true);
        if (length !== stream.bytes)
          throw new Error("The video changed during export. Nothing was saved.");
        await checkMp4(claimed.handle, length, video, { sound: r.sound, signal });
      };
      const decode = pairs !== undefined || r.prints !== undefined;
      let compared: Partial<Comparison> & FrameCheck = decode
        ? { unlikeFrames: null }
        : this.noFrameCheck(
            decodesEvery(video.total, stream.bytes)
              ? "The prints of the drawn frames didn't arrive"
              : TOO_LARGE,
          );
      let heard = null as HeardSound | null;
      const listen = async () => {
        if (sound && r.sound)
          heard = await this.listenTo(p, load, stream, sound, r.sound.silent, r.mixed, signal);
      };
      const sample = decode
        ? async (length: number) => {
            await verify(length);
            await listen();
            const asked = {
              ...(pairs ? { pairs, ...(r.drawn ? { drawn: r.drawn } : {}) } : {}),
              ...(r.prints ? { prints: r.prints } : {}),
            };
            compared = await this.compareExport(
              p,
              load,
              stream,
              asked,
              signal,
              full?.keep("decoded"),
            );
          }
        : sound &&
          (async (length: number) => {
            await verify(length);
            await listen();
          });
      const untouched = await claimed.finish(out, signal, verify, sample);
      if (!untouched) {
        const touched = "The video file was touched after its frames were read";
        // faults that were found stay; only a clean result can't be trusted
        if (heard && !heard.wronglySilent && heard.unlike.length === 0) {
          this.diag.log("warn", "export sound check unavailable", { error: touched });
          heard = null;
        }
        if (compared.comparison) compared = { ...compared, ...this.noComparison(touched, true) };
        if (compared.unlikeFrames?.length === 0)
          compared = { ...compared, ...this.noFrameCheck(touched) };
      }
      const kept = compared.comparison ? full?.all() : undefined;
      if (kept && "why" in kept)
        this.diag.log("warn", "export comparison: not kept at full size", { ...kept });
      return {
        problems: found(p, started.problems),
        clipErrors: r.clipErrors,
        video: { ...video, bytes: stream.bytes },
        sound:
          sound && r.sound
            ? { clips: sound.items.length, cut: r.sound.cut, broken: r.sound.broken, heard }
            : null,
        ...(space ? { space } : {}),
        ...(software ? { software } : {}),
        ...(soundUnchecked ? { soundUnchecked } : {}),
        ...compared,
        ...(kept ? { full: kept } : {}),
      };
    } catch (e) {
      // removes <out>.partial only if it is still our file
      await stream.writing?.catch(() => {});
      await claimed.discard();
      throw (await whyNotSaved(out, drive, e)) ?? e;
    } finally {
      full?.release();
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.liveness);
    this.reopening.cancel();
    powerMonitor.off("resume", this.onResume);
    app.off("child-process-gone", this.onChildGone);
    this.markReady();
    const err = new Error("render host is closed");
    for (const [id, p] of [...this.pending]) {
      this.finish(id);
      p.reject(err);
    }
    this.relay.endAll();
    if (!this.win.isDestroyed()) this.win.destroy();
  }
}
