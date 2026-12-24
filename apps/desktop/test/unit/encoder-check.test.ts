/** Which answers of an encoder are a no (#442). With a stand-in for WebCodecs, which Node lacks: the
    real one is in integration/export-stream.test.ts. */
import { AudioSample, AudioSampleSource } from "mediabunny";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkEncoder, checkSides, testSound } from "../../src/host/encoder-check.js";

type How = "works" | "refuses" | "breaks" | "hangs" | "unreadable";
const page = vi.hoisted(() => ({
  hardware: "works" as string,
  software: "works" as string,
  started: [] as unknown[],
  cancelled: 0,
  frames: 0,
  now: "",
  sound: [] as string[],
  tried: [] as (boolean | undefined)[],
  decoder: "works",
}));
vi.mock("mediabunny", async (original) => {
  const real = await original<typeof import("mediabunny")>();
  return {
    ...real,
    AudioSampleSink: class extends real.AudioSampleSink {
      override samples(...range: [number?, number?]) {
        if (page.decoder === "breaks") throw new Error("the decoder broke");
        return super.samples(...range);
      }
    },
  };
});
vi.mock("../../src/host/encoder.js", async (original) => ({
  ...(await original<object>()),
  soundSource: (addOn?: boolean) => {
    const how = page.sound[page.tried.push(addOn) - 1];
    if (how === "works") {
      // Mediabunny writes and reads this one itself, without WebCodecs
      const source = new AudioSampleSource({ codec: "pcm-f32" });
      const add = (left: Float32Array, right: Float32Array) => {
        const data = new Float32Array([...left, ...right]);
        const numberOfFrames = left.length;
        seen.packets = Math.ceil(numberOfFrames / 1024);
        const as = { format: "f32-planar", numberOfChannels: 2, sampleRate: 48_000 } as const;
        return source.add(new AudioSample({ ...as, data, numberOfFrames, timestamp: 0 }));
      };
      const seen = { delay: 0, packets: 0 };
      return { source, seen, add };
    }
    const add = () => (how === "hangs" ? new Promise(() => {}) : Promise.reject(new Error(how)));
    return { source: new AudioSampleSource({ codec: "aac", bitrate: 1 }), seen: {}, add };
  },
  WebCodecsMp4Encoder: class {
    constructor(readonly write: (at: number, bytes: Uint8Array) => Promise<void>) {}
    async start(video: object, { software = false }: { software?: boolean }) {
      page.started.push([video, software]);
      page.now = software ? page.software : page.hardware;
      if (page.now === "refuses") throw new Error("not supported");
    }
    async addFrame() {
      page.frames++;
      if (page.now === "breaks") throw new Error("encoder broke");
      if (page.now === "hangs") await new Promise(() => {});
    }
    async finish() {
      await this.write(4, Uint8Array.of(5, 6));
      await this.write(0, Uint8Array.of(1, 2, 3, 4));
    }
    async cancel() {
      page.cancelled++;
    }
  },
}));
vi.mock("../../src/host/export-comparison.js", () => ({
  exportSamples: async (o: { size: number; read(at: number, n: number): Promise<Uint8Array> }) => {
    expect([...(await o.read(0, o.size))]).toEqual([1, 2, 3, 4, 5, 6]);
    if (page.now === "unreadable") throw new Error("Missing export frame");
  },
}));

