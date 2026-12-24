/** What the sound in an exported video is: the encoder's settings and the file's check agree here. */
import { type SoundItem, sampleAtFrame } from "@kinetic/engine";
import type { ExportSound } from "../worker/protocol.js";

/** Bits a second: the most that Windows' own encoder takes for stereo. */
export const SOUND_BITRATE = 192_000;
/** What of a project's `items` is heard in the frames `first` to `last`, or undefined when nothing
    is: the video then gets no sound track. */
export function soundIn(
  items: readonly SoundItem[],
  fps: number,
  { first, last }: { first: number; last: number },
): ExportSound | undefined {
  const [start, end] = [sampleAtFrame(first, fps), sampleAtFrame(last + 1, fps)];
  const heard = items.filter((i) => i.start < end && i.end > start);
  return heard.length > 0 ? { items: heard, start, length: end - start } : undefined;
}
/** Samples in one AAC packet. */
export const AAC_PACKET = 1024;
/** The most silence, in samples, that an encoder may put first. */
export const MAX_SOUND_DELAY = 4 * AAC_PACKET;
/** AAC-LC, 48 kHz, stereo, 1,024 samples a packet, as hex. FFmpeg's encoder adds that the sound has
    no extension (SBR). Anything else could hold one, which some decoders search for in every byte. */
const AAC_CONFIGS = ["1190", "119056e500"];
export const isPlainAac = (config: Uint8Array) =>
  AAC_CONFIGS.includes([...config].map((b) => b.toString(16).padStart(2, "0")).join(""));
/** The most packets that `samples` can take, with what the encoder puts around them. */
export const soundPackets = (samples: number, delay = MAX_SOUND_DELAY) =>
  Math.ceil((samples + delay) / AAC_PACKET) + 2;
