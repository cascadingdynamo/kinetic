/**
 * RenderHost: renders frames and exports MP4 in a hidden, sandboxed Electron window.
 *
 * Containment for AI-written component code (it runs in the host page's worker only):
 * - the window has no Node (sandbox, contextIsolation, no nodeIntegration in page or worker) and
 *   a preload that exposes only `hostApi` (onJob, reply, diagnostics);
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
  say,
} from "@kinetic/engine";
import { markMuted, type Problem, validateProject } from "@kinetic/project";
import { app, BrowserWindow, powerMonitor, type Session, session } from "electron";
import { DIAGNOSTICS_CHANNEL, type Diagnostics, initDiagnostics } from "../diagnostics/index.js";
import { RENDER_HOST_CSP } from "../host/csp.js";
import { type ComponentTable, tableAfterLoad } from "../shared/component-table.js";
import type { ComponentInfo } from "../worker/describe-components.js";
import type {
  ClipBoundsMap,
  DrawCost,
  HostJob,
  HostReply,
  JobLimits,
  LoadPayload,
  StripPicture,
} from "../worker/protocol.js";
import { JOB_CHANNEL, REPLY_CHANNEL } from "../worker/protocol.js";
import { CannotWriteError, type ClaimOptions, claimPartial, writeVideo } from "./export-partial.js";
import { HostDiagnosticsRelay } from "./host-diagnostics.js";
import { HeartbeatMonitor, ReopenTimer, RestartPolicy } from "./liveness.js";
import { buildLoadPayload } from "./load-payload.js";
import { whyNotWrite } from "./output-guard.js";
import type { LoadedProject } from "./project-folder.js";
import { newerProjectHeader } from "./project-upgrade.js";
import { RENDER_HOST_ALLOWED, RENDER_HOST_SCHEME, requestScheme } from "./request-filter.js";
import { registerSchemes } from "./schemes.js";

declare const __APP_VERSION__: string | undefined;

export { RENDER_HOST_SCHEME };

/** The most a reply from the render host may weigh as JSON (its frames' bytes aside). */
const MAX_REPLY_BYTES = 32 * 1024 * 1024;
const ORIGIN = `${RENDER_HOST_SCHEME}://host`;
/** The only files the custom scheme serves (from the folder holding the bundles). */
const SERVED: Record<string, string> = {
  "/host.html": "text/html; charset=utf-8",
  "/host.js": "text/javascript; charset=utf-8",
  "/render-worker.js": "text/javascript; charset=utf-8",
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

/**
 * The project cannot be rendered at all: project.json is missing, unparsable or fails schema
 * validation, or the component files do not build. (A component module that builds but fails
 * when loaded is only a problem; its clips draw placeholders.)
 */
/** The project can't be rendered at all. `problems` is the agents' complete list, a muted one
    marked with its reason (`markMuted` with the project's document), as every other answer's. */
export class RenderBlockedError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[], doc: unknown) {
    const first = problems.find((p) => p.severity === "error");
    super(`The project cannot be rendered: ${first?.message ?? "unknown problem"}`);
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

type Result = Extract<HostReply, { type: "frame" | "checked" | "done" | "inspected" | "strip" }>;

interface Pending {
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
}
type OnChecked = (frame: number, clipErrors: ClipError[], cost?: DrawCost) => void;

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
  /** `${project dir}\0${clipId}` -> the hash of the code and project.json the watchdog stopped it with */
  private readonly skips = new Map<string, string>();
  /** The component table of each project, from its last load (`componentTable`). */
  private readonly tables = new Map<string, ComponentTable | null>();
  private readonly tableListeners = new Set<(dir: string, table: ComponentTable | null) => void>();
  private nextJob = 1;
  private closed = false;

