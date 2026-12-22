/**
 * The one list of sounds Kinetic can read, by the names people know. Import reads the length of
 * each (`main/sound-length.ts`); a sound added here doesn't compile until it can.
 */
export const READABLE_SOUNDS = ["WAV", "MP3", "M4A"] as const;
export type ReadableSound = (typeof READABLE_SOUNDS)[number];

/** What the mix takes. 32 channels are also the browser's own limit. Import and reading both ask
    here, so neither accepts a sound that the other refuses. */
export const SOUND_LIMITS = { minRate: 8_000, maxRate: 192_000, channels: 32 };
export const withinSoundLimits = (rate: number, channels: number) =>
  Number.isInteger(rate) &&
  rate >= SOUND_LIMITS.minRate &&
  rate <= SOUND_LIMITS.maxRate &&
  channels >= 1 &&
  channels <= SOUND_LIMITS.channels;

/** The longest a sound is believed to be: a day. An M4A of a few KB can claim millions of seconds. */
export const MAX_SOUND_SECONDS = 86_400;
