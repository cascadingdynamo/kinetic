/**
 * Encoder interface: the swap point for other encoders (FFmpeg fallback, GIF, WebM).
 * Frames come in as an ImageBitmap plus an integer frame index; the output is written in chunks.
 */
import { SOUND_RATE } from "@kinetic/engine";
import { registerAacEncoder } from "@mediabunny/aac-encoder";
import {
  AudioSample,
  AudioSampleSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  VideoSample,
  VideoSampleSource,
} from "mediabunny";

import {
  AAC_PACKET,
  isPlainAac,
  MAX_SOUND_DELAY,
  SOUND_BITRATE,
  soundPackets,
} from "../shared/export-sound.js";
import type { VideoSpec } from "../worker/protocol.js";
import { chooseAddOn } from "./aac-add-on.js";

type EncodeHow = { software?: boolean; samples?: number; soundAddOn?: boolean };

export interface VideoEncoderBackend {
  /** `software`: without the graphics hardware. `samples`: how much sound the video gets; left out,
      it has no sound track. `soundAddOn`: with the encoder that comes with Kinetic. */
  start(o: VideoSpec, how?: EncodeHow): Promise<void>;
  /** Encodes the bitmap as frame `frameIndex` (integer, from 0). */
  addFrame(bitmap: ImageBitmap, frameIndex: number): Promise<void>;
  /** Adds the samples (`SOUND_RATE`, in stereo) that follow those added before. */
  addSound(left: Float32Array, right: Float32Array): Promise<void>;
  /** Finalizes the file and waits for its writes. The answer: the samples of silence that the sound
      encoder put first, which players skip. */
  finish(): Promise<{ delay: number }>;
  cancel(): Promise<void>;
}

/**
 * Noise for value `n` of the sound, at most -120 dBFS: always the same for the same place, however
 * the sound is cut into blocks. Without it FFmpeg's encoder can go on for ever, or fall to a low
 * bitrate for good (docs/guide/rendering.md, "A faint noise").
 */
function noiseAt(n: number): number {
  let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) / 2 ** 31) * 1e-6;
}

/**
 * The sound of every export: AAC-LC in stereo. `checkEncoder` tries it and the export uses it, so
 * its settings are here and only here. `addOn`: with the encoder that comes with Kinetic, not the
 * computer's own, which gets a packet of silence before the sound: Windows' puts none first, and no
 * decoder can rebuild the first packet alone, so the first 21 ms would be lost. Players skip it with
 * the encoder's own silence (`seen.delay`). An encoder whose first packet couldn't pass the file's own
 * check (`checkMp4`) fails at once, not after a long export.
 */
