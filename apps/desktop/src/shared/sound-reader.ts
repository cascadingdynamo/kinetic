/**
 * Reads short stretches of sound files, for the Preview's page and the export's. Each page makes
 * one with its own way to ask main for pieces (`SoundPiece`); no path ever reaches it.
 *
 * A sound is decoded in stretches of one second that always begin at the same places, each with the
 * packets before it that its decoder needs. So a sample is the same whoever asks for it, in blocks
 * of any size and from the middle as from the start.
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
import type { ReadableSound } from "./readable-sounds.js";
import { MAX_SOUND_PIECE, type SoundPiece } from "./sound-piece.js";

/** What reads each sound on the one list. */
export const SOUND_FORMATS = { WAV: WAVE, MP3, M4A: MP4 } satisfies Record<
  ReadableSound,
  InputFormat
>;

/** What the mix takes; a header that claims more is refused before anything is decoded. */
const RATES = { min: 8_000, max: 192_000 };
const MAX_CHANNELS = 32; // Chromium's own limit
/** Decoded sound kept, over all files: about 170 stretches of 48 kHz stereo. */
const MAX_DECODED = 64 * 1_048_576;
/** Files kept open, and the bytes of each kept undecoded. */
const MAX_OPEN = 64;
const MAX_KEPT = 1_048_576;
/** The most a file may have Kinetic read before its first sound, and in one go (its index). */
const MAX_HEADER = 64 * 1_048_576;
/** Asks to main at a time. Main refuses more than twice as many. */
const MAX_ASKS = 4;
/** How much earlier than its index says a sound may end: decoders drop a last packet or two. */
const LOST_END_SECONDS = 0.1;

/**
 * `missing`: no file there. `changed`: not the file the project was read with. `unreadable`: it
 * can't be opened as a sound. `broken`: it opened, but can't be read from sample `at` on.
 */
export type SoundProblem = "missing" | "changed" | "unreadable" | "broken";

export class SoundError extends Error {
  constructor(
    readonly problem: SoundProblem,
    readonly sound: string,
    /** For `broken`: the first sample, at the sound's own rate, that can't be had. */
    readonly at?: number,
    cause?: unknown,
  ) {
    super(`The sound is ${problem}`, { cause });
    this.name = "SoundError";
  }
}

export interface SoundFacts {
  /** Samples a second: a whole number from 8,000 to 192,000. */
  rate: number;
  channels: number;
}

export type AskSound = (sound: string, position: number, length: number) => Promise<SoundPiece>;

/** One second of a sound. `length`: where it ends in this stretch; `broken`: it should go on. */
interface Stretch {
  channels: Float32Array[];
  length: number;
  broken?: { cause?: unknown };
}

interface OpenSound extends SoundFacts {
  sink: AudioSampleSink;
  packets: EncodedPacketSink;
}

/** Why main gave no bytes. */
class NoPiece extends Error {
  constructor(readonly problem: "missing" | "changed" | "unreadable") {
    super(`No piece: ${problem}`);
  }
}

class SoundFile {
  readonly opened: Promise<OpenSound>;
  /** Set once main gives no bytes: the file is then opened anew for the next who asks. */
  lost: NoPiece | undefined;
  /** Asks not answered yet: a file in use isn't closed to make room. */
  users = 0;
  private readonly input: Input;
  private header = 0;
  private ready = false;

  constructor(
    readonly name: string,
    private readonly ask: AskSound,
  ) {
    this.input = new Input({
      formats: Object.values(SOUND_FORMATS),
      source: new CustomSource({
        getSize: async () => (await this.piece(0, 0)).size,
        read: (start, end) => this.bytes(start, end),
        maxCacheSize: MAX_KEPT,
        prefetchProfile: "fileSystem",
        // reading ahead failed: whoever needs those bytes asks again and is told
        handleUnhandledError: () => {},
      }),
    });
    this.opened = this.open();
    this.opened.catch(() => {});
  }

