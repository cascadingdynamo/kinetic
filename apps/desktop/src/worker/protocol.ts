/**
 * Messages between the render host page and the render worker (postMessage), and between the
 * main process and the host page (IPC through the preload). Plain data only (structured clone).
 */
import { type Bounds, type ClipError, type Sentence, say, type Transform } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import type { ComponentInfo } from "./describe-components.js";

export type AssetKind = "image" | "font" | "audio";

/**
 * Content boxes of the frame's drawn clips, by clip id, in each clip's local units before its
 * transform (Preview handles draw around them). Only clips whose component declares bounds are
 * listed; null when its bounds failed.
 */
export type ClipBoundsMap = Record<string, Bounds | null>;

/** A successfully drawn Preview clip. Its local box is null when absent or unreadable. */
export interface ClipGeometry {
  clipId: string;
  transform: Transform;
  bounds: Bounds | null;
}

/** How long drawing one frame took, in ms: the clips' code and what the canvas does at once, not
    the painting it puts off. `clips`: id and ms of each, only when the frame took longer than it has.
    `warmUp`: one of the first frames a worker draws, slower than later ones. */
export interface DrawCost {
  ms: number;
  clips: [id: string, ms: number][];
  warmUp?: true;
}

export interface LoadAsset {
  id: string;
  kind: AssetKind;
  bytes: Uint8Array;
}

export interface LoadPayload {
  /** project.json content (parsed JSON; an older file as upgraded in memory, see
      `main/project-upgrade.ts`) */
  project: unknown;
  componentCode: string;
  assets: LoadAsset[];
  /** Set when the project can't be changed: "newer-version", made by a newer Kinetic (main
      refuses every change with `project.readOnly.newer`; the page shows why). */
  readOnly?: "newer-version";
}

/** Diagnostics events forwarded to main. Mirrors the diagnostics module's LogEvent / CrashInput. */
export type DiagMessage =
  | {
      type: "log";
      payload: {
        t: string;
        level: "debug" | "info" | "warn" | "error";
        proc: "host" | "worker" | "ui";
        msg: string;
        data?: Record<string, unknown>;
      };
    }
  | {
      type: "crash";
      payload: {
        kind: "exception" | "rejection" | "worker-error";
        proc: "host" | "worker" | "ui";
        message: string;
        stack?: string;
        details?: Record<string, unknown>;
      };
    };

// ---- host page (or the UI window's preview) -> worker ----
/** `skip`: clips drawn as a placeholder (watchdog); `frameTimeoutMs` is for their error message. */
export type ToWorker =
  | ({ type: "load" } & LoadPayload)
  | { type: "render"; frame: number; skip: string[]; frameTimeoutMs: number }
  /** Preview: draw the frame and send the canvas as an ImageBitmap (no PNG encoding). */
  | { type: "bitmap"; frame: number; skip: string[]; frameTimeoutMs: number }
  | { type: "export"; skip: string[]; frameTimeoutMs: number }
  /** Draw these frames only to find their clip errors: no picture is made. */
  | { type: "check"; first: number; last: number; skip: string[]; frameTimeoutMs: number };

// ---- worker -> host page (or the UI window's preview) ----
export type FromWorker =
  /** `components`: every registered component's props, as plain data (inspect jobs, and main's
      component table for operations). */
  | { type: "loaded"; problems: Problem[]; components: Record<string, ComponentInfo> }
  /** The component file whose own code runs next; none: their code is past, also when it failed. */
  | { type: "loading"; file?: string }
  | { type: "drawing"; clipId: string; component: string; frame: number }
  /** All clips of the frame are drawn (disarms the per-clip watchdog). */
  | { type: "drew"; frame: number }
  | { type: "frame"; png: Uint8Array; clipErrors: ClipError[]; bounds: ClipBoundsMap }
  /** Answer to `bitmap`: the worker canvas's own pixels (transferToImageBitmap, transferred). */
  | {
      type: "bitmap";
      frame: number;
      bitmap: ImageBitmap;
      clipErrors: ClipError[];
      clips: ClipGeometry[];
    }
  | { type: "progress"; done: number; total: number }
  /** One frame of a `check` is done. */
  | { type: "checked"; frame: number; clipErrors: ClipError[]; cost?: DrawCost }
  | { type: "done"; mp4: Uint8Array; clipErrors: ClipError[] }
  /** `blocked`: the project has errors that make it unrenderable (see the `loaded` problems). */
  | { type: "fatal"; message: string; blocked?: boolean }
  | { type: "diag"; msg: DiagMessage };

