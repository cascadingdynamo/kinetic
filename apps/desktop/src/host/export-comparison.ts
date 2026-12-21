import { FPS_RANGE } from "@kinetic/project";
import { CustomSource, Input, MP4, type VideoSample, VideoSampleSink } from "mediabunny";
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

interface ExportSelection {
  video: VideoSpec;
  frames: readonly number[];
  /** The checked MP4 extent, excluding the recovery mark. */
  size: number;
  read(position: number, length: number): Promise<Uint8Array>;
  signal?: AbortSignal;
}

/** Sample Kinetic's own export after checkMp4. The visitor may draw each borrowed sample
 * until it returns or its promise settles. Discard the whole comparison on failure. */
export async function exportSamples(
  { video: { width, height, fps, total }, frames, size, read: readRange, signal }: ExportSelection,
  visit: (frame: number, sample: VideoSample) => void | Promise<void>,
): Promise<void> {
  signal?.throwIfAborted();
  if (
    ![width, height, fps, total, size].every((n) => Number.isSafeInteger(n) && n > 0) ||
    fps > FPS_RANGE.max
  )
    throw new Error("Invalid export selection");
  const wanted = increasingFrames(frames, total);

  const charge = exportReadBudget(size);
  const source = new CustomSource({
    getSize: () => size,
    prefetchProfile: "none",
    async read(start, end) {
      signal?.throwIfAborted();
      const length = end - start;
      if (!Number.isSafeInteger(end)) throw new Error("Invalid export read");
      charge(start, length);
      const bytes = await readRange(start, length);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== length)
        throw new Error("Incomplete export sample read");
      return bytes;
    },
  });
  const input = new Input({ source, formats: [MP4] });
  const dispose = () => input.dispose();
  signal?.addEventListener("abort", dispose, { once: true });
  try {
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
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", dispose);
    if (!input.disposed) input.dispose();
  }
}
