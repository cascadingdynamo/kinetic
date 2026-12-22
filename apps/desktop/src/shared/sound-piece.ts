/** The most bytes of a sound file one ask may name. */
export const MAX_SOUND_PIECE = 1_048_576;

/**
 * Main's answer to a page that asks for `length` bytes of a sound from `position` (0 bytes: only
 * the facts). They are the file's, without the places in an MP3 that aren't sound. `seconds`: how
 * long it should play, by main's own check of its header; a file that was cut off has less.
 * `read`: the file is there but isn't a sound Kinetic can read, or that part can't or may not be
 * read. Null: the project was closed or the job has ended.
 */
export type SoundPiece =
  | { size: number; seconds: number; bytes: Uint8Array }
  | { reason: "missing" | "changed" | "read" }
  | null;
