/** The export's own reading and mixing (`ExportMix`), against the engine's mix and what the Preview
    gives its output. The encoded file: integration/export-sound.test.ts. */
import { mixSound, resolveSound, SOUND_RATE, sampleAtFrame, soundNeeds } from "@kinetic/engine";
import { afterEach, expect, it, vi } from "vitest";
import { BadSoundsError, ExportMix, placesFor, secondsFor } from "../../src/host/export-mix.js";
import { SoundPrinter } from "../../src/shared/sound-prints.js";
import { type AskSound, SoundError, type SoundFiles } from "../../src/shared/sound-reader.js";
import { pieceOf, soundsOf, soundWorker, wavFile } from "../helpers/sound-bytes.js";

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
  vi.useRealTimers();
  for (const sounds of open.splice(0)) sounds.close();
});
const filesOf = (files: Record<string, Buffer>, instead?: AskSound, places?: number) => {
  const made = soundsOf(files, instead, undefined, places);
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
    // what the file is compared with later is a print of just this
    const print = new SoundPrinter(sound.length);
    print.add(got.left, got.right);
    expect(mix.print.bytes).toEqual(print.bytes);
    expect(mix.print.silent).toBe(false);
    // never more than a second of sound waits for its pictures
    expect(got.ahead).toBeLessThanOrEqual(SOUND_RATE);
    expect(mix.brokenOff(fps)).toEqual([]);
  },
);

it("gives the encoder the same whether or not someone takes the sound before the cut", async () => {
  const loud = CLIPS(30).map((clip) => ({ ...clip, volume: 2 }));
  const sound = soundOf(project(30, loud), 0, 149);
  const { sounds } = filesOf(FILES);
  const plain = new ExportMix(sound, sounds);
  const want = await exported(plain, sound.length, 30);
  const taken: number[] = [];
  let over = 0;
  const mix = new ExportMix(sound, sounds, undefined, ({ left, right }) => {
    taken.push(left.length);
    for (const side of [left, right])
      for (const x of side) if (Math.abs(Math.fround(x)) > 1) over++;
  });
  expect(await exported(mix, sound.length, 30)).toEqual(want);
  expect(mix.print.bytes).toEqual(plain.print.bytes);
  expect(taken).toEqual(Array(5).fill(SOUND_RATE));
  expect(over).toBeGreaterThan(0);
  expect([mix.cut, plain.cut]).toEqual([over, over]);
});

it("gives back what it mixed from, and not what came of it", async () => {
  const sound = soundOf(project(1, CLIPS(1)), 0, 4);
  const { sounds } = filesOf(FILES);
  const read: Float32Array[] = [];
  const samples: SoundFiles["samples"] = async (...ask) => {
    const got = await sounds.samples(...ask);
    read.push(...got);
    return got;
  };
  const facts: SoundFiles["facts"] = (...ask) => sounds.facts(...ask);
  const mix = new ExportMix(sound, { facts, samples, close: () => {} });
  await mix.open();
  const blocks = [];
  for (let block = await mix.next(sound.length); block; block = await mix.next(sound.length))
    blocks.push(block);
  expect(read.length).toBeGreaterThan(5);
  expect(read.filter((channel) => channel.length > 0)).toEqual([]);
  // every block still holds its own second, after those that came later
  const want = await mixed(sounds, sound, SOUND_RATE);
  for (const [i, { left, right }] of blocks.entries()) {
    const at = i * SOUND_RATE;
    expect(left).toEqual(want.left.slice(at, at + SOUND_RATE));
    expect(right).toEqual(want.right.slice(at, at + SOUND_RATE));
  }
});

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

/** A sound at the mix's own rate that breaks at `breaks.at`, wherever that is when it is read. */
const breaking = (breaks: { at: number }) => ({
  facts: async () => ({ rate: SOUND_RATE, channels: 1 }),
  samples: async (sound: string, from: number, to: number, _?: AbortSignal) => {
    if (to > breaks.at) throw new SoundError("broken", sound, breaks.at);
    return [new Float32Array(to - from).fill(0.1)];
  },
  close: () => {},
});

it("doesn't name a clip that was mixed whole before its sound broke", async () => {
  const breaks = { at: Number.POSITIVE_INFINITY };
  const clips = [
    { asset: "s", from: 0, duration: 120 },
    { asset: "s", from: 120, duration: 120 },
  ];
  const mix = new ExportMix(soundOf(project(30, clips), 0, 239), breaking(breaks));
  await mix.open();
  for (let s = 0; s < 4; s++) await mix.next(4 * SOUND_RATE);
  breaks.at = 2 * SOUND_RATE;
  while (await mix.next(8 * SOUND_RATE));
  expect(mix.brokenOff(30)).toEqual([{ clipId: "c1", asset: "s", frame: 180 }]);
});

