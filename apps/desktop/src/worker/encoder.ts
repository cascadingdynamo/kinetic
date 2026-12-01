/**
 * Encoder interface: the swap point for other encoders (FFmpeg fallback, GIF, WebM).
 * Frames come in as an OffscreenCanvas plus an integer frame index; a file comes out.
 */
import {
  BufferTarget,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  VideoSample,
  VideoSampleSource,
} from "mediabunny";

export interface VideoEncoderBackend {
  start(o: { width: number; height: number; fps: number }): Promise<void>;
  /** Encodes the canvas's current pixels as frame `frameIndex` (integer, from 0). */
  addFrame(canvas: OffscreenCanvas, frameIndex: number): Promise<void>;
  /** Finalizes the file and returns its bytes. */
  finish(): Promise<Uint8Array>;
  cancel(): Promise<void>;
}

/** H.264 in MP4 through WebCodecs (software OpenH264 in Electron on Linux) via Mediabunny. */
export class WebCodecsMp4Encoder implements VideoEncoderBackend {
  private output: Output<Mp4OutputFormat, BufferTarget> | undefined;
  private source: VideoSampleSource | undefined;
  private fps = 30;

  async start(o: { width: number; height: number; fps: number }): Promise<void> {
    if (!(await canEncodeVideo("avc", { width: o.width, height: o.height }))) {
      throw new Error(`H.264 encoding at ${o.width}x${o.height} is not supported on this machine`);
    }
    this.fps = o.fps;
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new BufferTarget(),
    });
    const source = new VideoSampleSource({
      codec: "avc",
      bitrate: QUALITY_HIGH,
      keyFrameInterval: 1,
    });
    output.addVideoTrack(source, { frameRate: o.fps });
    await output.start();
    this.output = output;
    this.source = source;
  }

  async addFrame(canvas: OffscreenCanvas, frameIndex: number): Promise<void> {
    if (!this.source) throw new Error("encoder not started");
    // Seconds exist only here, at the container boundary; the app counts integer frames.
    const sample = new VideoSample(canvas, {
      timestamp: frameIndex / this.fps,
      duration: 1 / this.fps,
    });
    try {
      await this.source.add(sample);
    } finally {
      sample.close();
    }
  }

  async finish(): Promise<Uint8Array> {
    if (!this.output || !this.source) throw new Error("encoder not started");
    this.source.close();
    await this.output.finalize();
    const buf = this.output.target.buffer;
    if (!buf) throw new Error("encoder produced no output");
    return new Uint8Array(buf);
  }

  async cancel(): Promise<void> {
    await this.output?.cancel();
  }
}
