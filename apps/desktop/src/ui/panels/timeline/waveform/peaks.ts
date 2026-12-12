/**
 * Waveform peaks (plan Task 39, #58): pure maths, no Web Audio. A file's samples fold into one
 * byte per bucket (the loudest sample of any channel in it, 0 to 255), `PEAKS_PER_SECOND` buckets
 * a second. Folding runs in slices that give the page back between them (`pause`), so a long file
 * never stops the page. The cache file is a short header and those bytes; a clip shows the
 * buckets of its content time (the engine's `frame - from + offset`, at the project's fps).
 */

/** Buckets a second: fine enough for a zoomed-in clip, small enough to cache (an hour: 360 kB). */
export const PEAKS_PER_SECOND = 100;

export interface Peaks {
  /** Buckets a second. */
  perSecond: number;
  /** Each bucket's loudest sample, 0 (silence) to 255 (full scale). */
  peaks: Uint8Array;
}

/** Gives the page back for a moment (a task's turn), so input and drawing go on. */
const nextTurn = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/**
 * Folds `channels` (one Float32Array per channel, at `sampleRate`) into peaks, `slice` samples at
 * a time with `pause()` between slices.
 */
export async function foldPeaks(
  channels: readonly Float32Array[],
  sampleRate: number,
  o: { slice?: number; pause?: () => Promise<void> } = {},
): Promise<Peaks> {
  const slice = Math.max(1, o.slice ?? 65_536);
  const pause = o.pause ?? nextTurn;
  const n = channels.reduce((m, c) => Math.max(m, c.length), 0);
  const count = n === 0 ? 0 : Math.ceil((n * PEAKS_PER_SECOND) / sampleRate);
  const loudest = new Float32Array(count);
  for (let start = 0; start < n; start += slice) {
    if (start > 0) await pause();
    const end = Math.min(n, start + slice);
    for (const ch of channels) {
      const stop = Math.min(end, ch.length);
      for (let i = start; i < stop; i++) {
        const b = Math.floor((i * PEAKS_PER_SECOND) / sampleRate);
        const v = Math.abs(ch[i] as number);
        if (v > (loudest[b] as number)) loudest[b] = v;
      }
    }
  }
  const peaks = new Uint8Array(count);
  for (let b = 0; b < count; b++)
    peaks[b] = Math.min(255, Math.round((loudest[b] as number) * 255));
  return { perSecond: PEAKS_PER_SECOND, peaks };
}

// ---- the cache file: "KWF1", buckets a second (u16), the count (u32), then the bytes ----

const MAGIC = [0x4b, 0x57, 0x46, 0x31]; // KWF1
const HEADER = 10;

export function writePeaksFile(p: Peaks): Uint8Array {
  const out = new Uint8Array(HEADER + p.peaks.length);
  out.set(MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint16(4, p.perSecond, true);
  view.setUint32(6, p.peaks.length, true);
  out.set(p.peaks, HEADER);
  return out;
}

/** The peaks in a cache file, or null when it isn't one (then the file is decoded again). */
export function readPeaksFile(bytes: Uint8Array): Peaks | null {
  if (bytes.length < HEADER || MAGIC.some((m, i) => bytes[i] !== m)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const perSecond = view.getUint16(4, true);
  const count = view.getUint32(6, true);
  if (perSecond === 0 || bytes.length !== HEADER + count) return null;
  return { perSecond, peaks: bytes.slice(HEADER) };
}

// ---- what a clip shows ----

/** Multiply first so whole frames on a bucket edge divide exactly. A clipped viewport can
    also supply fractional frames from pixel maths. Snap only roundoff at an integer edge
    before rounding the two ends outwards, keeping genuine partial buckets (#341). */
function bucketAt(frame: number, fps: number, perSecond: number): number {
  const bucket = (frame * perSecond) / fps;
  const nearest = Math.round(bucket);
  return Math.abs(bucket - nearest) <= 4 * Number.EPSILON * Math.abs(bucket) ? nearest : bucket;
}

/** The buckets a clip's content covers: from its content start (`offset`) for its duration. */
export function clipBuckets(
  clip: { offset?: number | undefined; duration: number },
  fps: number,
  perSecond: number,
): { from: number; to: number } {
  const start = clip.offset ?? 0;
  return {
    from: Math.floor(bucketAt(start, fps, perSecond)),
    to: Math.ceil(bucketAt(start + clip.duration, fps, perSecond)),
  };
}

/**
 * One height per drawn column (0 to 1): the loudest bucket under it. Buckets past the file's end
 * are silence (a clip may run longer than its sound).
 */
export function wavePoints(
  p: Peaks,
  range: { from: number; to: number },
  columns: number,
): number[] {
  const out: number[] = [];
  const span = Math.max(0, range.to - range.from);
  if (columns <= 0 || span === 0) return out;
  for (let c = 0; c < columns; c++) {
    const a = range.from + Math.floor((c * span) / columns);
    const b = Math.max(a + 1, range.from + Math.floor(((c + 1) * span) / columns));
    out.push(loudest(p, a, b));
  }
  return out;
}

function loudest(p: Peaks, start: number, end: number): number {
  let m = 0;
  for (let i = start; i < end && i < p.peaks.length; i++) m = Math.max(m, p.peaks[i] as number);
  return m / 255;
}

/** Timeline pixels per waveform column, aligned to the clip rather than the viewport. */
export const WAVE_COLUMN_PX = 2;

/** Keep the visible portion's first pixel on the clip's grid. The final column may be
    partial: never stretch it across all the preceding columns or read past the trim. */
export function columnPeaks(
  p: Peaks,
  from: number,
  to: number,
  fps: number,
  width: number,
): number[] {
  if (!(width > 0 && to > from)) return [];
  const framesPerPixel = (to - from) / width;
  const at = (x: number) => bucketAt(x >= width ? to : from + x * framesPerPixel, fps, p.perSecond);
  const out: number[] = [];
  for (let x = 0; x < width; x += WAVE_COLUMN_PX)
    out.push(loudest(p, Math.floor(at(x)), Math.ceil(at(x + WAVE_COLUMN_PX))));
  return out;
}
