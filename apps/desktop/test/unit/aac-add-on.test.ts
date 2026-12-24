/**
 * The sound encoder that comes with Kinetic, as build.mjs bundles it: the real one, in a Node
 * worker. That an export uses it where the computer has none: integration/export-sound.test.ts.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { build, type Plugin } from "esbuild";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import * as defines from "../../build-defines.mjs";

const { AAC_ADD_ON } = defines as {
  AAC_ADD_ON: { file: string; worker(): string; plugin: Plugin };
};

type Made = { is: string; packets?: number; delay?: number; bytes?: number };
let encode: (addOn: boolean, left?: Float32Array, right?: Float32Array) => Promise<Made>;
let code: string;
const dir = mkdtempSync(join(tmpdir(), "kinetic-aac-"));
const workers: string[] = [];

beforeAll(async () => {
  const outfile = join(dir, "bundle.mjs");
  await build({
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    plugins: [AAC_ADD_ON.plugin],
    stdin: {
      resolveDir: join(import.meta.dirname, "../../src/host"),
      loader: "ts",
      contents: `
import { BufferTarget, Mp4OutputFormat, Output } from "mediabunny";
import { soundSource } from "./encoder.js";
const tone = Float32Array.from({ length: 10_000 }, (_, i) => 0.5 * Math.sin(i / 20));
export async function encode(addOn, left = tone, right = left) {
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const { source, seen, add } = soundSource(addOn);
  output.addAudioTrack(source);
  try {
    await output.start();
    await add(left, right);
    await output.finalize();
    return { is: "made", ...seen, bytes: output.target.buffer.byteLength };
  } catch (e) {
    return { is: e.message };
  }
}`,
    },
  });
  code = readFileSync(outfile, "utf8");
  vi.stubGlobal(
    "Worker",
    class extends Worker {
      constructor(file: string) {
        workers.push(file);
        super(AAC_ADD_ON.worker());
      }
    },
  );
  ({ encode } = await import(pathToFileURL(outfile).href));
});
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

it("encodes with the file beside the app, and only where it is asked for", async () => {
  // Node has no encoder of its own
  const own = { is: expect.stringContaining("AudioEncoder") };
  expect(await encode(false)).toEqual(own);
  expect(workers).toEqual([]);
  const made = await encode(true);
  // what the file's own check takes: 1,024 samples of silence first, 11 packets for 11,024
  expect(made).toMatchObject({ is: "made", delay: 1024, packets: 11 });
  expect(workers).toEqual([AAC_ADD_ON.file]);
  // it was registered by now, and still isn't used in place of the computer's own
  expect(await encode(false)).toEqual(own);
  expect(await encode(true)).toEqual(made);
  expect(workers).toHaveLength(2);
});

/** Always the same noise, from -1 to 1. */
const noiseFrom = (seed: number) => () => {
  seed = (seed * 48271) % 2147483647;
  return (2 * seed) / 2147483647 - 1;
};

const hit = 12 * 1024 + 832;
const [fading, struck] = [noiseFrom(7), noiseFrom(1)];
it.each<[string, Float32Array]>([
  // never ends as it is; the rounding to 24 bits or the noise is enough
  [
    "hits that fade to nothing",
    Float32Array.from({ length: 24_000 }, (_, i) => fading() * Math.exp(-(i % 12_000) / 400)),
  ],
  // never ends without the noise, also rounded
  [
    "one 24-bit step up to a hit",
    Float32Array.from({ length: hit + 9000 }, (_, i) =>
      i < hit ? 2 ** -23 : struck() * Math.exp((hit - i) / 600),
    ),
  ],
])("comes to an end with %s", async (_, side) => {
  const late = new Promise<Made>((done) => setTimeout(done, 1500, { is: "no answer" }));
  expect(await Promise.race([encode(true, side), late])).toMatchObject({ is: "made" });
});

it("keeps its bitrate after a tiny value, silence and a hit", async () => {
  // without the noise under it, FFmpeg's encoder stays at a quarter of these bytes from the hit on
  const noise = noiseFrom(11);
  const hit = 12 * 1024 + 547;
  const left = Float32Array.from({ length: 48_000 }, (_, i) =>
    i < hit ? 0 : noise() * Math.max(0.3, Math.exp((hit - i) / 600)),
  );
  const right = left.map((x) => x / 2);
  left[8 * 1024] = 2 ** -23;
  // about 7,000 with the fault and 26,000 now; without the tiny value and the noise a healthy 19,000
  expect((await encode(true, left, right)).bytes).toBeGreaterThan(12_000);
});

it("has the encoder in that file alone, so that replacing the file replaces it", () => {
  const inWorker = "Failed to initialize AAC encoder.";
  expect(readFileSync(AAC_ADD_ON.worker(), "utf8")).toContain(inWorker);
  expect(code).not.toContain(inWorker);
});

it("comes in the version of the Mediabunny it works with", () => {
  const version = (name: string) => {
    const file = createRequire(import.meta.url)
      .resolve(name)
      .split("dist")[0];
    return JSON.parse(readFileSync(join(file as string, "package.json"), "utf8")).version;
  };
  expect(version("@mediabunny/aac-encoder")).toBe(version("mediabunny"));
});
