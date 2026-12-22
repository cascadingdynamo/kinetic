import { SOUND_RATE } from "@kinetic/engine";
import { FPS_RANGE } from "@kinetic/project";
import {
  AudioSampleSink,
  CustomSource,
  Input,
  MP4,
  type VideoSample,
  VideoSampleSink,
} from "mediabunny";
import { PRINT_CANVAS, printInto } from "../shared/frame-prints.js";
import { exportReadBudget, increasingFrames, type VideoSpec } from "../worker/protocol.js";

/** Prints drawn and decoded frames the same way, over black as the encoder flattens them. */
export function printer() {
  const ctx = new OffscreenCanvas(PRINT_CANVAS, PRINT_CANVAS).getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  ctx.imageSmoothingQuality = "high";
  return (draw: (ctx: OffscreenCanvasRenderingContext2D) => void, out: Uint8Array, at: number) => {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, PRINT_CANVAS, PRINT_CANVAS);
    draw(ctx);
    const { data } = ctx.getImageData(0, 0, PRINT_CANVAS, PRINT_CANVAS);
    if (ctx.isContextLost()) throw new Error("The print canvas was lost");
    printInto(data, out, at);
  };
}

interface ExportBytes {
  /** The checked MP4 extent, excluding the recovery mark. */
  size: number;
  read(position: number, length: number): Promise<Uint8Array>;
  signal?: AbortSignal | undefined;
}

interface ExportSelection extends ExportBytes {
  video: VideoSpec;
  frames: readonly number[];
}

/** What a read takes beyond what a sound was asked for: about a second of it, where Mediabunny
    itself reads each packet (21 ms) alone. */
const AHEAD = 24 * 1024;

/** Runs `use` on Kinetic's own export after checkMp4, within the read limits. `seconds`: the length
    of the sound, when that is what is read. */
async function withExport(
  { size, read: readRange, signal }: ExportBytes,
  use: (input: Input) => Promise<void>,
  seconds?: number,
): Promise<void> {
  const charge = exportReadBudget(size, seconds);
  let last: { start: number; bytes: Uint8Array } = { start: 0, bytes: new Uint8Array(0) };
  const source = new CustomSource({
    getSize: () => size,
    prefetchProfile: "none",
    async read(start, end) {
      signal?.throwIfAborted();
      if (!Number.isSafeInteger(end)) throw new Error("Invalid export read");
      const { start: from, bytes: had } = last;
      if (seconds && start >= from && end <= from + had.length)
        return had.subarray(start - from, end - from);
      const length = end - start;
      const taken = seconds ? Math.max(length, Math.min(length + AHEAD, size - start)) : length;
      charge(start, taken);
      const bytes = await readRange(start, taken);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== taken)
        throw new Error("Incomplete export sample read");
      last = { start, bytes };
      return bytes.subarray(0, length);
    },
  });
  const input = new Input({ source, formats: [MP4] });
  const dispose = () => input.dispose();
  signal?.addEventListener("abort", dispose, { once: true });
  try {
    await use(input);
    signal?.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", dispose);
    if (!input.disposed) input.dispose();
  }
}

/** Sample Kinetic's own export after checkMp4. The visitor may draw each borrowed sample
 * until it returns or its promise settles. Discard the whole comparison on failure. */
export async function exportSamples(
  { video: { width, height, fps, total }, frames, size, read, signal }: ExportSelection,
  visit: (frame: number, sample: VideoSample) => void | Promise<void>,
): Promise<void> {
  signal?.throwIfAborted();
  if (
    ![width, height, fps, total, size].every((n) => Number.isSafeInteger(n) && n > 0) ||
    fps > FPS_RANGE.max
  )
    throw new Error("Invalid export selection");
  const wanted = increasingFrames(frames, total);

  await withExport({ size, read, signal }, async (input) => {
    const track = await input.getPrimaryVideoTrack();
    if (
      !track ||
      (await track.getCodec()) !== "avc" ||
      (await track.getDisplayWidth()) !== width ||
      (await track.getDisplayHeight()) !== height
    )
      throw new Error("Unexpected export video track");
    const sink = new VideoSampleSink(track);
    // Seek inside each frame, then check its start to WebCodecs' microsecond precision. That time
    // isn't the picture's own: Mediabunny gives the decoder's pictures the packets' times in order.
    // A picture the decoder drops still fails the check: each run of packets it decodes ends at a
    // wanted frame, which then gets an earlier time (our exports hold their frames in order). A
    // wrong picture in a frame's place passes: only whoever looks can see that.
    const times = wanted.map((frame) => (frame + 0.5) / fps);
    let index = 0;
    for await (const sample of sink.samplesAtTimestamps(times)) {
      try {
        signal?.throwIfAborted();
        const frame = wanted[index++];
        if (
          frame === undefined ||
          !sample ||
          sample.displayWidth !== width ||
          sample.displayHeight !== height ||
          !Number.isFinite(sample.timestamp) ||
          Math.abs(sample.timestamp - frame / fps) > 1e-6
        )
          throw new Error("Unexpected export frame");
        await visit(frame, sample);
        signal?.throwIfAborted();
      } finally {
        sample?.close();
      }
    }
    signal?.throwIfAborted();
    if (index !== wanted.length) throw new Error("Missing export frame");
  });
}

/** Decodes the sound of an export, `samples` long, as a player hears it, piece by piece in order. */
export async function exportSound(
  { samples, ...file }: ExportBytes & { samples: number },
  visit: (left: Float32Array, right: Float32Array) => void,
): Promise<void> {
  const { signal } = file;
  signal?.throwIfAborted();
  if (![samples, file.size].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error("Invalid export sound");
  await withExport(
    file,
    async (input) => {
      const track = await input.getPrimaryAudioTrack();
      if (
        !track ||
        (await track.getCodec()) !== "aac" ||
        (await track.getNumberOfChannels()) !== 2 ||
        (await track.getSampleRate()) !== SOUND_RATE
      )
        throw new Error("Unexpected export sound track");
      let at = 0;
      for await (const sample of new AudioSampleSink(track).samples()) {
        try {
          signal?.throwIfAborted();
          // before 0 lies the encoder's own silence, which players skip
          const start = Math.round(sample.timestamp * SOUND_RATE);
          // what the decoder left out isn't heard
          while (at < Math.min(start, samples)) {
            const none = new Float32Array(Math.min(SOUND_RATE, Math.min(start, samples) - at));
            visit(none, none);
            at += none.length;
          }
          at = Math.max(at, start);
          const sides = [0, 1].map((planeIndex) => {
            const side = new Float32Array(sample.numberOfFrames);
            sample.copyTo(side, { planeIndex, format: "f32-planar" });
            return side.subarray(at - start);
          }) as [Float32Array, Float32Array];
          visit(...sides);
          at += sides[0].length;
        } finally {
          sample.close();
        }
      }
      if (at === 0) throw new Error("The export's sound has no samples");
    },
    samples / SOUND_RATE,
  );
}