  private constructor(
    private readonly limits: { frameTimeoutMs: number; stallTimeoutMs: number },
    heartbeat: { timeoutMs: number; coldTimeoutMs: number },
    private readonly diag: Diagnostics,
  ) {
    this.relay = new HostDiagnosticsRelay(diag);
    this.heartbeat = new HeartbeatMonitor({ ...heartbeat, tickMs: 500 });
    powerMonitor.on("resume", this.onResume);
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
      { frameTimeoutMs: opts.frameTimeoutMs ?? 3000, stallTimeoutMs: opts.stallTimeoutMs ?? 30000 },
      {
        timeoutMs: opts.heartbeatTimeoutMs ?? 5000,
        coldTimeoutMs: opts.coldHeartbeatTimeoutMs ?? 30000,
      },
      diag,
    );
    host.openWindow();
    await host.ready;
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
      // from component code, keeping its shared references: measured before anything walks it
      // (#78); a frame's PNG counts its bytes, an export's MP4 none (a long video is larger than
      // the limit, and bytes are never walked), anything else what JSON would write of it
      const png = "png" in msg && msg.png instanceof Uint8Array ? msg.png : undefined;
      const mp4 = "mp4" in msg && msg.mp4 instanceof Uint8Array;
      const rest = png ? { ...msg, png: null } : mp4 ? { ...msg, mp4: null } : msg;
      if (jsonBytes(rest, MAX_REPLY_BYTES) + (png?.byteLength ?? 0) > MAX_REPLY_BYTES)
        this.tooLarge(msg);
      else this.onReply(msg);
    });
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
      this.replaceWindow(
        new Error(`render host process gone (${details.reason}); the job was not completed`),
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

  private failPending(err: Error): void {
    for (const [id, p] of [...this.pending]) {
      this.finish(id);
      p.reject(err);
    }
    this.relay.endAll();
  }

  /** Fails every pending job with `err` and swaps in a fresh window (after `delayMs`). */
  private replaceWindow(err: Error, delayMs = 0): void {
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
    this.relay.endJob(jobId);
    return p;
  }

  /** A reply over `MAX_REPLY_BYTES`: its job fails, nothing of it is used. */
  private tooLarge(msg: HostReply): void {
    this.diag.log("warn", "render host reply too large: dropped", { type: String(msg.type) });
    const id = "jobId" in msg ? msg.jobId : undefined;
    const p = typeof id === "number" ? this.pending.get(id) : undefined;
    if (!p || typeof id !== "number") return;
    this.finish(id);
    p.reject(new Error("The render worker sent a reply too large to use"));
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
    switch (msg.type) {
      case "loaded": {
        p.problems.push(...msg.problems);
        const table = tableAfterLoad([...p.loadProblems, ...msg.problems], msg.components);
        this.tables.set(p.project, table);
        for (const l of [...this.tableListeners]) l(p.project, table);
        return;
      }
      case "progress":
        this.heartbeat.warm();
        p.onProgress?.(msg.done, msg.total);
        return;
      case "checked":
        this.heartbeat.warm();
        p.stopped.length = 0; // they are in its clip errors
        p.onChecked?.(msg.frame, msg.clipErrors, msg.cost);
        if (!msg.ended) return;
        this.finish(msg.jobId);
        p.resolve(msg);
        return;
      case "skipped":
        if (typeof msg.clipId === "string") {
          this.skips.set(`${p.project}\0${msg.clipId}`, p.hash);
          p.stopped.push(msg.clipId);
        }
        return;
      case "fatal":
        this.finish(msg.jobId);
        p.reject(
          msg.blocked
            ? new RenderBlockedError(
                [...p.loadProblems, ...p.problems, ...(msg.problem ? [msg.problem] : [])],
                p.doc,
              )
            : // without a place: it would be this line, whatever failed in the page (failed-calls.ts)
              Object.assign(new Error(msg.message), { stack: `Error: ${msg.message}` }),
        );
        return;
      case "frame":
      case "done":
        this.heartbeat.warm();
        this.finish(msg.jobId);
        p.resolve(msg);
        return;
      case "inspected":
      case "strip":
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
  private skipsFor(project: string, current: string): string[] {
    const out: string[] = [];
    const prefix = `${project}\0`;
    for (const [key, hash] of [...this.skips]) {
      if (!key.startsWith(prefix)) continue;
      if (hash === current) out.push(key.slice(prefix.length));
      else this.skips.delete(key);
    }
    return out;
  }

  /** `signal` stops the job, also while it waits for the page: the result is an `abortError`. */
  private async run(
    p: LoadedProject,
    load: LoadPayload,
    job: (jobId: number, limits: JobLimits) => HostJob,
    signal?: AbortSignal,
    o: JobOptions & {
      onProgress?: ((done: number, total: number) => void) | undefined;
      onChecked?: OnChecked;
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
    const problems: Problem[] = [];
    const stopped: string[] = [];
    let stop = () => {};
    const result = new Promise<Result>((res, rej) => {
      stop = () => {
        if (!this.finish(jobId)) return;
        const wc = this.win.webContents;
        if (!wc.isDestroyed()) wc.send(JOB_CHANNEL, { type: "cancel", jobId });
        rej(abortError(stopped));
      };
      this.pending.set(jobId, {
        loadProblems: p.problems,
        doc: p.json,
        problems,
        project,
        hash,
        stopped,
        resolve: res,
        reject: rej,
        ...(o.onProgress ? { onProgress: o.onProgress } : {}),
        ...(o.onChecked ? { onChecked: o.onChecked } : {}),
      });
    });
    const limits: JobLimits = {
      ...this.limits,
      loadTimeoutMs: o.loadTimeoutMs ?? this.limits.stallTimeoutMs,
      skip: this.skipsFor(project, hash),
    };
    this.win.webContents.send(JOB_CHANNEL, job(jobId, limits));
    signal?.addEventListener("abort", stop, { once: true });
    result.catch(() => {}).finally(() => signal?.removeEventListener("abort", stop));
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
      until then: they stay disabled, so a next try gets past them. */
  async renderFrame(
    p: LoadedProject,
    frame: number,
    signal?: AbortSignal,
    o?: JobOptions,
  ): Promise<{
    png: Uint8Array;
    problems: Problem[];
    clipErrors: ClipError[];
    bounds: ClipBoundsMap;
  }> {
    const load = await this.payload(p);
    const { result, problems } = await this.run(
      p,
      load,
      (jobId, limits) => ({ type: "render", jobId, load, frame, ...limits }),
      signal,
      o,
    );
    const r = await result;
    if (r.type !== "frame") throw new Error("render host sent an unexpected reply");
    return {
      png: new Uint8Array(r.png),
      problems: found(p, problems),
      clipErrors: r.clipErrors,
      bounds: r.bounds,
    };
  }

  /**
   * Draws the frames `first` to `last` in one job and makes no picture: `onChecked` gets each one's
   * clip errors as it is done, and how long drawing it took. From `until` on
   * (as `Date.now()`) no new frame is started, but one is always drawn. Stopped by `signal`, it
   * rejects as `renderFrame` does, about the frame it was at.
   */
  async checkFrames(
    p: LoadedProject,
    range: { first: number; last: number; until: number },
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
    return new Uint8Array(r.png);
  }

  async exportMp4(
    p: LoadedProject,
    outPath: string,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
    /** Runs once the video is written, right before it gets its name (`ClaimOptions`), in place of
        the second `whyNotWrite`: who gives it asks that in it. */
    beforeRename?: ClaimOptions["beforeRename"],
  ): Promise<{ problems: Problem[]; clipErrors: ClipError[] }> {
    // A newer file has only a version header. Its timeline length is unknown.
    const header = newerProjectHeader(p.json);
    if (header) {
      const { problems } = validateProject(header, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
      throw new RenderBlockedError(problems, header);
    }
    if (p.json !== null && projectLength(p.json) === 0) throw new NothingToExportError();
    const out = resolve(outPath);
    const partial = `${out}.partial`;
    const folder = dirname(out);
    // Fail before rendering anything if the file cannot be written.
    try {
      if (!(await stat(folder)).isDirectory()) throw new Error("not a folder");
      await access(folder, constants.W_OK);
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
    // Removes the .partial a killed export left (only ours), or says why it can't start.
    let claimed: Awaited<ReturnType<typeof claimPartial>>;
    try {
      claimed = await claimPartial(out, {
        // again: the project may have changed while this was drawn
        beforeRename: beforeRename ?? spareProject,
      });
    } catch (e) {
      if ((e as Error).message.startsWith("cannot write")) throw e;
      const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      throw new CannotWriteError(
        say`cannot write ${fileNamed(out)}: ${fileNamed(partial)} can't be replaced (${named(why)})`,
      );
    }
    const { handle } = claimed;
    try {
      if (signal?.aborted) throw abortError();
      const load = await this.payload(p);
      const started = await this.run(
        p,
        load,
        (jobId, limits) => ({ type: "export", jobId, load, ...limits }),
        signal,
        { onProgress },
      );
      const r = await started.result;
      if (r.type !== "done") throw new Error("render host sent an unexpected reply");
      if (signal?.aborted) throw abortError();
      // through the handle claimed above, never by opening the name again (it could be a link now)
      await writeVideo(handle, r.mp4);
      // renames only if <out>.partial is still our file, else says so
      await claimed.finish(out);
      return { problems: found(p, started.problems), clipErrors: r.clipErrors };
    } catch (e) {
      // removes <out>.partial only if it is still our file
      await claimed.discard();
      throw e;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.liveness);
    this.reopening.cancel();
    powerMonitor.off("resume", this.onResume);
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