export function soundSource(addOn = false) {
  const seen = { delay: 0, packets: 0 };
  const source = new AudioSampleSource({
    codec: "aac",
    fullCodecString: "mp4a.40.2",
    bitrate: SOUND_BITRATE,
    // Mediabunny asks for an encoder right after this, with the same object
    onEncoderConfig: (config) => {
      if (!addOn) return;
      registerAacEncoder();
      chooseAddOn(config);
    },
    onEncodedPacket: ({ timestamp }, meta) => {
      if (seen.packets++ > 0) return;
      seen.delay = Math.max(0, Math.round(-timestamp * SOUND_RATE));
      const given = meta?.decoderConfig?.description;
      const config = !given
        ? new Uint8Array(0)
        : ArrayBuffer.isView(given)
          ? new Uint8Array(given.buffer, given.byteOffset, given.byteLength)
          : new Uint8Array(given);
      if (timestamp > 0 || seen.delay > MAX_SOUND_DELAY || !isPlainAac(config))
        throw new Error(
          `The sound encoder starts at ${timestamp} s with the settings ${[...config].join(" ")}`,
        );
    },
  });
  let at = addOn ? 0 : -AAC_PACKET;
  // used again for each block: `AudioSample` takes a copy at once
  let data = new Float32Array(0);
  const give = async (left: Float32Array, right: Float32Array) => {
    const { length } = left;
    if (data.length !== 2 * length) data = new Float32Array(2 * length);
    data.set(left);
    data.set(right, length);
    // counted, not with `entries()`: that leaves 10 MB behind for each second of sound
    for (let i = 0; addOn && i < data.length; i++) {
      const noise = noiseAt(2 * (at + (i % length)) + (i < length ? 0 : 1));
      data[i] = Math.max(-1, Math.min(1, (data[i] as number) + noise));
    }
    // To 24 bits: smaller values, as a fade's end has, are one thing that keeps FFmpeg's encoder
    // going for ever. Not the only one: what ends every sound tried is the noise above.
    for (let i = 0; i < data.length; i++)
      data[i] = Math.round((data[i] as number) * 2 ** 23) / 2 ** 23;
    const sample = new AudioSample({
      data,
      format: "f32-planar",
      numberOfChannels: 2,
      sampleRate: SOUND_RATE,
      timestamp: at / SOUND_RATE,
    });
    at += length;
    try {
      await source.add(sample);
    } finally {
      sample.close();
    }
  };
  const add = async (left: Float32Array, right: Float32Array) => {
    if (at < 0) await give(new Float32Array(AAC_PACKET), new Float32Array(AAC_PACKET));
    await give(left, right);
  };
  return { source, seen, add };
}

/** H.264 in MP4 through WebCodecs (software OpenH264 in Electron on Linux) via Mediabunny. */
export class WebCodecsMp4Encoder implements VideoEncoderBackend {
  private output: Output<Mp4OutputFormat, StreamTarget> | undefined;
  private source: VideoSampleSource | undefined;
  private sound: ReturnType<typeof soundSource> | undefined;
  private fps = 30;
  private cancelled = false;

  constructor(private readonly write: (position: number, bytes: Uint8Array) => Promise<void>) {}

  /** What `checkEncoder` tries and what the export uses are both set here, and only here. */
  async start(
    o: VideoSpec,
    { software = false, samples, soundAddOn }: EncodeHow = {},
  ): Promise<void> {
    if (this.cancelled) return;
    this.fps = o.fps;
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "reserve" }),
      target: new StreamTarget(
        new WritableStream({
          write: ({ position, data }) => this.write(position, data),
        }),
        { chunked: true, chunkSize: 4 * 1024 * 1024 },
      ),
    });
    const source = new VideoSampleSource({
      codec: "avc",
      bitrate: QUALITY_HIGH,
      keyFrameInterval: 1,
      ...(software ? { hardwareAcceleration: "prefer-software" as const } : {}),
    });
    output.addVideoTrack(source, { frameRate: o.fps, maximumPacketCount: o.total });
    if (samples !== undefined) {
      this.sound = soundSource(soundAddOn);
      output.addAudioTrack(this.sound.source, { maximumPacketCount: soundPackets(samples) });
    }
    this.output = output;
    await output.start();
    this.source = source;
  }

  async addFrame(bitmap: ImageBitmap, frameIndex: number): Promise<void> {
    if (!this.source) throw new Error("encoder not started");
    // Seconds exist only here, at the container boundary; the app counts integer frames.
    const sample = new VideoSample(bitmap, {
      timestamp: frameIndex / this.fps,
      duration: 1 / this.fps,
    });
    try {
      await this.source.add(sample);
    } finally {
      sample.close();
    }
  }

  async addSound(left: Float32Array, right: Float32Array): Promise<void> {
    if (!this.sound) throw new Error("encoder not started with sound");
    await this.sound.add(left, right);
  }

  async finish(): Promise<{ delay: number }> {
    if (!this.output || !this.source) throw new Error("encoder not started");
    this.source.close();
    this.sound?.source.close();
    await this.output.finalize();
    return { delay: this.sound?.seen.delay ?? 0 };
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    // Mediabunny closes the add-on only after its running encode: if that hangs, its worker stays busy
    await this.output?.cancel();
  }
}