  private async piece(position: number, length: number) {
    const piece = await this.ask(this.name, position, length);
    if (piece && "bytes" in piece && piece.bytes.length === length) return piece;
    const reason = piece && "reason" in piece ? piece.reason : "changed";
    this.lost = new NoPiece(reason === "read" ? "unreadable" : reason);
    throw this.lost;
  }

  private async bytes(start: number, end: number): Promise<Uint8Array> {
    const length = end - start;
    if (!this.ready) this.header += length;
    if (Math.max(length, this.header) > MAX_HEADER) throw new Error("Its header is too large");
    const out = new Uint8Array(length);
    for (let at = 0; at < length; at += MAX_SOUND_PIECE) {
      const n = Math.min(MAX_SOUND_PIECE, length - at);
      out.set((await this.piece(start + at, n)).bytes, at);
    }
    return out;
  }

  /** Decodes its first packet: only that shows that it can be, and at what rate. */
  private async open(): Promise<OpenSound> {
    const track = await this.input.getPrimaryAudioTrack();
    if (!track) throw new Error("It has no sound");
    const claimed = [await track.getSampleRate(), await track.getNumberOfChannels()] as const;
    checkFacts(...claimed);
    const sink = new AudioSampleSink(track);
    const samples = sink.samples();
    const { value: first } = await samples.next();
    await samples.return();
    if (!first) throw new Error("It is empty");
    const { sampleRate: rate, numberOfChannels: channels } = first;
    first.close();
    checkFacts(rate, channels);
    this.ready = true;
    return { rate, channels, sink, packets: new EncodedPacketSink(track) };
  }

