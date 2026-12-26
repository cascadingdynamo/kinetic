import type { ReadableSound } from "./readable-sounds.js";

/** The most bytes of a sound file one ask may name. */
export const MAX_SOUND_PIECE = 1_048_576;

export type PieceFailure = "missing" | "changed" | "read" | "denied" | "unavailable" | "slow";

/**
 * Main's answer to a page that asks for `length` bytes of a sound from `position` (0 bytes: only
 * the facts). They are the file's, without what isn't sound in an MP3 or a WAV. `seconds`: how
 * long it should play, by main's own check of its header; a file that was cut off has less. Main
 * also says which kind of sound it is, which of its sound tracks to play (from 0), and whether an
 * edit list says where in it the sound starts (`edited`). `noted`: the seconds it took off for
 * Apple's note of the lead-in, if it could read one.
 * `denied`: the system refused read access. `unavailable`: a disk operation failed.
 * `read`: Kinetic can't read this sound or part of it.
 * `slow`, for an export or measurement: its disk gives nothing any more. Null: the project was
 * closed or the job has ended.
 */
export type SoundPiece =
  | {
      size: number;
      seconds: number;
      format: ReadableSound;
      track: number;
      edited?: true;
      noted?: number;
      bytes: Uint8Array;
    }
  | { reason: PieceFailure }
  | null;

/** What the reader (`sound-reader.ts`) and the worker that decodes one file for it
    (`worker/sound-decoder.ts`) say to each other. */
export type ToSoundWorker =
  | { type: "piece"; id: number; piece: Extract<SoundPiece, { bytes: Uint8Array }> }
  | { type: "decode"; id: number; second: number };
export type FromSoundWorker =
  | { type: "ask"; id: number; position: number; length: number }
  | { type: "opened"; rate: number; channels: number }
  | { type: "failed"; why: string }
  | ({ type: "stretch"; id: number } & Stretch);

/** One second of a sound. `length`: where it ends in this stretch; `broken`: it should go on, and why
    it doesn't. */
export interface Stretch {
  channels: Float32Array<ArrayBuffer>[];
  length: number;
  broken?: string;
}