it("names the frame from which each clip is silent, when another one finds the break", async () => {
  const breaks = { at: Number.POSITIVE_INFINITY };
  const clips = [
    { asset: "s", from: 0, duration: 150 },
    { asset: "s", from: 60, duration: 60 },
  ];
  let seconds = 0;
  const mix = new ExportMix(soundOf(project(30, clips), 0, 149), {
    ...breaking(breaks),
    samples: (...asked) => {
      // the first clip still gets its third second; then the second one meets the break
      if (seconds === 2 && asked[1] === 0) breaks.at = SOUND_RATE / 2;
      return breaking(breaks).samples(...asked);
    },
  });
  await mix.open();
  for (; seconds < 2; seconds++) await mix.next(2 * SOUND_RATE);
  const { left } = (await mix.next(3 * SOUND_RATE)) as { left: Float32Array };
  expect([left[0], left[SOUND_RATE / 2]].map((x) => x?.toFixed(1))).toEqual(["0.2", "0.1"]);
  while (await mix.next(5 * SOUND_RATE));
  expect(mix.brokenOff(30)).toEqual([
    { clipId: "c0", asset: "s", frame: 90 },
    { clipId: "c1", asset: "s", frame: 75 },
  ]);
});

/** 20 sounds on a disk that takes 0.9 s for each piece, one at a time. */
function slowDisk() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const names = Array.from({ length: 20 }, (_, i) => `s${i}`);
  const small = wavFile(8000);
  const asked: string[] = [];
  let disk = Promise.resolve();
  const { sounds } = filesOf({}, async (sound, at, n) => {
    asked.push(sound);
    disk = disk.then(() => new Promise<void>((go) => setTimeout(go, 900)));
    await disk;
    return pieceOf(small, at, n);
  });
  const clips = names.map((asset) => ({ asset, from: 0, duration: 30, volume: 0.02 }));
  return { names, asked, sounds, sound: soundOf(project(30, clips), 0, 29) };
}
/** Lets time pass until `work` ends. */
async function passing<T>(work: Promise<T>): Promise<T> {
  let over = false;
  const end = () => {
    over = true;
  };
  work.then(end, end);
  while (!over) {
    await vi.advanceTimersByTimeAsync(100);
    await new Promise((go) => setImmediate(go));
  }
  return work;
}

it("gives no sound up on a slow disk because others are read, and says when it begins one", async () => {
  const { names, asked, sounds, sound } = slowDisk();
  const told: string[] = [];
  const mix = new ExportMix(sound, sounds, () => {
    // one at a time: the one before has been read
    told.push(names[told.length % names.length] as string);
    expect(asked.at(-1)).toBe(told.at(-2));
  });
  await passing(mix.open());
  expect(told).toEqual(names);
  expect(await passing(mix.next(SOUND_RATE))).not.toBeNull();
  expect(told).toEqual([...names, ...names]);
  expect(mix.brokenOff(30)).toEqual([]);
});

it("stops opening sounds once it is closed", async () => {
  const { asked, sounds, sound } = slowDisk();
  const mix = new ExportMix(sound, sounds);
  const opening = mix.open().catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(100);
  mix.close();
  expect(await passing(opening)).toMatchObject({ name: "AbortError" });
  expect(asked.length).toBeLessThan(2);
});

it("stops when a sound changes or becomes unavailable while the video is made", async () => {
  for (const reason of ["changed", "missing", "slow", "denied"] as const) {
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
    expect([...error.sounds]).toEqual([["a", reason === "missing" ? "changed" : reason]]);
  }
});

it("goes on to name the others when one is slow or has changed", async () => {
  const reasons = { a: "slow", b: "changed", c: "read" } as const;
  const { sounds } = filesOf({}, async (name) => ({ reason: reasons[name as "a"] }));
  const clips = ["a", "b", "c"].map((asset) => ({ asset, from: 0, duration: 30 }));
  const error = await new ExportMix(soundOf(project(30, clips), 0, 29), sounds)
    .open()
    .catch((e: unknown) => e);
  expect.assert(error instanceof BadSoundsError);
  expect([...error.sounds]).toEqual([
    ["a", "slow"],
    ["b", "changed"],
    ["c", "unreadable"],
  ]);
});

