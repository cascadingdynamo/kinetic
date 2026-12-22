/** What the export asks of the machine's encoder. Real frames: integration/export-stream.test.ts. */
import type { AudioEncodingConfig, AudioSample, VideoEncodingConfig } from "mediabunny";
import { expect, it, vi } from "vitest";
import { soundSource, WebCodecsMp4Encoder } from "../../src/host/encoder.js";

const asked = vi.hoisted(() => [] as unknown[]);
const heard = vi.hoisted(() => ({
  config: undefined as AudioEncodingConfig | undefined,
  samples: [] as { at: number; sides: number[][] }[],
}));
vi.mock("mediabunny", async (original) => {
  const real = await original<typeof import("mediabunny")>();
  return {
    ...real,
    AudioSampleSource: class {
      constructor(config: AudioEncodingConfig) {
        heard.config = config;
      }
      async add(sample: AudioSample) {
        const sides = [0, 1].map((planeIndex) => {
          const side = new Float32Array(sample.numberOfFrames);
          sample.copyTo(side, { planeIndex, format: "f32-planar" });
          return [...side];
        });
        heard.samples.push({ at: Math.round(sample.timestamp * sample.sampleRate), sides });
      }
    },
    VideoSampleSource: class extends real.VideoSampleSource {
      constructor(config: VideoEncodingConfig) {
        super(config);
        asked.push(config);
      }
    },
  };
});

it("differs only in the graphics hardware when it encodes in software", async () => {
  const video = { width: 1080, height: 1920, fps: 30, total: 3 };
  for (const software of [undefined, false, true])
    await new WebCodecsMp4Encoder(async () => {}).start(
      video,
      software === undefined ? {} : { software },
    );
  const [plain, same, soft] = asked;
  expect(plain).toMatchObject({ codec: "avc" });
  expect(plain).not.toHaveProperty("hardwareAcceleration");
  expect(same).toEqual(plain);
  expect(soft).toEqual({ ...(plain as object), hardwareAcceleration: "prefer-software" });
});

it("gives the sound's encoder left and right as they are, each block after the last", async () => {
  heard.samples = [];
  const { add } = soundSource();
  await add(Float32Array.of(0.25, 0.5, 0.75), Float32Array.of(-0.25, -0.5, -0.75));
  await add(Float32Array.of(1, 0), Float32Array.of(0, -1));
  await add(Float32Array.of(0.5), Float32Array.of(0));
  expect(heard.samples).toEqual([
    {
      at: 0,
      sides: [
        [0.25, 0.5, 0.75],
        [-0.25, -0.5, -0.75],
      ],
    },
    {
      at: 3,
      sides: [
        [1, 0],
        [0, -1],
      ],
    },
    { at: 5, sides: [[0.5], [0]] },
  ]);
});

const LC = [0x11, 0x90];
it.each<[string, number, number[]]>([
  ["starts late", 0.1, LC],
  ["puts too much silence first", -4097 / 48_000, LC],
  ["isn't plain AAC-LC", 0, [0x2b, 0x11]],
  ["says no settings", 0, []],
])("stops at the first packet of a sound encoder that %s", (_, timestamp, description) => {
  const first = (at: number, config: number[]) => {
    const { seen } = soundSource();
    const meta = { decoderConfig: { description: Uint8Array.from(config) } };
    heard.config?.onEncodedPacket?.({ timestamp: at } as never, meta as never);
    return seen;
  };
  expect(() => first(timestamp, description)).toThrow("The sound encoder starts at");
  expect(first(-2112 / 48_000, LC)).toEqual({ delay: 2112, packets: 1 });
});
