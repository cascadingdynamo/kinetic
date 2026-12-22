/** The export's own reading and mixing (`ExportMix`), against the engine's mix and what the Preview
    gives its output. The encoded file: integration/export-sound.test.ts. */
import { mixSound, resolveSound, SOUND_RATE, sampleAtFrame, soundNeeds } from "@kinetic/engine";
import { afterEach, expect, it } from "vitest";
import { BadSoundsError, ExportMix } from "../../src/host/export-mix.js";
import type { AskSound, SoundFiles } from "../../src/shared/sound-reader.js";
import { pieceOf, soundsOf, wavFile } from "../helpers/sound-bytes.js";

type Clip = { asset: string; from: number; duration: number; offset?: number; volume?: number };
const project = (fps: number, clips: Clip[], durationFrames = 10 * fps) => ({
  settings: { fps, durationFrames },
  tracks: clips.map((clip, i) => ({
    id: `t${i}`,
    name: "T",
    kind: "audio" as const,
    clips: [{ id: `c${i}`, ...clip }],
  })),
});
const soundOf = (p: ReturnType<typeof project>, first: number, last: number) => {
  const [start, end] = [first, last + 1].map((f) => sampleAtFrame(f, p.settings.fps)) as [
    number,
    number,
  ];
  const items = resolveSound(p as never).filter((i) => i.start < end && i.end > start);
  return { items, start, length: end - start };
};

const open: SoundFiles[] = [];
afterEach(() => {
  for (const sounds of open.splice(0)) sounds.close();
});
const filesOf = (files: Record<string, Buffer>, instead?: AskSound) => {
  const made = soundsOf(files, instead);
  open.push(made.sounds);
  return made;
};

/** Everything the export gives its encoder, picture by picture. */
async function exported(mix: ExportMix, length: number, fps: number) {
  await mix.open();
  const [left, right] = [new Float32Array(length), new Float32Array(length)];
  let at = 0;
  let ahead = 0;
  for (let frame = 1; at < length; frame++) {
    const until = Math.round((frame * SOUND_RATE) / fps);
    for (let block = await mix.next(until); block; block = await mix.next(until)) {
      left.set(block.left, at);
      right.set(block.right, at);
      at += block.left.length;
    }
    ahead = Math.max(ahead, at - until);
  }
  return { left, right, ahead };
}

/** The engine's mix in blocks of `size`, as the Preview asks for it. */
async function mixed(
  sounds: SoundFiles,
  { items, start, length }: ExportMix["sound"],
  size: number,
) {
  const [left, right] = [new Float32Array(length), new Float32Array(length)];
  for (let at = 0; at < length; at += size) {
    const n = Math.min(size, length - at);
    const got = new Map<string, Float32Array[]>();
    const readers = new Map();
    for (const { asset } of items) {
      const { rate } = await sounds.facts(asset);
      const read = (from: number, to: number) => got.get(`${asset} ${from} ${to}`) ?? null;
      readers.set(asset, { rate, read });
    }
    for (const { item, from, to } of soundNeeds(items, readers, start + at, n))
      got.set(`${item.asset} ${from} ${to}`, await sounds.samples(item.asset, from, to));
    const block = mixSound(items, readers, start + at, n);
    left.set(block.left, at);
    right.set(block.right, at);
  }
  return { left, right };
}

const FILES = {
  a: wavFile(44_100 * 4, { rate: 44_100, channels: 2 }),
  b: wavFile(48_000 * 4, { rate: 48_000 }),
};
const CLIPS = (fps: number): Clip[] => [
  { asset: "a", from: 0, duration: 3 * fps, offset: 1, volume: 0.8 },
  { asset: "b", from: fps, duration: 4 * fps, volume: 1.5 },
];

