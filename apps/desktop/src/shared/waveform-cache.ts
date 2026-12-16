/** Shared by the page's encoder and main's bounded cache reader. */
import { MAX_WAVEFORM_MINUTES } from "./waveform-limits.js";

/** Buckets a second: fine enough for a zoomed-in clip, small enough to cache (an hour: 360 kB). */
export const PEAKS_PER_SECOND = 100;

// KWF1 magic (4), buckets per second (u16), count (u32), then one byte per bucket.
export const PEAK_HEADER_BYTES = 4 + 2 + 4;
export const MAX_WAVEFORM_SECONDS = MAX_WAVEFORM_MINUTES * 60;
export const MAX_PEAK_BYTES =
  PEAK_HEADER_BYTES + Math.ceil(MAX_WAVEFORM_SECONDS * PEAKS_PER_SECOND);

const PREFIX = "waveform-";
const SUFFIX = ".bin";
export const waveformCacheName = (hash: string) => `${PREFIX}${hash}${SUFFIX}`;
export const isWaveformCache = (name: string) => name.startsWith(PREFIX) && name.endsWith(SUFFIX);
