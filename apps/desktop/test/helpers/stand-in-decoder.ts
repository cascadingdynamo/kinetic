/** The browser's `AudioDecoder`, which Node hasn't, for MP3 and AAC: it shows which packets it was
    given, and in which order. */
import { AudioSample, EncodedPacket } from "mediabunny";
import { vi } from "vitest";

/** Packets a decoder has to have had before its sound is right, as the formats say. */
const WARM_UP: Record<string, number> = { mp3: 7, "mp4a.40.2": 1 };
/** The seconds an HE-AAC decoder may need, measured with Apple's encoder: 0.94 for the upper half, 1.92
    for the stereo. */
const HE_WARM_UP_SECONDS = 1.92;
/** A packet that holds `BAD` can't be decoded, one with `MONO` or `BOTH` comes out with one channel or
    two, one with `FAST` at another rate. */
export const [BAD, MONO, BOTH, FAST] = ["BAD!", "MONO", "BOTH", "FAST"].map((text) =>
  Buffer.alloc(24, text),
) as [Buffer, Buffer, Buffer, Buffer];

/** What the decoders of a test did. */
export const decoders = {
  made: 0,
  closed: 0,
  decoded: 0,
  /** All sound that came out. */
  given: [] as AudioSample[],
  /** Set by a test: each packet waits in a queue for a moment, as in a browser. */
  slow: false,
  mostWaiting: 0,
  /** Set by a test: it finds HE-AAC, so twice the samples come out of each packet, at so many times
      the rate that the file's settings say. */
  he: 0,
};
const packetSize = (codec: string) => (codec === "mp3" ? 1152 : 1024);

/**
 * Sample `i` of the sound, counted from its first packet, comes out as `i + 1`, one more on
 * the second channel, or as -9 when the decoder wasn't warm yet.
 */
class StandIn extends EventTarget {
  static isConfigSupported = async (config: AudioDecoderConfig) => ({ supported: true, config });
  state: CodecState = "unconfigured";
  decodeQueueSize = 0;
  private queue = Promise.resolve();
  private had = 0;
  private config: AudioDecoderConfig | undefined;
  constructor(private readonly to: AudioDecoderInit) {
    super();
    decoders.made++;
  }
  configure(config: AudioDecoderConfig) {
    this.config = config;
    this.state = "configured";
  }
  decode(chunk: { packet: EncodedPacket }) {
    if (!decoders.slow) {
      this.now(chunk);
      return;
    }
    decoders.mostWaiting = Math.max(decoders.mostWaiting, ++this.decodeQueueSize);
    this.queue = this.queue.then(async () => {
      await new Promise((go) => setImmediate(go));
      this.decodeQueueSize--;
      if (this.state === "configured") this.now(chunk);
      this.dispatchEvent(new Event("dequeue"));
    });
  }
  private now({ packet }: { packet: EncodedPacket }) {
    const { config } = this;
    if (!config || this.state !== "configured") throw new Error("it is closed");
    decoders.decoded++;
    const holds = (mark: Buffer) => Buffer.from(packet.data).includes(mark);
    if (holds(BAD)) {
      this.close();
      this.to.error(new DOMException("a broken packet", "EncodingError"));
      return;
    }
    const channels = holds(MONO) ? 1 : holds(BOTH) ? 2 : config.numberOfChannels;
    const n = packetSize(config.codec) * (decoders.he ? 2 : 1);
    const rate = config.sampleRate * (decoders.he || 1);
    const needs = decoders.he
      ? Math.ceil((HE_WARM_UP_SECONDS * rate) / n)
      : (WARM_UP[config.codec] ?? 0);
    const start = packet.sequenceNumber * n + 1;
    const warm = packet.sequenceNumber === 0 || this.had >= needs;
    // from the first packet on, everything is right
    this.had = packet.sequenceNumber === 0 ? Infinity : this.had + 1;
    const data = new Float32Array(n * channels);
    for (let i = 0; i < data.length; i++)
      data[i] = warm ? start + Math.floor(i / channels) + (i % channels) : -9;
    const sample = new AudioSample({
      data,
      format: "f32",
      numberOfChannels: channels,
      sampleRate: holds(FAST) ? rate + 1 : rate,
      timestamp: packet.timestamp,
    });
    // a browser counts in microseconds
    Object.defineProperty(sample, "timestamp", { value: packet.microsecondTimestamp });
    decoders.given.push(sample);
    this.to.output(sample as unknown as AudioData);
  }
  async flush() {
    await this.queue;
  }
  close() {
    if (this.state === "closed") return;
    this.state = "closed";
    decoders.closed++;
  }
}

/** Puts it in place for a test file, or for one test. */
export function standInDecoder(): void {
  Object.assign(decoders, {
    made: 0,
    closed: 0,
    decoded: 0,
    given: [],
    slow: false,
    mostWaiting: 0,
    he: 0,
  });
  vi.stubGlobal("AudioDecoder", StandIn);
  vi.stubGlobal("AudioData", AudioSample);
  vi.spyOn(EncodedPacket.prototype, "toEncodedAudioChunk").mockImplementation(function (
    this: EncodedPacket,
  ) {
    return { packet: this } as unknown as EncodedAudioChunk;
  });
}
