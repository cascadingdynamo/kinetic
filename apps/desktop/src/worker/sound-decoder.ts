/**
 * Opens one sound file with Mediabunny and decodes it a second at a time, in a worker of its own.
 * Mediabunny believes what a file claims, and a small file can claim enough to keep it busy for
 * minutes. Here that holds up nobody else: the page (`shared/sound-reader.ts`) ends this worker
 * when an answer takes too long.
 */
import {
  AudioSampleSink,
  CustomSource,
  EncodedPacketSink,
  Input,
  type InputFormat,
  MP3,
  MP4,
  WAVE,
} from "mediabunny";
import { type ReadableSound, withinSoundLimits } from "../shared/readable-sounds.js";
import {
  type FromSoundWorker,
  MAX_SOUND_PIECE,
  type SoundPiece,
  type Stretch,
  type ToSoundWorker,
} from "../shared/sound-piece.js";

/** What reads each sound on the one list. */
export const SOUND_FORMATS = { WAV: WAVE, MP3, M4A: MP4 } satisfies Record<
  ReadableSound,
  InputFormat
>;

/** The bytes of the file kept undecoded. */
const MAX_KEPT = 1_048_576;
/** The most a file may have Kinetic read before its first sound, and in one go (its index). */
const MAX_HEADER = 64 * 1_048_576;
/** Packets decoded for one second of sound. AAC has at most 188, but a file can say they last almost nothing. */
const MAX_PACKETS = 1_000;
/** How much earlier than it should a sound may end: decoders drop a last packet or two. */
const LOST_END_SECONDS = 0.15;

type Piece = Extract<SoundPiece, { bytes: Uint8Array }>;
type Ask = (position: number, length: number) => Promise<Piece>;

/** The worker's own end: `self`, or a stand-in where there is no worker. */
export interface SoundPort {
  postMessage(m: FromSoundWorker, transfer?: ArrayBuffer[]): void;
  onmessage: ((e: { data: ToSoundWorker }) => void) | null;
}

export function serveSound(port: SoundPort): void {
  const waiting = new Map<number, (piece: Piece) => void>();
  let asked = 0;
  const file = openSound(
    (position, length) =>
      new Promise((done) => {
        waiting.set(++asked, done);
        port.postMessage({ type: "ask", id: asked, position, length });
      }),
  );
  file.then(
    ({ rate, channels }) => port.postMessage({ type: "opened", rate, channels }),
    (e) => port.postMessage({ type: "failed", why: String(e) }),
  );
  port.onmessage = async ({ data }) => {
    if (data.type === "piece") {
      waiting.get(data.id)?.(data.piece);
      waiting.delete(data.id);
      return;
    }
    // asked only once it is open
    const stretch = await (await file).decode(data.second);
    port.postMessage(
      { type: "stretch", id: data.id, ...stretch },
      stretch.channels.map((channel) => channel.buffer),
    );
  };
}

/** Decodes its first packet: only that shows that it can be, and at what rate. */
async function openSound(ask: Ask) {
  const { size, seconds, format, track: which } = await ask(0, 0);
  let header = 0;
  let ready = false;
  const input = new Input({
    // main decided what it is: another reader could make something else of the same bytes
    formats: [SOUND_FORMATS[format]],
    source: new CustomSource({
      getSize: () => size,
      read: async (start, end) => {
        const length = end - start;
        if (!ready) header += length;
        if (Math.max(length, header) > MAX_HEADER) throw new Error("Its header is too large");
        const out = new Uint8Array(length);
        for (let at = 0; at < length; at += MAX_SOUND_PIECE)
          out.set((await ask(start + at, Math.min(MAX_SOUND_PIECE, length - at))).bytes, at);
        return out;
      },
      maxCacheSize: MAX_KEPT,
      prefetchProfile: "fileSystem",
      // reading ahead failed: whoever needs those bytes asks again and is told
      handleUnhandledError: () => {},
    }),
  });
  const track = (await input.getAudioTracks())[which];
  if (!track) throw new Error("It has no sound");
  checkFacts(await track.getSampleRate(), await track.getNumberOfChannels());
  const sink = new AudioSampleSink(track);
  const packets = new EncodedPacketSink(track);
  const samples = sink.samples();
  const { value: first } = await samples.next();
  await samples.return();
  if (!first) throw new Error("It is empty");
  const { sampleRate: rate, numberOfChannels: count } = first;
  first.close();
  checkFacts(rate, count);
  ready = true;

  async function decode(second: number): Promise<Stretch> {
    const channels = Array.from({ length: count }, () => new Float32Array(rate));
    let length = 0;
    let decoded = 0;
    try {
      for await (const sample of sink.samples(second, second + 1)) {
        try {
          if (++decoded > MAX_PACKETS) throw new Error("It has too many packets a second");
          if (sample.sampleRate !== rate) throw new Error("Its sample rate changes");
          const start = Math.round((sample.timestamp - second) * rate);
          const skip = Math.max(0, -start);
          const to = start + skip;
          const n = Math.min(sample.numberOfFrames - skip, rate - to);
          if (n <= 0) continue;
          for (const [c, channel] of channels.entries())
            sample.copyTo(channel.subarray(to, to + n), {
              format: "f32-planar",
              // some AAC starts in mono and turns stereo a few packets in
              planeIndex: Math.min(c, sample.numberOfChannels - 1),
              frameOffset: skip,
              frameCount: n,
            });
          length = Math.max(length, to + n);
        } finally {
          sample.close();
        }
      }
      if (length === rate) return { channels, length };
      return (await goesOn(second + length / rate, second + 1 - 0.5 / rate))
        ? { channels, length, broken: "It ends too early" }
        : { channels, length };
    } catch (e) {
      // nothing of it is kept: how far a decoder gets before it reports an error varies
      return { channels: [], length: 0, broken: String(e) };
    }
  }

  /** Whether there should be sound between `from`, where decoding ended, and `to` (seconds). */
  async function goesOn(from: number, to: number): Promise<boolean> {
    if (format !== "M4A") return Math.min(seconds, to) - from > LOST_END_SECONDS;
    // an M4A may have pauses, so its index is asked
    const last = await packets.getPacket(to, { metadataOnly: true });
    if (last) return Math.min(last.timestamp + last.duration, to) - from > LOST_END_SECONDS;
    // none: they all come later, or its bytes lie past the end of the file
    const next = await packets.getFirstPacket({ metadataOnly: true });
    return next !== null && next.timestamp < to;
  }

  return { rate, channels: count, decode };
}

function checkFacts(rate: number, channels: number): void {
  if (!withinSoundLimits(rate, channels))
    throw new Error(`It has ${rate} samples a second and ${channels} channels`);
}
