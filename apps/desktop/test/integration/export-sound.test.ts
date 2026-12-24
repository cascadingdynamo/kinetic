/**
 * The sound of a finished video, made with this machine's own encoder and decoded again: each beat
 * is where the engine's mix has it, within a sample, and as loud. That the mix given to the encoder
 * is the Preview's: unit/preview-sound.test.ts and unit/export-mix.test.ts. Nothing is played.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  mixSound,
  resolveSound,
  SOUND_RATE,
  type SoundReader,
  sampleAtFrame,
} from "@kinetic/engine";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, it } from "vitest";
import { wavFile } from "../helpers/sound-bytes.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";

const root = mkdtempSync(join(tmpdir(), "kinetic-export-sound-"));
let driver: Driver;
beforeAll(async () => {
  driver = await startDriver();
});
afterAll(async () => {
  await driver?.quit();
  removeTestDir(root);
});

/** A sound with a short click at the start of every second, on each channel. `samples`: one second. */
function beats(seconds: number, rate: number, channels = 1) {
  const samples = new Float32Array(rate);
  const n = Math.round(rate / 2000);
  for (let i = 0; i < n; i++)
    samples[i] = Math.round(0.5 * Math.sin((Math.PI * i) / n) * 32768) / 32768;
  const one = wavFile(rate, { rate, channels });
  for (const [i, x] of samples.entries())
    for (let c = 0; c < channels; c++) one.writeInt16LE(x * 32768, 44 + 2 * (i * channels + c));
  const file = Buffer.concat([one.subarray(0, 44), ...Array(seconds).fill(one.subarray(44))]);
  file.writeUInt32LE(file.length - 8, 4);
  file.writeUInt32LE(file.length - 44, 40);
  return { file, samples, rate };
}
type Sound = { file: Buffer; samples?: Float32Array; rate?: number };
type Clip = { asset: string; from: number; duration: number; offset?: number; volume?: number };

function projectOf(
  fps: number,
  durationFrames: number,
  sounds: Record<string, Sound>,
  clips: Clip[],
) {
  const dir = mkdtempSync(join(root, "p-"));
  mkdirSync(join(dir, "assets"));
  for (const [id, { file }] of Object.entries(sounds))
    writeFileSync(join(dir, "assets", `${id}.wav`), file);
  const json = {
    schemaVersion: 3,
    settings: { width: 64, height: 64, fps, durationFrames, background: "#204060" },
    assets: Object.keys(sounds).map((id) => ({ id, type: "audio", path: `assets/${id}.wav` })),
    tracks: clips.map((clip, i) => ({
      id: `t${i}`,
      name: `Sound ${i}`,
      kind: "audio",
      clips: [{ id: `c${i}`, ...clip }],
    })),
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(json));
  return { dir, json, sounds };
}
type Made = ReturnType<typeof projectOf>;
interface Exported {
  ok: boolean;
  sound: {
    clips: number;
    cut: number;
    broken: object[];
    heard: {
      silent: boolean;
      wronglySilent: boolean;
      unlike: { first: number; last: number }[];
    } | null;
  } | null;
  encoderCheck?: { sound?: string; soundAddOn?: boolean; errors: string[] };
  progress: [number, number][];
  peak: number;
  initial: number;
  left: number;
  looks: number;
  error?: { message: string };
}
/** The file's own sound, read back: it is heard and as mixed. */
const RIGHT = { silent: false, wronglySilent: false, unlike: [] };
const exportIt = async ({ dir }: Made, more: object = {}) => {
  const out = join(dir, "out.mp4");
  return { out, ...(await driver.call<Exported>({ cmd: "export", dir, out, ...more })) };
};

