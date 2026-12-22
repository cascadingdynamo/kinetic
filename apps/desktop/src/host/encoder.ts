/**
 * Encoder interface: the swap point for other encoders (FFmpeg fallback, GIF, WebM).
 * Frames come in as an ImageBitmap plus an integer frame index; the output is written in chunks.
 */
import {
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  VideoSample,
  VideoSampleSource,
} from "mediabunny";

import type { VideoSpec } from "../worker/protocol.js";

export interface VideoEncoderBackend {
  /** `software`: without the graphics hardware. */
  start(o: VideoSpec, software?: boolean): Promise<void>;
  /** Encodes the bitmap as frame `frameIndex` (integer, from 0). */
  addFrame(bitmap: ImageBitmap, frameIndex: number): Promise<void>;
  /** Finalizes the file and waits for its writes. */
  finish(): Promise<void>;
  cancel(): Promise<void>;
}

/** H.264 in MP4 through WebCodecs (software OpenH264 in Electron on Linux) via Mediabunny. */
export class WebCodecsMp4Encoder implements VideoEncoderBackend {
  private output: Output<Mp4OutputFormat, StreamTarget> | undefined;
  private source: VideoSampleSource | undefined;
  private fps = 30;
  private cancelled = false;

  constructor(private readonly write: (position: number, bytes: Uint8Array) => Promise<void>) {}

  /** What `checkEncoder` tries and what the export uses are both set here, and only here. */
  async start(o: VideoSpec, software = false): Promise<void> {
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

  async finish(): Promise<void> {
    if (!this.output || !this.source) throw new Error("encoder not started");
    this.source.close();
    await this.output.finalize();
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.output?.cancel();
  }
}
