import { FPS_RANGE } from "@kinetic/project";
import { CustomSource, Input, MP4, type VideoSample, VideoSampleSink } from "mediabunny";
import type { VideoSpec } from "../worker/protocol.js";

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
    fps > FPS_RANGE.max ||
    !Array.isArray(frames) ||
    frames.length < 1 ||
    frames.length > 8
  )
    throw new Error("Invalid export selection");
  const wanted = [...frames];
  let previous = -1;
  for (const frame of wanted) {
    if (!Number.isSafeInteger(frame) || frame <= previous || frame >= total)
      throw new Error("Expected increasing frame numbers within the export");
    previous = frame;
  }

  // Bound both large samples and repeated tiny reads, independently of movie length.
  let bytesLeft = 256 * 1024 * 1024;
  let readsLeft = 8192;
  const source = new CustomSource({
    getSize: () => size,
    prefetchProfile: "none",
    async read(start, end) {
      signal?.throwIfAborted();
      const length = end - start;
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end > size ||
        length <= 0 ||
        length > 16 * 1024 * 1024 ||
        length > bytesLeft ||
        readsLeft === 0
      )
        throw new Error("Export sample read outside limits");
      bytesLeft -= length;
      readsLeft--;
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
    // Seek inside each frame, then check its start to WebCodecs' microsecond precision.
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