  async decode(second: number): Promise<Stretch> {
    const { rate, channels: count, sink, packets } = await this.opened;
    const channels = Array.from({ length: count }, () => new Float32Array(rate));
    let length = 0;
    try {
      for await (const sample of sink.samples(second, second + 1)) {
        try {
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
      return (await this.goesOn(packets, second + length / rate, second + 1))
        ? { channels, length, broken: {} }
        : { channels, length };
    } catch (cause) {
      if (this.lost || this.input.disposed) throw cause;
      // nothing of it is kept: how far a decoder gets before it reports an error varies
      return { channels, length: 0, broken: { cause } };
    }
  }

  /** Whether its index names sound between `from`, where decoding ended, and `to` (seconds). */
  private async goesOn(packets: EncodedPacketSink, from: number, to: number): Promise<boolean> {
    const last = await packets.getPacket(to, { metadataOnly: true });
    if (last) return Math.min(last.timestamp + last.duration, to) - from > LOST_END_SECONDS;
    // None: they all come later, or its bytes lie past the end of the file. An MP3 has no index,
    // so there that is only its very last packet.
    if ((await this.input.getFormat()) === MP3) return false;
    const first = await packets.getFirstPacket({ metadataOnly: true });
    return first !== null && first.timestamp < to;
  }

  close(): void {
    if (!this.input.disposed) this.input.dispose();
  }
}

function checkFacts(rate: number, channels: number): void {
  if (!Number.isInteger(rate) || rate < RATES.min || rate > RATES.max)
    throw new Error(`Its sample rate is ${rate}`);
  if (channels < 1 || channels > MAX_CHANNELS) throw new Error(`It has ${channels} channels`);
}

export class SoundFiles {
  // both in the order they were last used
  private readonly files = new Map<string, SoundFile>();
  private readonly stretches = new Map<string, { promise: Promise<Stretch>; bytes: number }>();
  private decoded = 0;
  private asking = 0;
  private readonly waiting: (() => void)[] = [];
  private closed = false;

  constructor(private readonly ask: AskSound) {}

  /** Opens a sound and decodes its first packet: `missing`, `changed` or `unreadable` otherwise. */
  facts(sound: string, signal?: AbortSignal): Promise<SoundFacts> {
    return this.use(sound, signal, async (file) => {
      const { rate, channels } = await file.opened;
      return { rate, channels };
    });
  }

  /**
   * The samples [from, to) of every channel, at the sound's own rate. Shorter where the sound ends,
   * empty after it. Rejects with a `SoundError`, or as `signal` says once it is aborted. What was
   * being decoded for an aborted ask is at most a second of sound, and is kept.
   */
  async samples(
    sound: string,
    from: number,
    to: number,
    signal?: AbortSignal,
  ): Promise<Float32Array[]> {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
      throw new RangeError(`Not a stretch of sound: ${from} to ${to}`);
    return this.use(sound, signal, async (file) => {
      const { rate, channels } = await file.opened;
      const out = Array.from({ length: channels }, () => new Float32Array(to - from));
      let length = 0;
      for (let second = Math.floor(from / rate); second * rate < to; second++) {
        const stretch = await this.stretch(file, second, rate * channels * 4);
        signal?.throwIfAborted();
        const start = second * rate;
        const [first, end] = [Math.max(from, start), Math.min(to, start + stretch.length)];
        if (first < end) {
          for (const [c, channel] of stretch.channels.entries())
            out[c]?.set(channel.subarray(first - start, end - start), first - from);
          length = end - from;
        }
        if (stretch.broken && to > start + stretch.length)
          throw new SoundError("broken", sound, start + stretch.length, stretch.broken.cause);
      }
      return length === to - from ? out : out.map((channel) => channel.subarray(0, length));
    });
  }

  /** Stops all reading and forgets everything. Whoever still waits gets an `AbortError`. */
  close(): void {
    this.closed = true;
    for (const file of [...this.files.values()]) this.drop(file);
    this.stretches.clear();
    for (const go of this.waiting.splice(0)) go();
  }

  private async use<T>(
    sound: string,
    signal: AbortSignal | undefined,
    work: (file: SoundFile) => Promise<T>,
  ): Promise<T> {
    signal?.throwIfAborted();
    this.throwIfClosed();
    const file = this.fileOf(sound);
    file.users++;
    const done = work(file)
      .catch((cause) => {
        this.throwIfClosed();
        if (cause instanceof SoundError) throw cause;
        signal?.throwIfAborted();
        if (file.lost) this.drop(file);
        throw new SoundError(file.lost?.problem ?? "unreadable", sound, undefined, cause);
      })
      .finally(() => file.users--);
    if (!signal) return done;
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await Promise.race([done, aborted]);
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  private throwIfClosed(): void {
    if (this.closed) throw new DOMException("The sounds were closed", "AbortError");
  }

  private fileOf(sound: string): SoundFile {
    const file = this.files.get(sound) ?? new SoundFile(sound, (...asked) => this.limited(asked));
    this.files.delete(sound);
    this.files.set(sound, file);
    for (const old of this.files.values()) {
      if (this.files.size <= MAX_OPEN) break;
      if (old !== file && old.users === 0) this.drop(old);
    }
    return file;
  }

  private drop(file: SoundFile): void {
    file.close();
    if (this.files.get(file.name) === file) this.files.delete(file.name);
  }

  private stretch(file: SoundFile, second: number, bytes: number): Promise<Stretch> {
    const key = `${second} ${file.name}`;
    let kept = this.stretches.get(key);
    if (kept) this.stretches.delete(key);
    else {
      const made = { promise: file.decode(second), bytes };
      kept = made;
      this.decoded += bytes;
      made.promise.catch(() => {
        if (this.stretches.get(key) !== made) return;
        this.stretches.delete(key);
        this.decoded -= bytes;
      });
    }
    this.stretches.set(key, kept);
    for (const [old, { bytes: size }] of this.stretches) {
      if (this.decoded <= MAX_DECODED || old === key) break;
      this.stretches.delete(old);
      this.decoded -= size;
    }
    return kept.promise;
  }

  /** One ask to main, once fewer than `MAX_ASKS` are under way. */
  private async limited(asked: Parameters<AskSound>): Promise<SoundPiece> {
    if (this.asking < MAX_ASKS) this.asking++;
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      this.throwIfClosed();
      return await this.ask(...asked);
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.asking--;
    }
  }
}
