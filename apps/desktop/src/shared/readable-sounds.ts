/**
 * The one list of sounds Kinetic can read, by the names people know. Import reads the length of
 * each (`main/sound-length.ts`); a sound added here doesn't compile until it can.
 */
export const READABLE_SOUNDS = ["WAV", "MP3", "M4A"] as const;
export type ReadableSound = (typeof READABLE_SOUNDS)[number];