const close = vi.fn();
beforeEach(() => {
  Object.assign(page, { started: [], cancelled: 0, frames: 0 });
  close.mockClear();
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => ({ fillRect: () => {} });
      transferToImageBitmap = () => ({ close });
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const video = { width: 1080, height: 1920, fps: 60, total: 9000 };
const check = (hardware: How, software: How = "works", signal = new AbortController().signal) => {
  Object.assign(page, { hardware, software });
  return checkEncoder(video, signal, 20);
};

it("tries the export's size and rate once, with a few frames", async () => {
  expect(await check("works")).toEqual({ software: false, errors: [] });
  expect(page.started).toEqual([[{ ...video, total: 3 }, false]]);
  expect(page.frames).toBe(3);
  expect(page.cancelled).toBe(0);
  expect(close).toHaveBeenCalledOnce();
});

it.each<[How, How, object]>([
  ["refuses", "works", { software: true }],
  ["breaks", "works", { software: true }],
  ["hangs", "works", { software: true }],
  ["unreadable", "works", { software: true }],
  ["refuses", "breaks", { software: false, failed: true }],
  // one that didn't say no is tried by the export
  ["breaks", "hangs", { software: true }],
  ["hangs", "refuses", { software: false }],
  ["hangs", "hangs", { software: false }],
  ["unreadable", "unreadable", { software: false }],
])("hardware %s, software %s", async (hardware, software, expected) => {
  const { errors, ...answer } = await check(hardware, software);
  expect(answer).toEqual(expected);
  expect(errors).toHaveLength(software === "works" ? 1 : 2);
  expect(close).toHaveBeenCalledTimes(2);
});

it("leaves the answer open without a canvas", async () => {
  vi.stubGlobal("OffscreenCanvas", undefined);
  expect(await check("works")).toMatchObject({
    software: false,
    errors: [{}, {}].map(() => expect.any(String)),
  });
  expect(page.started).toEqual([]);
});

it("tries nothing more once it is stopped", async () => {
  const stop = new AbortController();
  const checking = check("hangs", "works", stop.signal);
  stop.abort();
  await expect(checking).rejects.toThrow(/abort/i);
  expect(page.started).toHaveLength(1);
  expect(page.cancelled).toBe(1);
});

it("takes sound only when each side's click is in its place and as loud", () => {
  const moved = (by: number, level = 1) =>
    testSound(300).map((side) => side.map((_, i) => (side[i - by] ?? 0) * level));
  expect(testSound(300)[0]).toHaveLength(8 * 1024 + 300);
  // what an encoder without a lead-in loses (Windows' own): the start of the sound
  expect(
    testSound(300)[0]
      .subarray(0, 24)
      .some((x) => x > 0.7),
  ).toBe(true);
  for (const sides of [moved(0), moved(1), moved(-1, 0.9)]) checkSides(sides);
  for (const sides of [moved(2), moved(-1024), moved(0, 0.3), moved(0, 0), moved(0).reverse(), []])
    expect(() => checkSides(sides)).toThrow("The sound came back wrong");
});

it.each<[string, string, object]>([
  ["refuses", "works", { sound: "works", soundAddOn: true }],
  ["refuses", "refuses", { sound: "failed" }],
  // no answer in time is no no: one that passes is taken, else one that didn't say no
  ["hangs", "works", { sound: "works", soundAddOn: true }],
  ["hangs", "refuses", { sound: "unclear" }],
  ["hangs", "hangs", { sound: "unclear" }],
  ["refuses", "hangs", { sound: "unclear", soundAddOn: true }],
])("sound: the computer's own %s, Kinetic's %s", async (own, addOn, expected) => {
  Object.assign(page, { hardware: "works", sound: [own, addOn], tried: [] });
  const { signal } = new AbortController();
  const ms = addOn === "works" ? 500 : 20;
  const { errors, ...answer } = await checkEncoder(video, signal, ms, 48_000);
  expect(page.tried).toEqual([false, true]);
  expect(answer).toEqual({ software: false, ...expected });
  expect(errors).toHaveLength(addOn === "works" ? 1 : 2);
  for (const error of errors) expect(error).toMatch(/^sound: /);
});

it.each<[string, string, object]>([
  // what they made can't be decoded: that is no no
  ["works", "works", { sound: "unclear" }],
  ["works", "refuses", { sound: "unclear" }],
  ["refuses", "works", { sound: "unclear", soundAddOn: true }],
  ["refuses", "refuses", { sound: "failed" }],
])("a decoder that fails: the computer's own %s, Kinetic's %s", async (own, addOn, expected) => {
  Object.assign(page, { hardware: "works", sound: [own, addOn], tried: [], decoder: "breaks" });
  const checking = checkEncoder(video, new AbortController().signal, 500, 48_000);
  const { errors, ...answer } = await checking.finally(() => {
    page.decoder = "works";
  });
  expect(answer).toEqual({ software: false, ...expected });
  expect(errors).toHaveLength(2);
});
