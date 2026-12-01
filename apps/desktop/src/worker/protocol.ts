/**
 * Messages between the render host page and the render worker (postMessage), and between the
 * main process and the host page (IPC through the preload). Plain data only (structured clone).
 */
import type { ClipError } from "@video-app/engine";
import type { Problem } from "@video-app/project";

export type AssetKind = "image" | "font" | "audio";

export interface LoadAsset {
  id: string;
  kind: AssetKind;
  bytes: Uint8Array;
}

export interface LoadPayload {
  /** project.json content (parsed JSON) */
  project: unknown;
  componentCode: string;
  assets: LoadAsset[];
}

/** Diagnostics events forwarded to main. Mirrors the diagnostics module's LogEvent / CrashInput. */
export type DiagMessage =
  | {
      type: "log";
      payload: {
        t: string;
        level: "debug" | "info" | "warn" | "error";
        proc: "host" | "worker";
        msg: string;
        data?: Record<string, unknown>;
      };
    }
  | {
      type: "crash";
      payload: {
        kind: "exception" | "rejection" | "worker-error";
        proc: "host" | "worker";
        message: string;
        stack?: string;
        details?: Record<string, unknown>;
      };
    };

// ---- host page -> worker ----
export type ToWorker =
  | ({ type: "load" } & LoadPayload)
  | { type: "render"; frame: number; skip: string[] }
  | { type: "export"; skip: string[] };

// ---- worker -> host page ----
export type FromWorker =
  | { type: "loaded"; problems: Problem[] }
  | { type: "drawing"; clipId: string; component: string; frame: number }
  | { type: "frame"; png: Uint8Array; clipErrors: ClipError[] }
  | { type: "progress"; done: number; total: number }
  | { type: "done"; mp4: Uint8Array; clipErrors: ClipError[] }
  /** `blocked`: the project has errors that make it unrenderable (see the `loaded` problems). */
  | { type: "fatal"; message: string; blocked?: boolean }
  | { type: "diag"; msg: DiagMessage };

// ---- main -> host page ----
export type HostJob =
  | { type: "render"; jobId: number; load: LoadPayload; frame: number; frameTimeoutMs: number }
  | { type: "export"; jobId: number; load: LoadPayload; frameTimeoutMs: number }
  | { type: "cancel"; jobId: number };

// ---- host page -> main ----
export type HostReply =
  | { type: "ready" }
  | { type: "loaded"; jobId: number; problems: Problem[] }
  | { type: "frame"; jobId: number; png: Uint8Array; clipErrors: ClipError[] }
  | { type: "progress"; jobId: number; done: number; total: number }
  | { type: "done"; jobId: number; mp4: Uint8Array; clipErrors: ClipError[] }
  | { type: "fatal"; jobId: number; message: string; blocked?: boolean };

/** IPC channels between main and the host page (the diagnostics channel lives in diagnostics/). */
export const JOB_CHANNEL = "render-host:job";
export const REPLY_CHANNEL = "render-host:reply";

/** Message text for a clip stopped by the watchdog. */
export function watchdogMessage(ms: number): string {
  return `draw() took longer than ${ms} ms and was stopped`;
}
