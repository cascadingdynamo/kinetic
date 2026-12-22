/**
 * Whether this machine can encode a video, found by encoding a few frames of it with the export's
 * own encoder and settings, into memory, and reading them back (#442). Only an encoder that says no
 * is a no: a slow start, a canvas or a decoder that fails leave the answer open, and then the
 * export goes on and its own checks decide.
 */
import type { EncoderAnswer, VideoSpec } from "../worker/protocol.js";
import { WebCodecsMp4Encoder } from "./encoder.js";
import { exportSamples } from "./export-comparison.js";

const FRAMES = 3;
/** The longest one try takes. */
const TRY_MS = 10_000;

type Try = { is: "works" } | { is: "failed" | "unclear"; error: string };

function testPicture({ width, height }: VideoSpec): ImageBitmap {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  ctx.fillStyle = "#4080c0";
  ctx.fillRect(0, 0, width / 2, height);
  return canvas.transferToImageBitmap();
}

async function tryEncoder(
  video: VideoSpec,
  software: boolean,
  signal: AbortSignal,
  ms: number,
): Promise<Try> {
  const spec = { ...video, total: FRAMES };
  let file = new Uint8Array(0);
  const encoder = new WebCodecsMp4Encoder(async (position, bytes) => {
    const end = position + bytes.length;
    if (end > file.length) {
      const longer = new Uint8Array(end);
      longer.set(file);
      file = longer;
    }
    file.set(bytes, position);
  });
  const stop = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  const stopped = new Promise<never>((_, reject) => {
    stop.addEventListener("abort", () => reject(stop.reason), { once: true });
  });
  let encoding = false;
  let picture: ImageBitmap | undefined;
  const run = async () => {
    picture = testPicture(video);
    encoding = true;
    await encoder.start(spec, software);
    for (let i = 0; i < FRAMES; i++) await encoder.addFrame(picture, i);
    await encoder.finish();
    encoding = false;
    await exportSamples(
      {
        video: spec,
        frames: Array.from({ length: FRAMES }, (_, i) => i),
        size: file.length,
        read: async (position, length) => file.slice(position, position + length),
        signal: stop,
      },
      () => {},
    );
  };
  try {
    await Promise.race([run(), stopped]);
    return { is: "works" };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { is: encoding && !stop.aborted ? "failed" : "unclear", error };
  } finally {
    if (encoding) void encoder.cancel().catch(() => {});
    picture?.close();
  }
}

/** Tries the encoder the export would get, then once the one without graphics hardware. */
export async function checkEncoder(
  video: VideoSpec,
  signal: AbortSignal,
  ms = TRY_MS,
): Promise<EncoderAnswer> {
  const first = await tryEncoder(video, false, signal, ms);
  if (first.is === "works") return { software: false, errors: [] };
  signal.throwIfAborted();
  const second = await tryEncoder(video, true, signal, ms);
  if (second.is === "works") return { software: true, errors: [first.error] };
  const errors = [first.error, second.error];
  if (first.is === "failed" && second.is === "failed")
    return { software: false, failed: true, errors };
  // the one that didn't say no
  return { software: first.is === "failed", errors };
}
