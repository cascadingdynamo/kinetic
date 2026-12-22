import {
  AudioSample,
  AudioSampleSink,
  CustomSource,
  EncodedPacket,
  EncodedPacketSink,
  Input,
  type InputAudioTrack,
  InputVideoTrack,
  VideoSample,
  VideoSampleSink,
} from "mediabunny";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportSamples, exportSound } from "../../src/host/export-comparison.js";
import { decodesEvery, EXPORT_READS } from "../../src/worker/protocol.js";
import { madeMp4, soundFor } from "../helpers/made-mp4.js";

vi.mock("mediabunny", async (original) => {
  const media = await original<typeof import("mediabunny")>();
  return { ...media, CustomSource: vi.fn(media.CustomSource) };
});

const video = { width: 32, height: 16, fps: 24, total: 120 };
function request(frames = [1]) {
  return {
    frames,
    video,
    size: 8192,
    read: vi.fn(async (_at: number, length: number) => new Uint8Array(length)),
  };
}

function picture(timestamp: number, width = video.width) {
  const sample = new VideoSample(new Uint8Array(width * video.height * 4), {
    timestamp,
    format: "RGBA",
    codedWidth: width,
    codedHeight: video.height,
  });
  vi.spyOn(sample, "close");
  return sample;
}

// No WebCodecs in Node. The streaming integration test supplies a real track and decoder.
function decode(...samples: (VideoSample | null)[]) {
  const track: InputVideoTrack = Object.create(InputVideoTrack.prototype);
  vi.spyOn(track, "getDisplayWidth").mockResolvedValue(video.width);
  vi.spyOn(track, "getDisplayHeight").mockResolvedValue(video.height);
  vi.spyOn(track, "getCodec").mockResolvedValue("avc");
  vi.spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(track);
  return vi
    .spyOn(VideoSampleSink.prototype, "samplesAtTimestamps")
    .mockImplementation(async function* () {
      yield* samples;
    });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("seeks only the selected frames and lends each sample until its visitor finishes", async () => {
  const first = picture(0.041666);
  const last = picture(119 / video.fps);
  const sink = decode(first, last);
  const dispose = vi.spyOn(Input.prototype, "dispose");
  const seen: number[] = [];
  await exportSamples(request([1, 119]), async (frame, sample) => {
    await Promise.resolve();
    expect(sample.close).not.toHaveBeenCalled();
    if (frame === 119) expect(first.close).toHaveBeenCalledOnce();
    seen.push(frame);
  });
  expect(sink).toHaveBeenCalledWith([1.5 / video.fps, 119.5 / video.fps]);
  expect(seen).toEqual([1, 119]);
  expect(last.close).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});

it.each([30, 60, 240])("accepts microsecond timestamps at %i frames per second", async (fps) => {
  const job = request([1, 2, 3, 4, 5, 6, 7, 8]);
  const selected = [...job.frames];
  decode(...selected.map((frame) => picture(Math.trunc((frame * 1e6) / fps) / 1e6)));
  const seen: number[] = [];
  await exportSamples({ ...job, video: { ...video, fps } }, (frame) => {
    job.frames.length = 0;
    seen.push(frame);
  });
  expect(seen).toEqual(selected);
});

it.each([[], [-1], [0.5], [Number.NaN], [120], [2, 2], [2, 1]].map((frames) => ({ frames })))(
  "refuses an invalid selection before reading ($frames)",
  async ({ frames }) => {
    const job = request(frames);
    await expect(exportSamples(job, vi.fn())).rejects.toThrow();
    expect(job.read).not.toHaveBeenCalled();
  },
);

it.each([0, -1, 4.5, Number.MAX_SAFE_INTEGER + 1])("refuses invalid file size %i", async (size) => {
  const job = { ...request(), size };
  await expect(exportSamples(job, vi.fn())).rejects.toThrow();
  expect(job.read).not.toHaveBeenCalled();
});

it("bounds each range and the total work before requesting bytes", async () => {
  const job = request();
  const limit = 16 * 1024 * 1024;
  const block = new Uint8Array(limit);
  job.size = limit * 128;
  job.read.mockImplementation(async (_at, length) => block.subarray(0, length));
  vi.spyOn(Input.prototype, "getPrimaryVideoTrack").mockImplementation(async () => {
    const source = vi.mocked(CustomSource).mock.lastCall?.[0];
    if (!source) throw new Error("No MP4 source");
    expect(source.getSize()).toBe(job.size);
    for (const [start, end] of [
      [-1, 2],
      [2, 2],
      [0, 1.5],
      [0, limit + 1],
      [0, job.size + 1],
    ] as const)
      await expect(source.read(start, end)).rejects.toThrow(/read/);
    expect(job.read).not.toHaveBeenCalled();
    for (let i = 0; i < 16; i++) await source.read(job.size - limit, job.size);
    await expect(source.read(0, 1)).rejects.toThrow(/read/);
    expect(job.read).toHaveBeenLastCalledWith(job.size - limit, limit);
    expect(job.read).toHaveBeenCalledTimes(16);
    return null;
  });
  await expect(exportSamples(job, vi.fn())).rejects.toThrow(/track/);
});

it.each(["short", "long", "failed"])(
  "stops on a %s read and releases the input",
  async (failure) => {
    const job = request();
    job.read.mockImplementation(async (_at, length) => {
      if (failure === "failed") throw new Error("failed read");
      return new Uint8Array(length + (failure === "short" ? -1 : 1));
    });
    const dispose = vi.spyOn(Input.prototype, "dispose");
    await expect(exportSamples(job, vi.fn())).rejects.toThrow(/read/i);
    expect(job.read).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  },
);

it("aborts an outstanding range read without waiting for it to finish", async () => {
  const controller = new AbortController();
  const job = request();
  const pending = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  job.read.mockImplementation(async () => {
    controller.abort();
    return pending.promise;
  });
  try {
    await expect(
      exportSamples({ ...job, signal: controller.signal }, vi.fn()),
    ).rejects.toMatchObject({ name: "AbortError" });
  } finally {
    pending.resolve(new Uint8Array());
  }
});

it("does no work for an already canceled job", async () => {
  const job = request();
  await expect(
    exportSamples({ ...job, signal: AbortSignal.abort() }, vi.fn()),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(job.read).not.toHaveBeenCalled();
});

it.each([
  { fault: "missing", samples: () => [null] },
  { fault: "empty", samples: () => [] },
  { fault: "previous", samples: () => [picture(0)] },
  { fault: "late", samples: () => [picture(1.1 / video.fps)] },
  { fault: "wrong size", samples: () => [picture(1 / video.fps, 16)] },
])("never lends an incorrect sample ($fault)", async ({ samples }) => {
  const found = samples();
  decode(...found);
  const visit = vi.fn();
  const dispose = vi.spyOn(Input.prototype, "dispose");
  await expect(exportSamples(request(), visit)).rejects.toThrow();
  expect(visit).not.toHaveBeenCalled();
  if (found[0]) expect(found[0].close).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});

it.each(["abort", "throw"])("cleans up after a visitor %s", async (failure) => {
  const sample = picture(1 / video.fps);
  decode(sample);
  const controller = new AbortController();
  const dispose = vi.spyOn(Input.prototype, "dispose");
  const run = exportSamples({ ...request(), signal: controller.signal }, async () => {
    if (failure === "throw") throw new Error("drawing failed");
    controller.abort();
  });
  if (failure === "abort") await expect(run).rejects.toMatchObject({ name: "AbortError" });
  else await expect(run).rejects.toThrow("drawing failed");
  expect(sample.close).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalled();
});

it("rejects a cancellation while the decoder finishes", async () => {
  const controller = new AbortController();
  const sample = picture(1 / video.fps);
  decode().mockImplementation(async function* () {
    yield sample;
    controller.abort();
  });
  const job = { ...request(), signal: controller.signal };
  await expect(exportSamples(job, vi.fn())).rejects.toMatchObject({ name: "AbortError" });
  expect(sample.close).toHaveBeenCalledOnce();
});

/** Answers each packet with a picture, but not the one that ends in `dropped`. */
function fakeDecoder() {
  const decoder = { dropped: -1 };
  class Frame {
    timestamp = 0;
    duration = 0;
    codedWidth = video.width;
    codedHeight = video.height;
    displayWidth = video.width;
    displayHeight = video.height;
    visibleRect = { x: 0, y: 0, width: video.width, height: video.height };
    format = "I420";
    colorSpace = {};
    close() {}
  }
  class Decoder extends EventTarget {
    static isConfigSupported = async () => ({ supported: true });
    state = "configured";
    decodeQueueSize = 0;
    constructor(private readonly on: { output: (frame: Frame) => void }) {
      super();
    }
    configure() {}
    decode(chunk: Uint8Array) {
      // never at once: a real decoder calls back later
      if (chunk.at(-1) !== decoder.dropped) queueMicrotask(() => this.on.output(new Frame()));
    }
    async flush() {}
    close() {}
  }
  vi.stubGlobal("VideoFrame", Frame);
  vi.stubGlobal("VideoDecoder", Decoder);
  vi.spyOn(EncodedPacket.prototype, "toEncodedVideoChunk").mockImplementation(function (
    this: EncodedPacket,
  ) {
    return this.data as never;
  });
  return decoder;
}

// Mediabunny hands out the packets' times in order, so a dropped picture shows only as a missing one.
it.each([
  ["without sound", undefined],
  ["with sound", soundFor(video)],
])("refuses the comparison when the decoder drops any picture, %s", async (_, sound) => {
  const bytes = await madeMp4(video, sound);
  const decoder = fakeDecoder();
  const frames = [1, 30, 40, 47, 119];
  const run = (visit = vi.fn()) =>
    exportSamples(
      { video, frames, size: bytes.length, read: async (at, n) => bytes.slice(at, at + n) },
      visit,
    );
  const visit = vi.fn();
  await run(visit);
  expect(visit.mock.calls.map(([frame]) => frame)).toEqual(frames);
  for (decoder.dropped of [0, 1, 24, 30, 35, 47, 96, 119])
    await expect(run(), `${decoder.dropped}`).rejects.toThrow();
});

// Each end of the channel allows 8,192 reads, so sound between the pictures must not cost more.
it.each([
  ["without sound", false],
  ["with sound", true],
])("reads every frame of the longest video that is compared whole, %s", async (_, loud) => {
  fakeDecoder();
  const long = { ...video, fps: 30, total: EXPORT_READS.reads / 2 };
  expect(decodesEvery(long.total)).toBe(true);
  const bytes = await madeMp4(long, loud ? soundFor(long) : undefined);
  const frames = Array.from({ length: long.total }, (_, i) => i);
  const read = vi.fn(async (at: number, n: number) => bytes.slice(at, at + n));
  const visit = vi.fn();
  await exportSamples({ video: long, frames, size: bytes.length, read }, visit);
  expect(visit).toHaveBeenCalledTimes(long.total);
  expect(read.mock.calls.length).toBeLessThanOrEqual(long.total + 16);
});

describe("the sound of an export", () => {
  const short = { width: 32, height: 16, fps: 1, total: 2 };
  /** Decodes nothing (no WebCodecs in Node): each real packet of the file gives `value`. */
  function decoded(value: number, skip = -1) {
    vi.spyOn(AudioSampleSink.prototype, "samples").mockImplementation(async function* (
      this: AudioSampleSink,
    ) {
      let n = 0;
      for await (const p of new EncodedPacketSink(sounds as InputAudioTrack).packets()) {
        if (n++ === skip) continue;
        const data = new Float32Array(2 * 1024).fill(value);
        yield new AudioSample({
          data,
          format: "f32-planar",
          numberOfChannels: 2,
          sampleRate: 48_000,
          timestamp: p.timestamp,
        });
      }
    });
    let sounds: InputAudioTrack | null = null;
    const real = Input.prototype.getPrimaryAudioTrack;
    vi.spyOn(Input.prototype, "getPrimaryAudioTrack").mockImplementation(async function (
      this: Input,
    ) {
      sounds = await real.call(this);
      return sounds;
    });
  }
  const heardIn = async (file: Buffer, samples: number, signal?: AbortSignal) => {
    const read = vi.fn(async (at: number, n: number) => new Uint8Array(file.subarray(at, at + n)));
    const pieces: number[] = [];
    let [length, quiet] = [0, 0];
    await exportSound({ size: file.length, samples, read, signal }, (left, right) => {
      pieces.push(right.length);
      length += left.length;
      if (left[0] === 0) quiet += left.length;
    });
    return { read, pieces, length, quiet };
  };

  it("starts at the video's start, in order, with silence for what the decoder leaves out", async () => {
    const file = await madeMp4(short, soundFor(short));
    decoded(0.5, 40);
    const { pieces, length, quiet } = await heardIn(file, 96_000);
    // 2,112 samples of the encoder's own silence: two packets and 64 samples
    expect(pieces.filter(Boolean)[0]).toBe(960);
    expect(quiet).toBe(1024);
    expect(length).toBeGreaterThanOrEqual(96_000);
  });

  it("reads a long sound in pieces of about a second, not packet by packet", async () => {
    // 8,440 packets, more than the reads that a job may do
    const long = { width: 32, height: 16, fps: 1, total: 180 };
    const file = await madeMp4(long, soundFor(long), { pictureBytes: 9000, soundBytes: 512 });
    decoded(0.5);
    const { read, length } = await heardIn(file, 180 * 48_000);
    expect(length).toBeGreaterThanOrEqual(180 * 48_000);
    expect(read.mock.calls.length).toBeLessThan(500);
    expect(Math.max(...read.mock.calls.map(([, n]) => n))).toBeLessThan(1024 * 1024);
  });

  it("refuses a file without a sound track, and stops when it is cancelled", async () => {
    await expect(heardIn(await madeMp4(short), 96_000)).rejects.toThrow("sound track");
    const file = await madeMp4(short, soundFor(short));
    await expect(heardIn(file, 96_000, AbortSignal.abort(new Error("stop")))).rejects.toThrow(
      "stop",
    );
  });
});
