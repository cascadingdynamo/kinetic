/** Saving or copying the frame on screen as a picture (`window.kinetic.frames`): what the page and main tell
    each other. Main alone knows and picks the paths (main/app-frame.ts). */
import type { ExportProblem } from "./exports.js";

export interface FrameAsk {
  sessionId: number;
  frame: number;
  /** The soloed tracks: the picture is what the Preview shows. */
  solo: readonly string[];
}

export type FrameCopied =
  /** `failedClips`: clips with a red box in their place. */
  { ok: true; failedClips: number } | { ok: false; problem: ExportProblem };

export type FrameAnswer =
  /** `name`: the picture's file name. `failedClips`: clips with a red box in their place. */
  | { ok: true; id: number; name: string; failedClips: number }
  | { ok: false; canceled: true }
  /** A file of that name is there, which the system's dialog didn't ask about: ask, then answer
      with `replace`. */
  | { ok: false; exists: true; name: string }
  | { ok: false; problem: ExportProblem };
