/**
 * Opens one sound file with Mediabunny and decodes it a second at a time, in a worker of its own.
 * Mediabunny believes what a file claims, and a small file can claim enough to keep it busy for
 * minutes. Here that holds up nobody else: the page (`shared/sound-reader.ts`) ends this worker
 * when an answer takes too long.
 */
import {
  AudioSampleSink,
  CustomSource,
  type EncodedPacket,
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
import { packetPlaces } from "./packet-places.js";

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
/** Packets that wait in the browser's decoder. */
const MAX_WAITING = 8;
/** How much earlier than it should a sound may end: decoders drop a last packet or two. */
const LOST_END_SECONDS = 0.15;

/** HE-AAC is coded at half its rate, 1024 samples a packet, and its decoder makes the upper half. */
const HE_AAC_PACKET = 2048;
/** Samples by which its decoder is late with everything: a file's times don't count them. */
const HE_AAC_DELAY = 962;
/** How the upper half is made is sent once a second (Apple's encoder: 0.94 s), and how the stereo is
    only counts from the time after that (1.92 s). Measured with Apple's encoder only. */
const HE_AAC_PRE_ROLL_SECONDS = 2;

type Piece = Extract<SoundPiece, { bytes: Uint8Array }>;
/** What both a browser's decoder and Mediabunny give. */
type Decoded = Pick<AudioData, "sampleRate" | "numberOfChannels" | "numberOfFrames" | "copyTo">;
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

/** Decodes its first packets: only that shows that it can be, and at what rate. */
async function openSound(ask: Ask) {
  const { size, seconds, format, track: which, edited, noted = 0 } = await ask(0, 0);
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
        // most reads are one piece, which came here as our own
        if (length <= MAX_SOUND_PIECE) return (await ask(start, length)).bytes;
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
  const channelsSaid = await track.getNumberOfChannels();
  checkFacts(await track.getSampleRate(), channelsSaid);
  const packets = new EncodedPacketSink(track);
  const pcm = format === "WAV" ? new AudioSampleSink(track) : null;
  const config = await track.getDecoderConfig();
  if (!config) throw new Error("Nothing says how it is coded");
  const codec = await track.getCodec();
  let preRoll = (await track.getPreRollDuration()) ?? 0;
  let rate = 0;
  let count = 0;
  /** The samples in a packet. The first ones can be cut: an Opus decoder drops its lead-in. */
  let each = 0;
  const look = (sample: Decoded) => {
    rate ||= sample.sampleRate;
    // some AAC starts in mono and turns stereo a few packets in
    count = Math.max(count, sample.numberOfChannels, channelsSaid);
    each = Math.max(each, sample.numberOfFrames);
  };
  if (pcm) {
    const samples = pcm.samples();
    const { value: first } = await samples.next();
    await samples.return();
    if (first) look(first);
    first?.close();
  } else {
    const one = await packets.getFirstPacket();
    const two = one && (await packets.getNextPacket(one));
    const both = [one, two].filter((packet) => packet !== null);
    await decodeRow(config, both, 1, look).catch((e) => {
      // a broken second one breaks its second, not the file
      if (each === 0) throw e;
    });
  }
  if (each === 0) throw new Error("It is empty");
  checkFacts(rate, count);
  ready = true;
  const step = 1 / (await track.getTimeResolution());
  // Apple notes the lead-in in samples as coded. Mediabunny takes them for samples of the track's
  // rate, and only where no edit list gives the lead-in: main says whether one does.
  const note = codec === "aac" && !edited ? (await input.getMetadataTags()).raw?.iTunSMPB : null;
  const said = typeof note === "string" ? note.trim().split(/\s+/)[1] : undefined;
  const leadIn = Math.max(0, Number.parseInt(said ?? "", 16) || 0);
  const taken = leadIn / (await track.getSampleRate());
  // main counts the note in other units, and can't read every note that Mediabunny can
  const indexEnd = seconds + noted - taken;
  let late = 0;
  if (codec === "aac" && each === HE_AAC_PACKET) {
    preRoll += HE_AAC_PRE_ROLL_SECONDS;
    late = HE_AAC_DELAY + (leadIn * each) / 1024 - taken * rate;
  }
  const places = packetPlaces(packets, rate, each, step, late);
  const warmUp = Math.ceil((preRoll * rate) / each - 0.01);

  /** Gives `use` what is decoded for a second and a little around it, each with its place. */
  const decodeAround = async (second: number, use: (sample: Decoded, at: number) => void) => {
    if (pcm) {
      let decoded = 0;
      for await (const sample of pcm.samples(second, second + 1))
        try {
          if (++decoded > MAX_PACKETS) throw new Error("It has too many packets a second");
          use(sample, Math.round(sample.timestamp * rate));
        } finally {
          sample.close();
        }
      return;
    }
    await places.upTo((second + 1) * rate);
    const start =
      (await packets.getPacket(places.before(second * rate), { metadataOnly: true })) ??
      (await packets.getFirstPacket({ metadataOnly: true }));
    if (!start) return;
    // a decoder needs some packets before the first one that counts, however long ago they sounded
    const warm = places.back(start.timestamp, warmUp);
    const from =
      (await packets.getKeyPacket(warm, { verifyKeyPackets: true })) ??
      (await packets.getFirstPacket());
    const at: number[] = [];
    async function* row() {
      if (!from) return;
      for await (const packet of packets.packets(from)) {
        const place = places.of(packet.timestamp);
        if (place >= (second + 1) * rate) return;
        if (at.push(place) > MAX_PACKETS) throw new Error("It has too many packets a second");
        yield packet;
      }
    }
    await decodeRow(config, row(), each / rate, (sample, n) => {
      const cut = codec === "opus" && n === 0 ? each - sample.numberOfFrames : 0;
      use(sample, (at[n] ?? 0) + cut);
    });
  };

  async function decode(second: number): Promise<Stretch> {
    const channels = Array.from({ length: count }, () => new Float32Array(rate));
    let length = 0;
    try {
      await decodeAround(second, (sample, at) => {
        if (sample.sampleRate !== rate) throw new Error("Its sample rate changes");
        const start = at - second * rate;
        const skip = Math.max(0, -start);
        const to = start + skip;
        const n = Math.min(sample.numberOfFrames - skip, rate - to);
        if (n <= 0) return;
        for (const [c, channel] of channels.entries())
          sample.copyTo(channel.subarray(to, to + n), {
            format: "f32-planar",
            planeIndex: Math.min(c, sample.numberOfChannels - 1),
            frameOffset: skip,
            frameCount: n,
          });
        length = Math.max(length, to + n);
      });
      if (length === rate) return { channels, length };
      if (await goesOn(second + length / rate, second + 1 - 0.5 / rate))
        return { channels, length, broken: "It ends too early" };
      // a pause is silence: only the end of the sound is short
      return { channels, length: places.reaches((second + 1) * rate) ? rate : length };
    } catch (e) {
      // nothing of it is kept: how far a decoder gets before it reports an error varies
      return { channels: [], length: 0, broken: String(e) };
    }
  }

  /** Whether there should be sound between `from`, where decoding ended, and `to` (seconds). */
  async function goesOn(from: number, to: number): Promise<boolean> {
    if (format !== "M4A") return Math.min(seconds, to) - from > LOST_END_SECONDS;
    // an M4A may have pauses, so its index is asked
    const until = places.before(to * rate);
    const last = await packets.getPacket(until, { metadataOnly: true });
    if (last) {
      // Cut off: by its index more follows, but its bytes lie past the end of the file. Both times are
      // the index's own, so one packet missing already counts.
      const next = last.timestamp + last.duration;
      if (
        next <= until &&
        indexEnd - next > each / rate / 2 &&
        !(await packets.getNextPacket(last, { metadataOnly: true }))
      )
        return true;
      // one before a pause is said to last until the end of the pause
      const lasts = Math.min(last.duration, each / rate);
      const end = places.of(last.timestamp) / rate + lasts;
      return Math.min(end, to) - from > LOST_END_SECONDS;
    }
    // none: they all come later
    const next = await packets.getFirstPacket({ metadataOnly: true });
    return next !== null && places.of(next.timestamp) / rate < to;
  }

  return { rate, channels: count, decode };
}

/**
 * Decodes packets that follow each other, and gives `use` the sound of each with its number in the
 * row. Not with Mediabunny's `AudioSampleSink`: that goes by the file's times, and closes a pause
 * shorter than a packet. `lasts`: each packet, in seconds.
 */
async function decodeRow(
  config: AudioDecoderConfig,
  row: Iterable<EncodedPacket> | AsyncIterable<EncodedPacket>,
  lasts: number,
  use: (sample: AudioData, n: number) => void,
): Promise<void> {
  const failed = Promise.withResolvers<never>();
  failed.promise.catch(() => {});
  const decoder = new AudioDecoder({
    output: (sample) => {
      try {
        if (sample.numberOfFrames > 0) use(sample, Math.round(sample.timestamp / 1e6 / lasts));
      } catch (e) {
        failed.reject(e);
      } finally {
        sample.close();
      }
    },
    error: (e) => failed.reject(e),
  });
  try {
    decoder.configure(config);
    let n = 0;
    for await (const packet of row) {
      while (decoder.decodeQueueSize >= MAX_WAITING) {
        const next = new Promise((go) => decoder.addEventListener("dequeue", go, { once: true }));
        await Promise.race([failed.promise, next]);
      }
      // times without a pause, from 0: decoders take others in different ways
      decoder.decode(packet.clone({ timestamp: n++ * lasts }).toEncodedAudioChunk());
    }
    await Promise.race([failed.promise, decoder.flush()]);
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
}

function checkFacts(rate: number, channels: number): void {
  if (!withinSoundLimits(rate, channels))
    throw new Error(`It has ${rate} samples a second and ${channels} channels`);
}