// ---- main -> host page ----
export interface JobLimits {
  /** Per-clip draw() budget (watchdog). */
  frameTimeoutMs: number;
  /** Longest time any other phase (loading, encoding, finishing the file) may go without progress. */
  stallTimeoutMs: number;
  /** Longest time one component file's own code, outside draw, may take while it loads. */
  loadTimeoutMs: number;
  /** Clips disabled by the watchdog earlier, while the code and project.json are unchanged. */
  skip: string[];
}
/** Finished frames as one picture: what is shown of each, and where. All in pixels. */
export interface StripPicture {
  width: number;
  height: number;
  /** The part of every frame that is shown. */
  crop: { x: number; y: number; width: number; height: number };
  /** Each frame's cell. Its label goes into the space above it. `crop`: its own part, as large as
      the others'. `inset`: where the whole frame goes, over it. */
  cells: {
    png: Uint8Array;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
    crop?: StripPicture["crop"];
    inset?: StripPicture["crop"];
  }[];
}
export type HostJob =
  | ({ type: "render"; jobId: number; load: LoadPayload; frame: number } & JobLimits)
  | ({ type: "export"; jobId: number; load: LoadPayload } & JobLimits)
  /** Draw `first` to `last` for their clip errors only. From `until` on (as `Date.now()`) no new
      frame is started, but one is always drawn. Answered with a `checked` for each frame. */
  | ({
      type: "check";
      jobId: number;
      load: LoadPayload;
      first: number;
      last: number;
      until: number;
    } & JobLimits)
  /** Load and validate only (no frame drawn); answered with `inspected`. */
  | ({ type: "inspect"; jobId: number; load: LoadPayload } & JobLimits)
  /** Puts finished frames into one picture. No component code runs; answered with `strip`. */
  | { type: "strip"; jobId: number; strip: StripPicture }
  | { type: "cancel"; jobId: number };

// ---- host page -> main ----
export type HostReply =
  | { type: "ready" }
  /** Sent about every second by the host page's own main thread (main's liveness check). */
  | { type: "heartbeat" }
  /** The watchdog disabled this clip; main remembers it until the component code or
      project.json changes. */
  | { type: "skipped"; jobId: number; clipId: string }
  /** `components`: as the worker described them; main publishes its component table from it. */
  | {
      type: "loaded";
      jobId: number;
      problems: Problem[];
      components: Record<string, ComponentInfo>;
    }
  | { type: "inspected"; jobId: number; components: Record<string, ComponentInfo> }
  | {
      type: "frame";
      jobId: number;
      png: Uint8Array;
      clipErrors: ClipError[];
      bounds: ClipBoundsMap;
    }
  | { type: "strip"; jobId: number; png: Uint8Array }
  | { type: "progress"; jobId: number; done: number; total: number }
  /** `ended`: the last one of the job. */
  | {
      type: "checked";
      jobId: number;
      frame: number;
      clipErrors: ClipError[];
      ended: boolean;
      cost?: DrawCost;
    }
  | { type: "done"; jobId: number; mp4: Uint8Array; clipErrors: ClipError[] }
  /** `problem`: what makes it unrenderable, when the worker didn't live to say so. */
  | { type: "fatal"; jobId: number; message: string; blocked?: boolean; problem?: Problem };

/** IPC channels between main and the host page (the diagnostics channel lives in diagnostics/). */
export const JOB_CHANNEL = "render-host:job";
export const REPLY_CHANNEL = "render-host:reply";

/** Diagnostics event as forwarded by the host page to main: tagged with the job it belongs to. */
export type TaggedDiag = DiagMessage & { jobId?: number };

export const HEARTBEAT_INTERVAL_MS = 1000;

/** Message text for a clip stopped by the watchdog. */
export function watchdogMessage(ms: number): Sentence {
  return say`draw() took longer than ${ms} ms and was stopped`;
}

/** Message text for a clip that stays disabled after an earlier watchdog stop, `until` then. */
export function disabledMessage(ms: number, until: Sentence = say`its code changes`): Sentence {
  return say`draw() was disabled after taking longer than ${ms} ms; it runs again when ${until}`;
}
