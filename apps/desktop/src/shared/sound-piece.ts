/** The most bytes of a sound file one ask may name. */
export const MAX_SOUND_PIECE = 1_048_576;

/**
 * Main's answer to a page that asks for `length` bytes of a sound from `position` (0 bytes: only
 * the size). `read`: the file is there but Kinetic can't or may not read that. Null: the project
 * was closed or the job has ended.
 */
export type SoundPiece =
  | { size: number; bytes: Uint8Array }
  | { reason: "missing" | "changed" | "read" }
  | null;
