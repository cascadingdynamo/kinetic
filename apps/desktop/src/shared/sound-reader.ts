/**
 * Reads short stretches of sound files, for the Preview's page and the export's. Each page makes
 * one with its own way to ask main for pieces (`SoundPiece`); no path ever reaches it.
 *
 * A sound is decoded in stretches of one second that always begin at the same places, each with the
 * packets before it that its decoder needs. So a sample is the same whoever asks for it, in blocks
 * of any size and from the middle as from the start.
 *
 * Main has checked a file's claims before it hands out a piece (`main/sound-files.ts`), because
 * Mediabunny believes them.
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
import { takeTurns } from "./take-turns.js";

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
/** Packets decoded for one second of sound. AAC has at most 188, but a file can say they last almost nothing. */
const MAX_PACKETS = 1_000;
/** Asks to main at a time. Main reads twice as many at once for all who ask. */
const MAX_ASKS = 4;
/** How much earlier than it should a sound may end: decoders drop a last packet or two. */
const LOST_END_SECONDS = 0.15;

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
  /** Set once main gives no bytes: the file is then opened anew for the next who asks. An
      `AbortError` when its project or export is over. */
  lost: NoPiece | DOMException | undefined;
  /** Asks that still wait for an answer: a file in use isn't closed to make room. */
  users = 0;
  /** Reads that wait for the next ask. */
  private readonly paused: (() => void)[] = [];
  /** How long it should play. */
  private seconds = 0;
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
    if (piece && "bytes" in piece && piece.bytes.length === length) {
      this.seconds = piece.seconds;
      return piece;
    }
    const reason = piece && "reason" in piece ? piece.reason : "changed";
    this.lost = piece
      ? new NoPiece(reason === "read" ? "unreadable" : reason)
      : new DOMException("The project or export is over", "AbortError");
    throw this.lost;
  }

  private async bytes(start: number, end: number): Promise<Uint8Array> {
    const length = end - start;
    if (!this.ready) this.header += length;
    if (Math.max(length, this.header) > MAX_HEADER) throw new Error("Its header is too large");
    const out = new Uint8Array(length);
    for (let at = 0; at < length; at += MAX_SOUND_PIECE) {
      // Whoever asked has gone (a jump far into an MP3 reads all before it). Failing here would
      // make Mediabunny lose its place, so it waits, and goes on from there with the next ask.
      while (this.users === 0 && !this.input.disposed)
        await new Promise<void>((go) => this.paused.push(go));
      if (this.input.disposed) throw new Error("The file was closed");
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
      return (await this.goesOn(packets, second + length / rate, second + 1 - 0.5 / rate))
        ? { channels, length, broken: {} }
        : { channels, length };
    } catch (cause) {
      if (this.lost || this.input.disposed) throw cause;
      // nothing of it is kept: how far a decoder gets before it reports an error varies
      return { channels, length: 0, broken: { cause } };
    }
  }

  /** Whether there should be sound between `from`, where decoding ended, and `to` (seconds). */
  private async goesOn(packets: EncodedPacketSink, from: number, to: number): Promise<boolean> {
    if ((await this.input.getFormat()) !== MP4)
      return Math.min(this.seconds, to) - from > LOST_END_SECONDS;
    // an M4A may have pauses, so its index is asked
    const last = await packets.getPacket(to, { metadataOnly: true });
    if (last) return Math.min(last.timestamp + last.duration, to) - from > LOST_END_SECONDS;
    // none: they all come later, or its bytes lie past the end of the file
    const first = await packets.getFirstPacket({ metadataOnly: true });
    return first !== null && first.timestamp < to;
  }

  /** Someone asks: reading goes on. */
  join(): void {
    this.users++;
    for (const go of this.paused.splice(0)) go();
  }

  close(): void {
    if (!this.input.disposed) this.input.dispose();
    for (const go of this.paused.splice(0)) go();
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
  private readonly inTurn = takeTurns(MAX_ASKS);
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
   * empty after it. Rejects with a `SoundError`, or as `signal` says once it is aborted.
   *
   * The arrays are the caller's own: it may keep and change them, so the mix (`mixSound`) can hold
   * them. Ask well before they are to be heard: an MP3 has no index, so the first jump far into a
   * long one reads everything before that place, about a second for an hour of sound. An aborted
   * ask stops that reading; the next one for the same sound goes on from there.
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
  }

  private async use<T>(
    sound: string,
    signal: AbortSignal | undefined,
    work: (file: SoundFile) => Promise<T>,
  ): Promise<T> {
    signal?.throwIfAborted();
    this.throwIfClosed();
    const file = this.fileOf(sound);
    file.join();
    const done = work(file).catch((cause) => {
      this.throwIfClosed();
      if (cause instanceof SoundError) throw cause;
      signal?.throwIfAborted();
      if (file.lost) this.drop(file);
      if (file.lost instanceof DOMException) throw file.lost;
      throw new SoundError(file.lost?.problem ?? "unreadable", sound, undefined, cause);
    });
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    const stop = () => reject(signal?.reason);
    signal?.addEventListener("abort", stop, { once: true });
    try {
      return await Promise.race([done, aborted]);
    } finally {
      signal?.removeEventListener("abort", stop);
      file.users--;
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

  private limited(asked: Parameters<AskSound>): Promise<SoundPiece> {
    return this.inTurn(async () => {
      this.throwIfClosed();
      return this.ask(...asked);
    });
  }
}
