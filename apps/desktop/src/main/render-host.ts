/**
 * RenderHost: renders frames and exports MP4 in a hidden, sandboxed Electron window.
 *
 * Containment for AI-written component code (it runs in the host page's worker only):
 * - the window has no Node (sandbox, contextIsolation, no nodeIntegration in page or worker) and
 *   a preload that exposes only `hostApi` (onJob, reply, diagnostics);
 * - its own in-memory session serves the page from a custom scheme with a strict CSP
 *   (`connect-src 'none'`, scripts only from the app and blob:) and cancels every request whose
 *   scheme is not file:, blob:, data: or that custom scheme;
 * - the page's watchdog terminates a worker whose draw() freezes (see host/host.ts).
 */
import { constants } from "node:fs";
import { access, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClipError } from "@video-app/engine";
import type { Problem } from "@video-app/project";
import { app, BrowserWindow, protocol, session, type WebContents } from "electron";
import { DIAGNOSTICS_CHANNEL, type Diagnostics, initDiagnostics } from "../diagnostics/index.js";
import { RENDER_HOST_CSP } from "../host/csp.js";
import type { HostJob, HostReply, LoadAsset, LoadPayload } from "../worker/protocol.js";
import { JOB_CHANNEL, REPLY_CHANNEL } from "../worker/protocol.js";
import type { LoadedProject } from "./project-folder.js";

declare const __APP_VERSION__: string | undefined;

export const RENDER_HOST_SCHEME = "video-app-host";
const ORIGIN = `${RENDER_HOST_SCHEME}://host`;
const ALLOWED_SCHEMES = new Set(["file:", "blob:", "data:", `${RENDER_HOST_SCHEME}:`]);
/** The only files the custom scheme serves (from the folder holding the bundles). */
const SERVED: Record<string, string> = {
  "/host.html": "text/html; charset=utf-8",
  "/host.js": "text/javascript; charset=utf-8",
  "/render-worker.js": "text/javascript; charset=utf-8",
};