it.each([
  [1, 0, 5],
  [7, 0, 40],
  [7, 9, 23],
  [30, 0, 149],
  [30, 41, 100],
  [60, 61, 61],
])(
  "gives the encoder the Preview's mix to the bit, at %i fps, frames %i to %i",
  async (fps, first, last) => {
    const sound = soundOf(project(fps, CLIPS(fps)), first, last);
    const { sounds } = filesOf(FILES);
    const mix = new ExportMix(sound, sounds);
    const got = await exported(mix, sound.length, fps);
    const want = await mixed(sounds, sound, SOUND_RATE / 10);
    expect(Buffer.compare(Buffer.from(got.left.buffer), Buffer.from(want.left.buffer))).toBe(0);
    expect(Buffer.compare(Buffer.from(got.right.buffer), Buffer.from(want.right.buffer))).toBe(0);
    expect(got.left.some((x) => x !== 0)).toBe(true);
    // never more than a second of sound waits for its pictures
    expect(got.ahead).toBeLessThanOrEqual(SOUND_RATE);
    expect(mix.brokenOff(fps)).toEqual([]);
  },
);

it("counts what was too loud", async () => {
  const loud = project(
    30,
    [1, 2].map(() => ({ asset: "b", from: 0, duration: 60, volume: 2 })),
  );
  const sound = soundOf(loud, 0, 59);
  const mix = new ExportMix(sound, filesOf(FILES).sounds);
  const { left } = await exported(mix, sound.length, 30);
  expect(Math.max(...left.subarray(0, 48_000))).toBe(1);
  expect(mix.cut).toBeGreaterThan(1000);
});

it("names every sound that can't be opened, before anything is mixed", async () => {
  const sound = soundOf(
    project(
      30,
      ["b", "bad", "gone"].map((asset) => ({ asset, from: 0, duration: 30 })),
    ),
    0,
    29,
  );
  const mix = new ExportMix(sound, filesOf({ ...FILES, bad: Buffer.from("no sound") }).sounds);
  const error = await mix.open().catch((e: unknown) => e);
  expect.assert(error instanceof BadSoundsError);
  expect([...error.sounds]).toEqual([
    ["bad", "unreadable"],
    ["gone", "missing"],
  ]);
});

it("is silent where a sound breaks, and names each clip that reaches the place", async () => {
  // it says 4 s and has 2.5
  const cut = FILES.b.subarray(0, 44 + 48_000 * 2 * 2.5);
  const clips = [
    { asset: "cut", from: 0, duration: 120 },
    { asset: "cut", from: 10, duration: 60 },
    { asset: "cut", from: 20, duration: 60, offset: 60 },
  ];
  const { sounds } = filesOf({ cut }, async (_, at, n) => pieceOf(cut, at, n, 4));
  const sound = soundOf(project(30, clips), 0, 119);
  const mix = new ExportMix(sound, sounds);
  const { left } = await exported(mix, sound.length, 30);
  expect(mix.brokenOff(30)).toEqual([
    { clipId: "c0", asset: "cut", frame: 75 },
    { clipId: "c2", asset: "cut", frame: 35 },
  ]);
  expect(left.subarray(100_000, 119_000).some((x) => x !== 0)).toBe(true);
  expect(left.subarray(120_001).every((x) => x === 0)).toBe(true);
});

it("stops when a sound changes or goes while the video is made", async () => {
  for (const reason of ["changed", "missing"] as const) {
    let gone = false;
    const { sounds } = filesOf({}, async (_, at, n) =>
      gone ? { reason } : pieceOf(FILES.a, at, n),
    );
    const sound = soundOf(project(30, CLIPS(30).slice(0, 1)), 0, 119);
    const mix = new ExportMix(sound, sounds);
    await mix.open();
    expect(await mix.next(1)).not.toBeNull();
    gone = true;
    const rest = (async () => {
      while (await mix.next(sound.length));
    })();
    const error = await rest.catch((e: unknown) => e);
    expect.assert(error instanceof BadSoundsError);
    expect([...error.sounds]).toEqual([["a", "changed"]]);
  }
});

it("mixes 40 sounds at once without opening each for every picture", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `s${i}`);
  const small = wavFile(8000 * 3);
  const { sounds, seen } = filesOf(Object.fromEntries(names.map((n) => [n, small])));
  const clips = names.map((asset) => ({ asset, from: 0, duration: 90, volume: 0.02 }));
  const sound = soundOf(project(30, clips), 0, 89);
  await exported(new ExportMix(sound, sounds), sound.length, 30);
  expect(seen.mostWorkers).toBeLessThanOrEqual(16);
  // once to begin with, then at most twice for each second
  expect(seen.started).toBeLessThanOrEqual(40 * 7);
});