it("counts the files that two seconds in a row need, whatever comes before and after", () => {
  const places = (clips: Clip[]) => placesFor(soundOf(project(30, clips, 9000), 0, 8999));
  const at = (from: number, n: number, name = `${from}-`) =>
    Array.from({ length: n }, (_, i) => ({ asset: `${name}${i}`, from, duration: 30 }));
  expect(places(at(0, 3))).toBe(16);
  expect(places(at(0, 40))).toBe(40);
  // the same sound twice takes one place
  expect(places([...at(0, 40), ...at(0, 40)])).toBe(40);
  expect(places([...at(0, 30), ...at(30, 25), ...at(300, 40)])).toBe(55);
  // each takes a worker, so there is an end
  expect(places(at(0, 500))).toBe(64);
});

it("opens each of many sounds once more at most, also while they come and go", async () => {
  const small = wavFile(8000 * 9);
  // 40 at any time: every second one ends and another begins
  const clips = Array.from({ length: 46 }, (_, i) => ({
    asset: `s${i}`,
    from: 30 * Math.max(0, i - 39),
    duration: 30 * (i < 6 ? i + 1 : 9),
    volume: 0.02,
  }));
  const sound = soundOf(project(30, clips), 0, 209);
  const { sounds, seen } = filesOf(
    Object.fromEntries(clips.map(({ asset }) => [asset, small])),
    undefined,
    placesFor(sound),
  );
  await exported(new ExportMix(sound, sounds), sound.length, 30);
  expect(seen.started).toBeLessThanOrEqual(2 * 46);
  expect(seen.mostWorkers).toBeLessThanOrEqual(41);
});

it("mixes 40 sounds at once without opening one twice", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `s${i}`);
  const small = wavFile(8000 * 3);
  const clips = names.map((asset) => ({ asset, from: 0, duration: 90, volume: 0.02 }));
  const sound = soundOf(project(30, clips), 0, 89);
  const files = Object.fromEntries(names.map((n) => [n, small]));
  const { sounds, seen } = filesOf(files, undefined, placesFor(sound));
  await exported(new ExportMix(sound, sounds), sound.length, 30);
  expect(seen).toMatchObject({ started: 40, mostWorkers: 40 });
});

it("keeps the decoded seconds that the next block needs, and hardly any more", async () => {
  const long = wavFile(8000 * 65);
  // each from another part of a second, so its 4 s lie in 5
  const clips = Array.from({ length: 12 }, (_, i) => ({
    asset: `s${i}`,
    from: 0,
    duration: 120,
    offset: 151 * i + 1,
    volume: 0.05,
  }));
  const sound = soundOf(project(30, clips), 0, 119);
  const decoded = async (seconds: number) => {
    let n = 0;
    const start = () => {
      const worker = soundWorker();
      const { postMessage } = worker;
      worker.postMessage = (m) => {
        if (m.type === "decode") n++;
        postMessage(m);
      };
      return worker;
    };
    const files = Object.fromEntries(clips.map(({ asset }) => [asset, long]));
    const { sounds } = soundsOf(files, undefined, start, undefined, seconds);
    open.push(sounds);
    const { left, right } = await exported(new ExportMix(sound, sounds), sound.length, 30);
    return { n, sides: [left, right].map((side) => Buffer.from(side.buffer)) };
  };
  expect(secondsFor(sound)).toBe(36);
  const few = await decoded(secondsFor(sound));
  expect(few.n).toBeLessThanOrEqual(12 * 5);
  // with less, each block decodes again what the one before it had
  expect((await decoded(12)).n).toBeGreaterThan(12 * 7);
  const all = await decoded(Number.POSITIVE_INFINITY);
  expect(few.sides.map((side, c) => side.equals(all.sides[c] as Buffer))).toEqual([true, true]);
});

it("counts 3 decoded seconds for each clip that two seconds in a row need", () => {
  const seconds = (clips: Clip[]) => secondsFor(soundOf(project(30, clips, 9000), 0, 8999));
  const at = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ asset: `s${i}`, from, duration: 30 }));
  expect(seconds(at(0, 1))).toBe(3);
  // the parts of a clip that was split count too
  expect(seconds([...at(0, 5), ...at(30, 4), ...at(300, 8)])).toBe(27);
});

it("keeps all it may where clips play one file at once: a later one needs what another had", () => {
  const at = (from: number) => ({ asset: "a", from, duration: 30, offset: from });
  const seconds = (clips: Clip[]) => secondsFor(soundOf(project(30, clips), 0, 299));
  expect(seconds([at(0), at(29)])).toBe(Number.POSITIVE_INFINITY);
  expect(seconds([at(0), at(30)])).toBe(6);
});