let schemeRegistered = false;
/** Must run before the app is ready. Importing this module does it automatically. */
export function registerRenderHostScheme(): void {
  if (schemeRegistered) return;
  schemeRegistered = true;
  protocol.registerSchemesAsPrivileged([
    {
      scheme: RENDER_HOST_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);
}
if (typeof app?.isReady === "function" && !app.isReady()) registerRenderHostScheme();

/** The project cannot be rendered at all (no valid project.json, or the components did not build). */
export class RenderBlockedError extends Error {
  constructor(readonly problems: Problem[]) {
    const first = problems.find((p) => p.severity === "error");
    super(`The project cannot be rendered: ${first?.message ?? "unknown problem"}`);
    this.name = "RenderBlockedError";
  }
}

export interface RenderHostOptions {
  /** Per-clip draw() budget before the watchdog stops it. Default 3000. */
  frameTimeoutMs?: number;
  /** Diagnostics to report to. Default: initDiagnostics({ proc: "main" }). */
  diagnostics?: Diagnostics;
}

interface Pending {
  /** Task 8 load problems of the project, reported along with the worker's. */
  loadProblems: Problem[];
  resolve(r: Extract<HostReply, { type: "frame" | "done" }>): void;
  reject(e: Error): void;
  onProgress?: (done: number, total: number) => void;
  problems: Problem[];
}

const bundleDir = dirname(fileURLToPath(import.meta.url));
let instances = 0;

const abortError = () => new DOMException("The export was aborted", "AbortError");

export class RenderHost {
  private readonly win: BrowserWindow;
  private readonly wc: WebContents;
  private ready: Promise<void> = Promise.resolve();
  private markReady: () => void = () => {};
  private readonly pending = new Map<number, Pending>();
  private nextJob = 1;
  private closed = false;

  private constructor(
    private readonly frameTimeoutMs: number,
    private readonly diag: Diagnostics,
  ) {
    const ses = session.fromPartition(`render-host-${++instances}`, { cache: false });
    ses.protocol.handle(RENDER_HOST_SCHEME, async (req) => {
      const path = new URL(req.url).pathname;
      const type = SERVED[path];
      if (!type) return new Response("not found", { status: 404 });
      const body = await readFile(join(bundleDir, path.slice(1)));
      return new Response(body, {
        headers: { "content-type": type, "content-security-policy": RENDER_HOST_CSP },
      });
    });
    ses.webRequest.onBeforeRequest((details, cb) => {
      let scheme = "invalid:";
      try {
        scheme = new URL(details.url).protocol;
      } catch {
        // unparsable URL: blocked
      }
      const allowed = ALLOWED_SCHEMES.has(scheme);
      if (!allowed) this.diag.log("warn", "render host blocked a request", { scheme });
      cb({ cancel: !allowed });
    });
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

    this.win = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      webPreferences: {
        partition: `render-host-${instances}`,
        preload: join(bundleDir, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        sandbox: true,
        backgroundThrottling: false,
        spellcheck: false,
      },
    });
    this.wc = this.win.webContents;
    this.wc.on("preload-error", (_e, _path, err) =>
      this.diag.log("error", "render host preload failed", { error: err.message }),
    );
    this.wc.on("did-fail-load", (_e, code, desc) =>
      this.diag.log("error", "render host page failed to load", { code, desc }),
    );
    this.wc.setWindowOpenHandler(() => ({ action: "deny" }));
    this.wc.on("will-navigate", (e) => e.preventDefault());
    this.wc.ipc.on(REPLY_CHANNEL, (_e, msg: HostReply) => this.onReply(msg));
    this.wc.ipc.on(DIAGNOSTICS_CHANNEL, (_e, msg: unknown) => this.onDiagnostics(msg));
    this.wc.on("render-process-gone", (_e, details) => {
      // The crash report itself comes from the diagnostics capture (app "render-process-gone").
      this.diag.log("error", "render host process gone", { reason: details.reason });
      const err = new Error(
        `render host process gone (${details.reason}); the job was not completed`,
      );
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      // Release anyone still waiting on the old page; they then wait for the reloaded one.
      const releaseOld = this.markReady;
      if (!this.closed) this.load();
      releaseOld();
    });
  }

  static async start(opts: RenderHostOptions = {}): Promise<RenderHost> {
    await app.whenReady();
    const diag =
      opts.diagnostics ??
      initDiagnostics({
        proc: "main",
        appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev",
      });
    const host = new RenderHost(opts.frameTimeoutMs ?? 3000, diag);
    host.load();
    await host.ready;
    return host;
  }

  private load(): void {
    this.ready = new Promise<void>((res, rej) => {
      this.markReady = res;
      this.win.loadURL(`${ORIGIN}/host.html`).catch(rej);
    });
    this.ready.catch(() => {});
  }

  private onReply(msg: HostReply): void {
    if (msg.type === "ready") {
      this.markReady();
      return;
    }
    const p = this.pending.get(msg.jobId);
    if (!p) return;
    switch (msg.type) {
      case "loaded":
        p.problems.push(...msg.problems);
        return;
      case "progress":
        p.onProgress?.(msg.done, msg.total);
        return;
      case "fatal":
        this.pending.delete(msg.jobId);
        p.reject(
          msg.blocked
            ? new RenderBlockedError([...p.loadProblems, ...p.problems])
            : new Error(msg.message),
        );
        return;
      case "frame":
      case "done":
        this.pending.delete(msg.jobId);
        p.resolve(msg);
        return;
    }
  }

  private onDiagnostics(msg: unknown): void {
    const m = msg as { type?: unknown; payload?: Record<string, unknown> } | null;
    const pl = m?.payload;
    if (!pl || typeof pl !== "object") return;
    const proc = pl.proc === "worker" ? "worker" : "host";
    if (m.type === "log") {
      const level = ["debug", "info", "warn", "error"].includes(pl.level as string)
        ? (pl.level as "debug" | "info" | "warn" | "error")
        : "info";
      const data =
        pl.data && typeof pl.data === "object" ? (pl.data as Record<string, unknown>) : undefined;
      this.diag.ingest({
        t: typeof pl.t === "string" ? pl.t : new Date().toISOString(),
        level,
        proc,
        msg: String(pl.msg),
        ...(data ? { data } : {}),
      });
    } else if (m.type === "crash") {
      const kind =
        pl.kind === "rejection"
          ? "rejection"
          : pl.kind === "exception"
            ? "exception"
            : "worker-error";
      this.diag
        .reportCrash({
          kind,
          proc,
          message: String(pl.message),
          ...(typeof pl.stack === "string" ? { stack: pl.stack } : {}),
        })
        .catch(() => {});
    }
  }

  private async payload(p: LoadedProject): Promise<LoadPayload> {
    if (p.json === null || p.componentCode === null) throw new RenderBlockedError(p.problems);
    const declared = (p.json as { assets?: unknown }).assets;
    const assets: LoadAsset[] = [];
    for (const a of Array.isArray(declared) ? declared : []) {
      const { id, type } = (a ?? {}) as { id?: unknown; type?: unknown };
      if (typeof id !== "string" || (type !== "image" && type !== "font")) continue;
      const file = p.assetFiles.get(id);
      if (!file) continue;
      assets.push({ id, kind: type, bytes: new Uint8Array(await readFile(file)) });
    }
    return { project: p.json, componentCode: p.componentCode, assets };
  }

  private async run(
    loadProblems: Problem[],
    job: (jobId: number) => HostJob,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{
    jobId: number;
    result: Promise<Extract<HostReply, { type: "frame" | "done" }>>;
    problems: Problem[];
  }> {
    if (this.closed) throw new Error("render host is closed");
    // A crash while waiting replaces `ready` with the reload's promise: wait for the current one.
    let ready: Promise<void>;
    do {
      ready = this.ready;
      await ready;
    } while (ready !== this.ready);
    if (this.closed) throw new Error("render host is closed");
    const jobId = this.nextJob++;
    const problems: Problem[] = [];
    const result = new Promise<Extract<HostReply, { type: "frame" | "done" }>>((res, rej) => {
      this.pending.set(jobId, {
        resolve: res,
        reject: rej,
        loadProblems,
        problems,
        ...(onProgress ? { onProgress } : {}),
      });
    });
    this.wc.send(JOB_CHANNEL, job(jobId));
    return { jobId, result, problems };
  }

  async renderFrame(
    p: LoadedProject,
    frame: number,
  ): Promise<{ png: Uint8Array; problems: Problem[]; clipErrors: ClipError[] }> {
    const load = await this.payload(p);
    const { result, problems } = await this.run(p.problems, (jobId) => ({
      type: "render",
      jobId,
      load,
      frame,
      frameTimeoutMs: this.frameTimeoutMs,
    }));
    const r = await result;
    if (r.type !== "frame") throw new Error("render host sent an unexpected reply");
    return {
      png: new Uint8Array(r.png),
      problems: [...p.problems, ...problems],
      clipErrors: r.clipErrors,
    };
  }

  async exportMp4(
    p: LoadedProject,
    outPath: string,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<{ problems: Problem[]; clipErrors: ClipError[] }> {
    const out = resolve(outPath);
    const partial = `${out}.partial`;
    const folder = dirname(out);
    // Fail before rendering anything if the file cannot be written.
    try {
      if (!(await stat(folder)).isDirectory()) throw new Error("not a folder");
      await access(folder, constants.W_OK);
      await (await open(partial, "w")).close();
    } catch (e) {
      const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      throw new Error(
        `cannot write ${out}: the folder ${folder} is missing or not writable (${why})`,
      );
    }
    const cleanup = () => rm(partial, { force: true });
    let jobId: number | undefined;
    let onAbort: (() => void) | undefined;
    try {
      if (signal?.aborted) throw abortError();
      const load = await this.payload(p);
      const started = await this.run(
        p.problems,
        (id) => ({ type: "export", jobId: id, load, frameTimeoutMs: this.frameTimeoutMs }),
        onProgress,
      );
      jobId = started.jobId;
      const aborted = new Promise<never>((_res, rej) => {
        onAbort = () => {
          if (jobId !== undefined) {
            this.pending.delete(jobId);
            if (!this.wc.isDestroyed()) this.wc.send(JOB_CHANNEL, { type: "cancel", jobId });
          }
          rej(abortError());
        };
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      });
      aborted.catch(() => {});
      const r = await Promise.race([started.result, aborted]);
      if (r.type !== "done") throw new Error("render host sent an unexpected reply");
      if (signal?.aborted) throw abortError();
      const fh = await open(partial, "w");
      try {
        await fh.writeFile(r.mp4);
      } finally {
        await fh.close();
      }
      await rename(partial, out);
      return { problems: [...p.problems, ...started.problems], clipErrors: r.clipErrors };
    } catch (e) {
      await cleanup();
      throw e;
    } finally {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.markReady();
    const err = new Error("render host is closed");
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    if (!this.win.isDestroyed()) this.win.destroy();
  }
}
