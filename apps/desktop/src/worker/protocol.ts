/**
 * Messages between the render host page and the render worker (postMessage), and between the
 * main process and the host page (IPC through the preload). Plain data only (structured clone).
 */
import {
  type Bounds,
  type ClipError,
  type ClipSaid,
  type Sentence,
  type SoundItem,
  type SoundReading,
  say,
  type Transform,
} from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import type { ChangedBox } from "../shared/picture-motion.js";
import type { DrawNotice, RenderState } from "../shared/render-recovery.js";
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
  bytes: Uint8Array<ArrayBuffer>;
  /** SHA-256 of `bytes` as hex, made by main: the same for the same bytes, whatever the file's name.
      What is made from the bytes (a decoded picture) can be kept under it. */
  contentHash: string;
}

export interface LoadPayload {
  /** Main to editor only. Retries use the newest id. Draw notices use the frame's load id. */
  previewId?: number;
  recovery?: RenderState | undefined;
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

/*
 * Component code runs in the worker and can change anything there, String.prototype included, so
 * nothing the worker sends is Kinetic's words: it sends facts (codes, names, what code threw) as
 * plain data, and the page that gets them makes the sentences (`shared/worker-words.ts`).
 */

/** Includes the form, JSON escapes and quotes around the clip error's facts. */
export const MAX_ERROR_BYTES = 2048;

/** A clip error as the worker sends it. `disabled`: a clip the watchdog stopped earlier, drawn as a
    placeholder. */
export type WorkerClipError = Omit<ClipError, "message" | "said" | "kind"> & {
  kind: string;
  said: ClipSaid | { form: "disabled" };
};

/** A problem the worker finds as it loads the components and assets; project.json is checked
    against the components where the answer is read. `file`: the component file it is about. */
export type WorkerProblem = { file?: string } & (
  | { form: "load-failed"; thrown: string }
  | { form: "definition-failed"; thrown: string }
  /** defineComponent's own check refused it, in the words it gave there. */
  | { form: "definition-refused"; reason: string }
  | { form: "not-a-definition" }
  | { form: "bad-bounds"; name: string }
  | { form: "bad-prop"; name: string; reason: string }
  | { form: "replaces-export"; name: string; previous: string }
  | { form: "replaces-builtin"; name: string }
  | { form: "validation-failed"; thrown: string }
  /** `index`: the asset's place in project.json's `assets`. */
  | { form: "asset-failed"; id: string; as: "a font" | "an image"; thrown: string; index: number }
  | { form: "describe-failed"; thrown: string }
);

// ---- host page (or the UI window's preview) -> worker ----
/** `skip`: clips drawn as a placeholder (watchdog); `frameTimeoutMs` is for their error message. */
export type ToWorker =
  /** `readsPixels`: the job reads the canvas back on every frame (a check with `motion`). */
  | ({ type: "load"; readsPixels?: true } & LoadPayload)
  /** An edit: the project alone, to draw with the code and assets of the `load` before, which the
      worker keeps. */
  | { type: "project"; project: unknown }
  | { type: "render"; frame: number; skip: string[]; frameTimeoutMs: number }
  /** Preview and export: draw the frame and send the canvas as an ImageBitmap (no PNG encoding). */
  | { type: "bitmap"; frame: number; measure?: false; skip: string[]; frameTimeoutMs: number }
  /** Draw these frames only to find their clip errors: no picture is made. `motion`: also say which
      part of each frame changed since the one before (shared/picture-motion.ts). */
  | {
      type: "check";
      first: number;
      last: number;
      skip: string[];
      frameTimeoutMs: number;
      motion?: true;
    };

export type { DrawNotice };

// ---- worker -> host page (or the UI window's preview) ----
export type FromWorker =
  /** `components`: every registered component's props, as plain data (inspect jobs, and main's
      component table for operations). Told once for each `load`: the answers to the edits after it
      leave them out, as the same code has the same props. */
  | { type: "loaded"; problems: WorkerProblem[]; components?: Record<string, ComponentInfo> }
  /** The component file whose own code runs next; none: their code is past, also when it failed. */
  | { type: "loading"; file?: string }
  | ({ type: "drawing" } & DrawNotice)
  /** All clips of the frame are drawn (disarms the per-clip watchdog). */
  | { type: "drew"; frame: number }
  | {
      type: "frame";
      frame: number;
      png: Uint8Array;
      clipErrors: WorkerClipError[];
      bounds: ClipBoundsMap;
    }
  /** Answer to `bitmap`: the worker canvas's own pixels (transferToImageBitmap, transferred). */
  | {
      type: "bitmap";
      frame: number;
      bitmap: ImageBitmap;
      clipErrors: WorkerClipError[];
      clips: ClipGeometry[];
    }
  /** One frame of a `check` is done. `moved` (with `motion`): the part of the frame unlike the frame
      before, null when none is; absent for the first frame the worker drew in the job. */
  | {
      type: "checked";
      frame: number;
      clipErrors: WorkerClipError[];
      cost?: DrawCost;
      moved?: ChangedBox | null;
    }
  | { type: "fatal"; message: string }
  | { type: "diag"; msg: DiagMessage };

// ---- main -> host page ----
export interface VideoSpec {
  width: number;
  height: number;
  fps: number;
  total: number;
}

/** What an export of the project sounds like: `length` samples of the mix from sample `start`, and
    the clips heard in them. */
export interface ExportSound {
  items: SoundItem[];
  start: number;
  length: number;
}

/** An audio clip that is silent from the project's `frame` on: no more of its sound could be read. */
export interface BrokenSound {
  clipId: string;
  asset: string;
  frame: number;
}

/** Each stretch is two consecutive numbers, its first frame and the first frame after it. */
export type PackedReading = Omit<SoundReading, "silent" | "clipped"> & {
  silent: number[];
  clipped: number[];
};

/** The most cells in one labelled strip, counting both sides of a comparison. */
export const MAX_CELLS = 16;

/** The most bytes that compared frames may take at their own size, both sides together: once for all
    exports running at the same time, and once for the one comparison an MCP server keeps.
    Measured: 8 pairs of 1080 × 1920 take 18 MB (graphics) to 92 MB (noise), of 4K 61 to 369 MB. */
export const MAX_FULL_BYTES = 128 * 1024 * 1024;

/** Keep a private copy so the frame numbers still match the labels after encoding. They are the
    project's, all from `first` to `last`. */
export function exportFrames(
  frames: readonly number[],
  { first, last }: { first: number; last: number },
): number[] {
  if (!Array.isArray(frames) || frames.length > MAX_CELLS / 2)
    throw new Error("Invalid export selection");
  const wanted = increasingFrames(frames, last + 1);
  if ((wanted[0] as number) < first) throw new Error("Expected frame numbers within the export");
  return wanted;
}

/** A private copy of `frames`: at least one, in increasing order, all within the export. */
export function increasingFrames(frames: readonly number[], total: number): number[] {
  if (!Array.isArray(frames) || frames.length < 1) throw new Error("Invalid export selection");
  const wanted = [...frames];
  let previous = -1;
  for (const frame of wanted) {
    if (!Number.isSafeInteger(frame) || frame <= previous || frame >= total)
      throw new Error("Expected increasing frame numbers within the export");
    previous = frame;
  }
  return wanted;
}

/** The most one job may read of an export, in bytes and in reads. */
export const EXPORT_READS = { bytes: 256 * 1024 * 1024, reads: 8192 };

/** Whether one job may decode every frame of an export of `total` frames and `size` bytes, with
    room for the header reads, so that a long video still gets its pairs. */
export const decodesEvery = (total: number, size = 0) =>
  total <= EXPORT_READS.reads / 2 && size <= EXPORT_READS.bytes / 2;

/** Each end of the sampling channel enforces the same per-job limits independently. `seconds`: how
    long the sound is that the job decodes. It lies in pieces of half a second all over the file, and
    Mediabunny reads through a small gap between two of them: a long one may take more. */
export function exportReadBudget(size: number, seconds = 0) {
  let bytesLeft = Math.max(EXPORT_READS.bytes, seconds && 2 * size);
  let readsLeft = Math.max(EXPORT_READS.reads, 4 * seconds);
  return (start: number, length: number) => {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(length) ||
      start < 0 ||
      start > size - length ||
      length <= 0 ||
      length > 16 * 1024 * 1024 ||
      length > bytesLeft ||
      readsLeft === 0
    )
      throw new Error("Export sample read outside limits");
    bytesLeft -= length;
    readsLeft--;
  };
}
export interface JobLimits {
  /** The bundle's entry files, for the load watchdog. */
  files?: string[];
  /** Per-clip draw() budget (watchdog). */
  frameTimeoutMs: number;
  /** Longest time any other phase (loading, encoding, finishing the file) may go without progress. */
  stallTimeoutMs: number;
  /** Longest time one component file's own code, outside draw, may take while it loads. */
  loadTimeoutMs: number;
  /** Clips that timed out or whose component main disabled after a renderer loss. */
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
/** The left cell of each pair comes from the encoder input and the right from the MP4. `frames` are
    the project's. */
export interface ExportPairs {
  width: number;
  height: number;
  frames: number[];
  cells: StripPicture["crop"][];
}

/** What trying the encoder showed (host/encoder-check.ts). */
export interface EncoderAnswer {
  /** The export must do without the graphics hardware. */
  software: boolean;
  /** Every encoder said no. Absent also when that stayed unclear. */
  failed?: true;
  /** The same for the sound, when it was tried: it was encoded and decoded right, or it was not, or
      that stays open (it took too long, or what was encoded couldn't be decoded). */
  sound?: "works" | "failed" | "unclear";
  /** The export must encode its sound with the encoder that comes with Kinetic. */
  soundAddOn?: true;
  /** What went wrong in the tries, for the log. */
  errors: string[];
}

/** `first`: the project's frame that is frame 0 of the file (`video` counts the file's). */
export type HostJob =
  | ({ type: "render"; jobId: number; load: LoadPayload; frame: number } & JobLimits)
  | ({
      type: "export";
      jobId: number;
      load: LoadPayload;
      first: number;
      video: VideoSpec;
      /** Left out: nothing to hear, so the file gets no sound track. */
      sound?: ExportSound;
      /** Encode without the graphics hardware (`EncoderAnswer`). */
      software?: true;
      soundAddOn?: true;
      pairs?: ExportPairs;
    } & JobLimits)
  /** Encodes a few frames as an export of `video` would. No project code runs, nothing is
      written; answered with `encoder`. */
  | { type: "try-encoder"; jobId: number; video: VideoSpec; sound?: ExportSound }
  /** Decodes frames of a checked export: every one for its prints (`every`), else those of
      `pairs`, which it draws when given. */
  | {
      type: "compare";
      jobId: number;
      every: boolean;
      first: number;
      video: VideoSpec;
      pairs?: ExportPairs;
      drawn?: Uint8Array;
      size: number;
    }
  /** Decodes the sound of a checked export, `samples` long, and compares it with the print of what
      was mixed (shared/sound-prints.ts). Answered with `heard`. */
  | { type: "listen"; jobId: number; size: number; samples: number; mixed: Uint8Array }
  /** Mixes `sound`, all of a project's, as an export does, and measures it. No project code runs,
      nothing is written. Answered with some `measuring` and one `measured`. `assets`: all of the
      project's in their order, to name a bad one. */
  | {
      type: "measure";
      jobId: number;
      sound: ExportSound;
      fps: number;
      assets: { id: string; path: string }[];
      stallTimeoutMs: number;
    }
  /** Draw `first` to `last` for their clip errors only. From `until` on (as `Date.now()`) no new
      frame is started, but one is always drawn. Answered with a `checked` for each frame. */
  | ({
      type: "check";
      jobId: number;
      load: LoadPayload;
      first: number;
      last: number;
      until: number;
      motion?: true;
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
  /** The component file the load watchdog is timing. Null after module evaluation. */
  | { type: "loading"; jobId: number; file: string | null }
  /** A clip still drawing after 250 ms. Cleared as soon as that draw ends. */
  | { type: "slow-draw"; jobId: number; draw: DrawNotice | null }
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
  | ({ type: "encoder"; jobId: number } & EncoderAnswer)
  /** `silent`: nothing in the file's sound is loud enough to be heard. `unlike`: the moments, 0.1 s
      each, where it isn't what was mixed. */
  | { type: "heard"; jobId: number; silent: boolean; unlike: number[] }
  /** Seconds of the sound, at most ten times a second. */
  | { type: "measuring"; jobId: number; done: number; total: number }
  | { type: "measured"; jobId: number; reading: PackedReading; broken: BrokenSound[] }
  /** `png` is null only for a compare job without pairs; `prints` only from a compare job. */
  | { type: "strip"; jobId: number; png: Uint8Array | null; prints?: Uint8Array }
  /** One frame of `pairs` at its own size: as drawn from an export job, as decoded from a compare
      job. Optional: a pair without it can only be seen smaller. */
  | { type: "full"; jobId: number; frame: number; png: Uint8Array }
  | { type: "progress"; jobId: number; done: number; total: number }
  /** `ended`: the last one of the job. */
  | {
      type: "checked";
      jobId: number;
      frame: number;
      clipErrors: ClipError[];
      ended: boolean;
      cost?: DrawCost;
      moved?: ChangedBox | null;
    }
  /** Optional RGBA bytes of the bounded strip, with its drawn cells filled in, and the prints of
      every drawn frame (shared/frame-prints.ts). */
  | {
      type: "done";
      jobId: number;
      frames: number;
      clipErrors: ClipError[];
      /** What was mixed: `delay` samples of the encoder's own silence come first in the file.
          `silent`: nothing in the mix is loud enough to be heard. */
      sound?: { delay: number; cut: number; silent: boolean; broken: BrokenSound[] };
      /** The print of what was mixed (shared/sound-prints.ts). */
      mixed?: Uint8Array;
      drawn?: Uint8Array;
      prints?: Uint8Array;
    }
  /** `problems`: what makes it unrenderable, when the worker didn't say so. `sounds`: they are the
      sounds that stop an export or a measurement, and nothing else is wrong. */
  | {
      type: "fatal";
      jobId: number;
      message: string;
      blocked?: boolean;
      problems?: Problem[];
      sounds?: boolean;
    };

/** IPC channels between main and the host page (the diagnostics channel lives in diagnostics/). */
export const JOB_CHANNEL = "render-host:job";
export const CHUNK_CHANNEL = "render-host:chunk";
export const SAMPLE_CHANNEL = "render-host:sample";
export const SOUND_CHANNEL = "render-host:sound";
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
