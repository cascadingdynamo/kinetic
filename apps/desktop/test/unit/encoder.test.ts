/** What the export asks of the machine's encoder. Real frames: integration/export-stream.test.ts. */
import type { AudioEncodingConfig, AudioSample, VideoEncodingConfig } from "mediabunny";
import { expect, it, vi } from "vitest";
import { soundSource, WebCodecsMp4Encoder } from "../../src/host/encoder.js";

const asked = vi.hoisted(() => [] as unknown[]);
const heard = vi.hoisted(() => ({
  config: undefined as AudioEncodingConfig | undefined,
  samples: [] as { at: number; sides: number[][] }[],
  queue: [] as AudioSample[],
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
        // as Mediabunny keeps up to 4 for an encoder of its own kind
        heard.queue.push(sample.clone());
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

it("gives the computer's own sound encoder a packet of silence, then left and right as they are, each block after the last", async () => {
  heard.samples = [];
  const { add } = soundSource();
  await add(Float32Array.of(0.25, 0.5, 0.75), Float32Array.of(-0.25, -0.5, -0.75));
  await add(Float32Array.of(1, 0), Float32Array.of(0, -1));
  await add(Float32Array.of(0.5), Float32Array.of(0));
  const silence = Array(1024).fill(0);
  expect(heard.samples).toEqual([
    { at: -1024, sides: [silence, silence] },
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

it("gives Kinetic's own no silence: it puts its own first", async () => {
  heard.samples = [];
  await soundSource(true).add(new Float32Array(10), new Float32Array(10));
  expect(heard.samples.map(({ at, sides }) => [at, sides[0]?.length])).toEqual([[0, 10]]);
});

it.each([false, true])(
  "leaves sound that waits in the encoder's queue as it was",
  async (addOn) => {
    heard.samples = [];
    heard.queue = [];
    const { add } = soundSource(addOn);
    for (const x of [0.25, 0.5, -0.75])
      await add(new Float32Array(2000).fill(x), new Float32Array(2000).fill(-x));
    if (!addOn) for (const all of [heard.queue, heard.samples]) all.shift(); // the silence first
    for (const [i, sample] of heard.queue.entries())
      for (const planeIndex of [0, 1]) {
        const side = new Float32Array(2000);
        sample.copyTo(side, { planeIndex, format: "f32-planar" });
        expect([...side]).toEqual(heard.samples[i]?.sides[planeIndex]);
        expect(side[0]).toBeCloseTo(([0.25, 0.5, -0.75][i] ?? 0) * (planeIndex ? -1 : 1), 5);
      }
    expect(heard.queue).toHaveLength(3);
  },
);

it("puts the same faint noise under the sound of Kinetic's own encoder, however it is cut up", async () => {
  const given = Float32Array.from({ length: 3000 }, (_, i) => (i < 1000 ? 0 : i < 2000 ? 1 : -1));
  const made = async (block: number, addOn = true) => {
    heard.samples = [];
    const { add } = soundSource(addOn);
    for (let at = 0; at < given.length; at += block)
      await add(given.slice(at, at + block), given.slice(at, at + block));
    return [0, 1].map((c) => heard.samples.flatMap(({ sides }) => sides[c] as number[]));
  };
  const whole = await made(3000);
  expect(await made(3000)).toEqual(whole);
  expect(await made(7)).toEqual(whole);
  expect(await made(1024)).toEqual(whole);
  const [left, right] = whole as [number[], number[]];
  expect(left).not.toEqual(right);
  for (const side of [left, right]) {
    const noise = side.map((x, i) => Math.abs(x - (given[i] as number)));
    // under -110 dB, in silence too, and never past full level
    expect(Math.max(...noise)).toBeLessThan(10 ** (-110 / 20));
    expect(noise.slice(0, 1000).filter((x) => x > 0).length).toBeGreaterThan(900);
    expect(Math.max(...side.map(Math.abs))).toBe(1);
  }
  // the computer's own encoder gets the sound as it is, after its packet of silence
  const own = (await made(3000, false)).map((side) => side.slice(1024));
  expect(own).toEqual([[...given], [...given]]);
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