/** The decoded sound's samples in each window, counted as a player does, and where it ends. */
async function heard({ dir }: Made, out: string, windows: [from: number, length: number][]) {
  const script = await build({
    bundle: true,
    write: false,
    platform: "browser",
    loader: { ".mp4": "binary" },
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
import { ALL_FORMATS, AudioSampleSink, BufferSource, Input } from "mediabunny";
import exported from ${JSON.stringify(out)};
const windows = ${JSON.stringify(windows)};
window.result = (async () => {
  const input = new Input({ source: new BufferSource(exported), formats: ALL_FORMATS });
  const [video, track] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
  if (!track) return { tracks: 1 };
  const found = [];
  for (const [from, length] of windows) {
    const sides = [new Float32Array(length), new Float32Array(length)];
    const sink = new AudioSampleSink(track);
    const to = (from + length) / ${SOUND_RATE};
    for await (const s of sink.samples(Math.max(0, from / ${SOUND_RATE} - 0.1), to)) {
      const at = Math.round(s.timestamp * ${SOUND_RATE}) - from;
      sides.forEach((side, planeIndex) => {
        const data = new Float32Array(s.numberOfFrames);
        s.copyTo(data, { planeIndex, format: "f32-planar" });
        for (let i = 0; i < data.length; i++)
          if (at + i >= 0 && at + i < length) side[at + i] = data[i];
      });
      s.close();
    }
    found.push(sides.map((side) => [...side]));
  }
  return { tracks: 2, found, end: await track.computeDuration(),
    lead: -${SOUND_RATE} * (await track.getFirstTimestamp()),
    videoEnd: await video.computeDuration() };
})();`,
    },
  });
  writeFileSync(join(dir, "decode.js"), script.outputFiles[0]?.text ?? "");
  writeFileSync(join(dir, "decode.html"), '<script src="./decode.js"></script>');
  return driver.call<{
    tracks: number;
    found: number[][][];
    end: number;
    lead: number;
    videoEnd: number;
  }>({
    cmd: "test-video",
    page: pathToFileURL(join(dir, "decode.html")).href,
  });
}

/** For the log, also when the test fails: what the encoder puts first, and the level of each 10 ms
    after the start and after second 1, which hold the same beat. An encoder can lose the start. */
async function tellStart(made: Made, r: Exported & { out: string }) {
  const { found, lead } = await heard(made, r.out, [
    [0, 9600],
    [SOUND_RATE, 9600],
  ]);
  const levels = found.map(([left = []]) =>
    Array.from({ length: 20 }, (_, i) => {
      const part = left.slice(480 * i, 480 * (i + 1));
      return Math.round(10 * Math.log10(part.reduce((sum, x) => sum + x * x, 0) / 480 + 1e-12));
    }).join(" "),
  );
  const encoder = r.encoderCheck?.soundAddOn ? "Kinetic's own" : "the computer's";
  console.info(
    `export sound start, ${process.platform}, ${encoder} encoder: ${Math.round(lead)} samples of silence first; dB of each 10 ms from 0 s: ${levels[0]}; from 1 s: ${levels[1]}`,
  );
}

/** Compares the file with the engine's mix of its `beats` around sample `at` of the video. */
async function expectAsMixed(made: Made, out: string, first: number, places: number[]) {
  const { json, sounds } = made;
  const readers = new Map(
    Object.entries(sounds).map(([id, { samples = new Float32Array(), rate = 0 }]) => [
      id,
      {
        rate,
        read: (a, b) => [
          Float32Array.from({ length: Math.max(0, b - a) }, (_, i) => samples[(a + i) % rate] ?? 0),
        ],
      } satisfies SoundReader,
    ]),
  );
  const start = sampleAtFrame(first, json.settings.fps);
  const [AROUND, LENGTH] = [2100, 200];
  const wide = 2 * AROUND + LENGTH;
  const got = await heard(
    made,
    out,
    places.map((at) => [at - AROUND, wide]),
  );
  for (const [n, at] of places.entries()) {
    const mix = mixSound(resolveSound(json as never), readers, start + at - 20, LENGTH);
    for (const [c, want] of [mix.left, mix.right].entries()) {
      const side = got.found[n]?.[c] ?? [];
      const power = want.reduce((sum, x) => sum + x * x, 0);
      expect(power).toBeGreaterThan(0.1);
      let [lag, most] = [Number.NaN, 0];
      for (let by = 0; by <= wide - LENGTH; by++) {
        const sum = want.reduce((s, x, i) => s + x * (side[by + i] ?? 0), 0);
        if (sum > most) [lag, most] = [by - AROUND + 20, sum];
      }
      expect(Math.abs(lag), `beat at ${at}, side ${c}`).toBeLessThanOrEqual(1);
      expect(most / power).toBeGreaterThan(0.9);
      expect(most / power).toBeLessThan(1.1);
    }
  }
  expect(got.end).toBeGreaterThanOrEqual(got.videoEnd - 1.5 / SOUND_RATE);
  expect(got.end - got.videoEnd).toBeLessThanOrEqual(2048 / SOUND_RATE);
}

it.each([
  { fps: 30, rate: 48_000, first: 0, last: 299 },
  { fps: 30, rate: 44_100, first: 0, last: 299 },
  { fps: 7, rate: 44_100, first: 0, last: 69 },
  { fps: 30, rate: 44_100, first: 47, last: 206 },
  { fps: 7, rate: 48_000, first: 10, last: 40 },
])("has its beats and levels as mixed: $rate Hz at $fps fps, frames $first to $last", async (o) => {
  const { fps, first, last } = o;
  const made = projectOf(fps, 10 * fps, { beat: beats(12, o.rate) }, [
    { asset: "beat", from: 0, duration: 10 * fps, offset: fps, volume: 1.4 },
  ]);
  const whole = first === 0 && last === 10 * fps - 1;
  const r = await exportIt(made, whole ? {} : { range: { first, last } });
  if (whole && r.ok && r.sound) await tellStart(made, r);
  expect(r, JSON.stringify(r)).toMatchObject({
    ok: true,
    sound: { clips: 1, cut: 0, broken: [], heard: RIGHT },
    encoderCheck: { sound: "works" },
  });
  // a clip's second n is the project's second n, as the offset is a whole second
  const start = sampleAtFrame(first, fps);
  const end = sampleAtFrame(last + 1, fps);
  const places = Array.from({ length: 10 }, (_, s) => s * SOUND_RATE - start).filter(
    (at) => at >= 0 && at < end - start - 200,
  );
  await expectAsMixed(made, r.out, first, [places[0] as number, places.at(-1) as number]);
});

it("uses the encoder that comes with Kinetic where the computer's own fails, from its own file", async () => {
  const made = projectOf(30, 90, { beat: beats(3, 44_100) }, [
    { asset: "beat", from: 0, duration: 90, volume: 1.4 },
  ]);
  const own = await exportIt(made);
  // Linux has none
  const has = process.platform !== "linux";
  expect(own.encoderCheck?.soundAddOn, JSON.stringify(own)).toBe(has ? undefined : true);
  const r = await exportIt(made, { withoutSoundEncoder: true });
  expect(r, JSON.stringify(r)).toMatchObject({
    ok: true,
    sound: { clips: 1, heard: RIGHT },
    encoderCheck: { sound: "works", soundAddOn: true, errors: [expect.any(String)] },
  });
  await expectAsMixed(made, r.out, 0, [SOUND_RATE, 2 * SOUND_RATE]);
  // the page has the add-on by now, and goes back to the computer's own
  const again = await exportIt(made);
  expect(again.encoderCheck).toMatchObject({
    sound: "works",
    errors: has ? [] : [expect.any(String)],
  });
  expect(again.encoderCheck?.soundAddOn).toBe(has ? undefined : true);
});

it.each([
  [1, 60],
  [1, 120],
  [1, 240],
  [5, 240],
])(
  "exports the sound of %i frames at %i fps, also where the computer's own encoder can't end it",
  async (frames, fps) => {
    const made = projectOf(fps, frames, { beat: beats(1, SOUND_RATE) }, [
      { asset: "beat", from: 0, duration: frames, volume: 1.4 },
    ]);
    const ok = { ok: true, sound: { clips: 1, cut: 0, heard: RIGHT } };
    const own = await exportIt(made);
    // for the log: on Windows this is the real thing
    const { soundAddOn, errors } = own.encoderCheck ?? {};
    console.info(
      `short export sound, ${process.platform}: ${JSON.stringify({ soundAddOn, errors })}`,
    );
    expect(own, JSON.stringify(own)).toMatchObject(ok);
    await expectAsMixed(made, own.out, 0, [0]);
    const r = await exportIt(made, { windowsSoundEncoder: true });
    expect(r, JSON.stringify(r)).toMatchObject({
      ...ok,
      encoderCheck: { sound: "works", soundAddOn: true, errors: [expect.any(String)] },
    });
    await expectAsMixed(made, r.out, 0, [0]);
  },
);

it("makes a video without a sound track when nothing is heard", async () => {
  const made = projectOf(30, 30, { beat: beats(2, 48_000) }, [
    { asset: "beat", from: 0, duration: 30, volume: 0 },
  ]);
  const r = await exportIt(made);
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true, sound: null });
  expect(r.encoderCheck).not.toHaveProperty("sound");
  expect((await heard(made, r.out, [])).tracks).toBe(1);
});

/** A hang bound: with the encoder that comes with Kinetic, exporting half an hour and reading it back
    took 82 s on a Linux CI runner, and the plain tests take up to twice as long on a busy one. */
const HALF_HOUR_MS = 4 * INTEGRATION_TIMEOUT_MS;
it.each([
  { fps: 1, seconds: 1800 },
  { fps: 60, seconds: 60 },
])(
  "keeps the last beat of $seconds s at $fps fps in place, adding under 350 MB",
  async (o) => {
    const { fps, seconds } = o;
    // a fresh app: one that has exported before uses that memory again, and little growth would show
    await driver.quit();
    driver = await startDriver();
    const made = projectOf(fps, seconds * fps, { beat: beats(seconds, SOUND_RATE, 2) }, [
      { asset: "beat", from: 0, duration: seconds * fps, volume: 1.4 },
    ]);
    const r = await exportIt(made, { measure: "left" });
    expect(r, JSON.stringify(r).slice(0, 2000)).toMatchObject({
      ok: true,
      sound: { clips: 1, heard: RIGHT },
    });
    // for the log, also when it passes: each system and encoder has numbers of its own
    const grown = (bytes: number) => Math.round((bytes - r.initial) / 1024 / 1024);
    const encoder = r.encoderCheck?.soundAddOn ? "Kinetic's own" : "the computer's";
    console.info(
      `export memory, ${seconds} s at ${fps} fps: ${grown(r.peak)} MB more at the peak, ${grown(r.left)} MB left, ${r.looks} looks, ${encoder} sound encoder, ${process.platform}`,
    );
    // Half an hour of this sound takes 690 MB, decoded as well as mixed; a minute, too little to notice.
    // What the export uses at any look, garbage and all.
    expect.soft(r.peak - r.initial).toBeLessThan(350 * 1024 * 1024);
    expect(r.looks).toBeGreaterThan(10);
    // What is left near the end, once the page's garbage is collected.
    expect.soft(r.left - r.initial).toBeLessThan(250 * 1024 * 1024);
    await expectAsMixed(made, r.out, 0, [SOUND_RATE, (seconds - 1) * SOUND_RATE]);
  },
  HALF_HOUR_MS,
);

it("mixes 40 sounds at once", async () => {
  const ids = Array.from({ length: 40 }, (_, i) => `s${i}`);
  const beat = beats(4, 44_100);
  const made = projectOf(
    30,
    90,
    Object.fromEntries(ids.map((id) => [id, beat])),
    ids.map((asset) => ({ asset, from: 0, duration: 90, volume: 0.04 })),
  );
  const r = await exportIt(made);
  expect(r, JSON.stringify(r)).toMatchObject({
    ok: true,
    sound: { clips: 40, cut: 0, heard: RIGHT },
  });
  await expectAsMixed(made, r.out, 0, [SOUND_RATE, 2 * SOUND_RATE]);
});

it("is silent where a sound breaks partway, and names the clip and the frame", async () => {
  const { file, samples, rate } = beats(4, 48_000);
  // it says 4 s and has 2.5
  const made = projectOf(
    30,
    120,
    { beat: { file: file.subarray(0, 44 + 240_000), samples, rate } },
    [{ asset: "beat", from: 0, duration: 120, volume: 1.4 }],
  );
  const r = await exportIt(made);
  expect(r, JSON.stringify(r)).toMatchObject({
    ok: true,
    sound: { broken: [{ clipId: "c0", asset: "beat", frame: 75 }], heard: RIGHT },
  });
  await expectAsMixed(made, r.out, 0, [SOUND_RATE, 2 * SOUND_RATE]);
  const { found } = await heard(made, r.out, [[3 * SOUND_RATE - 500, 1000]]);
  expect(Math.max(...(found[0]?.[0] ?? [1]).map(Math.abs))).toBeLessThan(0.001);
});

it("leaves nothing behind when it is cancelled halfway", async () => {
  const made = projectOf(30, 300, { beat: beats(10, 48_000) }, [
    { asset: "beat", from: 0, duration: 300 },
  ]);
  const r = await exportIt(made, { abortAt: 150 });
  expect(r.ok).toBe(false);
  expect(existsSync(r.out)).toBe(false);
  expect(readdirSync(made.dir).filter((f) => f.startsWith("out"))).toEqual([]);
});

/** Noise that stops and starts, so that every moment of it can be told from the next. */
function bursts(seconds: number, seed: number) {
  const samples = new Float32Array(seconds * SOUND_RATE);
  let x = seed;
  for (let i = 0; i < samples.length; i++) {
    x = (x * 48271) % 2147483647;
    if (i % 9000 < 6000) samples[i] = Math.round(((x / 2147483647) * 0.8 - 0.4) * 32768) / 32768;
  }
  const file = wavFile(samples.length, { rate: SOUND_RATE });
  for (const [i, v] of samples.entries()) file.writeInt16LE(v * 32768, 44 + 2 * i);
  return { file, samples, rate: SOUND_RATE };
}

it.each<[string, string, [first: number, last: number]]>([
  ["a missing second", "if (second === 2) { left.fill(0); right.fill(0); }", [60, 89]],
  ["a quieter side", "right.forEach((x, i) => { right[i] = 0.4 * x; })", [0, 149]],
  [
    "a frame's delay at 60 fps",
    `for (const [c, side] of [left, right].entries()) {
      const late = window["late" + c] ?? new Float32Array(800);
      window["late" + c] = side.slice(-800);
      side.copyWithin(800, 0);
      for (let i = 0; i < 800; i++) side[i] = second ? late[i] : 0;
    }`,
    [0, 149],
  ],
])("finds in the file: %s", async (_, alterSound, [first, last]) => {
  const made = projectOf(30, 150, { noise: bursts(5, 11) }, [
    { asset: "noise", from: 0, duration: 150 },
  ]);
  const r = await exportIt(made, { alterSound });
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true, sound: { heard: { silent: false } } });
  const unlike = r.sound?.heard?.unlike ?? [];
  expect(unlike[0]?.first).toBe(first);
  expect(unlike.at(-1)?.last).toBe(last);
  const right = await exportIt(made);
  expect(right, JSON.stringify(right)).toMatchObject({ ok: true, sound: { heard: RIGHT } });
});

it("says that nothing can be heard in a file whose sound is empty", async () => {
  const made = projectOf(30, 60, { noise: bursts(2, 11) }, [
    { asset: "noise", from: 0, duration: 60 },
  ]);
  const r = await exportIt(made, { alterSound: "left.fill(0); right.fill(0);" });
  expect(r, JSON.stringify(r)).toMatchObject({
    ok: true,
    sound: { heard: { silent: true, wronglySilent: true, unlike: [{ first: 0, last: 59 }] } },
  });
});

it.each([
  ["quiet clicks", 0.158, true],
  ["silence", 0, false],
])(
  "tells a silent file of %s from one as silent as its project",
  async (_, level, wronglySilent) => {
    // half a millisecond each: the comparison misses them
    const file = wavFile(2 * SOUND_RATE, { rate: SOUND_RATE });
    for (let i = 0; i < 2 * SOUND_RATE; i++) {
      const x = i % 12_000 < 24 ? level * Math.sin((Math.PI * (i % 12_000)) / 24) : 0;
      file.writeInt16LE(Math.round(x * 32767), 44 + 2 * i);
    }
    const made = projectOf(30, 60, { clicks: { file } }, [
      { asset: "clicks", from: 0, duration: 60 },
    ]);
    const r = await exportIt(made, { alterSound: "left.fill(0); right.fill(0);" });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      sound: { heard: { silent: true, wronglySilent, unlike: [] } },
    });
  },
);
