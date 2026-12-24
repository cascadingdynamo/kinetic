import type { FileHandle } from "node:fs/promises";
import { expect, it } from "vitest";
import { checkMp4, type SoundSpec } from "../../src/main/mp4-check.js";
import { type MadeSound, madeMp4, soundFor } from "../helpers/made-mp4.js";

const video = { width: 320, height: 180, fps: 30, total: 90 };
const DELAY = 2112;
type Video = typeof video;

/** Reads from memory: thousands of files on a busy disk take too long. */
async function check(file: Buffer, sound?: SoundSpec, spec: Video = video, signal?: AbortSignal) {
  const read = async (into: Buffer, offset: number, length: number, position: number) => ({
    bytesRead: file.copy(into, offset, position, position + length),
  });
  await checkMp4({ read } as unknown as FileHandle, file.length, spec, { sound, signal });
}
const refused = (file: Buffer, why: string | RegExp, sound: SoundSpec | undefined, spec?: Video) =>
  expect(check(file, sound, spec)).rejects.toThrow(
    typeof why === "string" ? `failed its own check (${why})` : why,
  );
const made = (sound: Partial<MadeSound> = {}, spec = video) =>
  madeMp4(spec, { ...soundFor(spec, sound.delay ?? DELAY), ...sound });

/** Where the nth `name` box's body starts; the sound's boxes come after the picture's. */
function at(file: Buffer, name: string, nth = 2): number {
  let found = -1;
  for (let i = 0; i < nth; i++) {
    found = file.indexOf(name, found + 1, "latin1");
    if (found < 0) throw new Error(`no ${name}`);
  }
  return found + 4;
}

it.each([24, 25, 30, 50, 60])(
  "accepts a minute with sound at %i fps, in any order",
  async (fps) => {
    const spec = { ...video, fps, total: 60 * fps };
    for (const order of ["interleaved", "sound first", "sound last"])
      await check(await madeMp4(spec, soundFor(spec), { order }), { delay: DELAY }, spec);
  },
);
it.each([1, 7, 23, 240])("accepts sound that doesn't fit whole frames, at %i fps", async (fps) => {
  for (const total of [1, 5, 1000]) {
    const spec = { ...video, fps, total };
    // no silence, FFmpeg's, Apple's, and Apple's with the packet it gets first
    for (const delay of [0, 1024, 2112, 3136])
      await check(await madeMp4(spec, soundFor(spec, delay)), { delay }, spec);
  }
});
it("accepts 30 minutes, and an index that grows with the sound at 1 fps", async () => {
  const long = { ...video, total: 30 * 60 * 30 };
  await check(await madeMp4(long, soundFor(long)), { delay: DELAY }, long);
  const slow = { ...video, fps: 1, total: 3600 };
  await check(await madeMp4(slow, soundFor(slow)), { delay: DELAY }, slow);
});

it("wants sound exactly when there should be some", async () => {
  await refused(await made(), "track count", undefined);
  await refused(await madeMp4(video), "track count", { delay: DELAY });
  await check(await madeMp4(video));
});

it("allows the sound to end from the video's last sample to two packets later", async () => {
  // 3 s are 144,000 samples: 140.6 packets, 142.7 with the delay
  const need = soundFor(video).packets;
  await refused(await made({ packets: need - 1 }), "sound length", { delay: DELAY });
  await check(await made({ packets: need + 1 }), { delay: DELAY });
  await refused(await made({ packets: need + 2 }), "sound length", { delay: DELAY });
});

it("counts a last packet that is partly filled to the sample", async () => {
  const last = (144_000 + DELAY) % 1024;
  await check(await made({ last }), { delay: DELAY });
  await refused(await made({ last: last - 1 }), "sound length", { delay: DELAY });
  const empty = await made({ packets: soundFor(video).packets + 1, last: 0 });
  await refused(empty, "sound rate", { delay: DELAY });
});

it("allows the sound to end on the video's last whole sample", async () => {
  const spec = { ...video, fps: 7, total: 1 }; // 6,857.14 samples
  const ending = (samples: number) => made({ packets: 9, last: samples + DELAY - 8 * 1024 }, spec);
  await check(await ending(6857), { delay: DELAY }, spec);
  await refused(await ending(6856), "sound length", { delay: DELAY }, spec);
});

it("wants the sound to start with the picture", async () => {
  // late: the encoder's silence isn't skipped, or not all of it
  await refused(await made({ delay: 0 }), "edts", { delay: DELAY });
  await refused(await made({ delay: 1024 }), "sound start", { delay: DELAY });
  // late: an empty edit
  await refused(await made({ delay: -480 }), "sound start", { delay: DELAY });
  await refused(await made({ delay: -480 }), "sound start", { delay: 0 });
  // early
  await refused(await made({ delay: DELAY + 1 }), "sound start", { delay: DELAY });
  await refused(await made({ delay: 1024 }), "sound start", { delay: 0 });
  for (const delay of [-1, 0.5, Number.NaN, 4097])
    await refused(await made(), "sound delay", { delay });
});

it("wants 48 kHz stereo AAC-LC, in every place that says so", async () => {
  const sound = { delay: DELAY };
  await refused(await made({ rate: 44_100 }), "sound rate", sound);
  await refused(await made({ channels: 1 }), "sound format", sound);
  for (const config of [
    [0x12, 0x10], // 44.1 kHz
    [0x11, 0x88], // mono
    [0x29, 0x90], // HE-AAC
    [0x11, 0x94], // 960 samples a packet
    [0x11, 0x90, 0x56, 0xe5, 0x80], // plays at 96 kHz
    [0x11, 0x90, 0, 0x56, 0xe5, 0x80], // the same, for a decoder that searches for it
    [0x11],
  ])
    await refused(await made({ config: Uint8Array.from(config) }), "sound format", sound);
  await check(await made({ config: Uint8Array.of(0x11, 0x90, 0x56, 0xe5, 0) }), sound);
});

// [what is wrong, box, which one (1 is the picture's, 2 the sound's), offset in its body, value]
it.each<[string, string, number, number, number]>([
  ["movie too short", "mvhd", 1, 16, 172_799],
  ["sound track too long", "tkhd", 2, 20, 9_999_999],
  ["sound track off", "tkhd", 2, 0, 2],
  ["sound silent", "tkhd", 2, 36, 0],
  ["not a sound track", "hdlr", 2, 8, 0x76696465],
  ["two edits", "elst", 1, 4, 2],
  ["edit too short", "elst", 1, 8, 1000],
  ["edit starts late", "elst", 1, 12, 0],
  ["edit plays at double speed", "elst", 1, 16, 0x20000],
  ["media rate", "mdhd", 2, 12, 24_000],
  ["media length", "mdhd", 2, 16, 144_000],
  ["packets last longer", "stts", 2, 12, 1025],
  ["packets missing from the times", "stts", 2, 8, 100],
  ["huge claimed count of times", "stts", 2, 4, 0xffffffff],
  ["huge claimed packet count", "stts", 2, 8, 0xffffffff],
  ["huge claimed count of sizes", "stsz", 2, 8, 0xffffffff],
  ["one size for all", "stsz", 2, 4, 24],
  ["no size", "stsz", 2, 12, 0],
  ["a size past the largest packet", "stsz", 2, 12, 1537],
  ["a size one off", "stsz", 2, 12, 25],
  ["huge claimed count of chunks", "stco", 2, 4, 0xffffffff],
  ["a chunk past the file", "stco", 2, 8, 0xfffffff0],
  ["a chunk at the file's start", "stco", 2, 8, 0],
  ["another description", "stsc", 2, 16, 2],
  ["huge claimed samples per chunk", "stsc", 2, 12, 0xffffffff],
  ["two descriptions", "stsd", 2, 4, 2],
])("refuses a damaged sound track: %s", async (_, name, nth, offset, value) => {
  const file = await made();
  await check(file, { delay: DELAY });
  file.writeUInt32BE(value, at(file, name, nth) + offset);
  await refused(file, /failed its own check/, { delay: DELAY });
});

type Change = [box: string, nth: number, offset: number, value: number];
const changed = (file: Buffer, changes: Change[]) => {
  for (const [name, nth, offset, value] of changes)
    file.writeUInt32BE(value, at(file, name, nth) + offset);
  return file;
};
it.each<[string, string, Change[]]>([
  ["its sample entry says 44.1 kHz", "sound format", [["mp4a", 1, 24, 44_100 * 65536]]],
  ["it says it is MP3", "sound format", [["esds", 1, 11, 0x6b150000]]],
  ["its sample entry has another layout", "sound format", [["mp4a", 1, 8, 0x10000]]],
  ["its description has more fields", "sound format", [["esds", 1, 8, 0x80041140]]],
  ["its packets last longer than it says", "sound length", [["stts", 2, 20, 801]]],
  ["packets are moved", "sound order", [["sgpd", 1, -4, 0x63747473]]],
  ["not every packet is a key", "sound order", [["sgpd", 1, -4, 0x73747373]]],
  [
    "the first packet is the short one",
    "sound rate",
    [
      ["stts", 2, 8, 1],
      ["stts", 2, 12, 800],
      ["stts", 2, 16, 142],
      ["stts", 2, 20, 1024],
    ],
  ],
  [
    "two packets are short",
    "sound rate",
    [
      ["stts", 2, 8, 141],
      ["stts", 2, 16, 2],
      ["stts", 2, 20, 912],
    ],
  ],
  ["both tracks have one ID", "track IDs", [["tkhd", 2, 12, 1]]],
  ["its track has no ID", "tkhd duration", [["tkhd", 2, 12, 0]]],
  [
    "the movie counts in seconds",
    "tkhd duration",
    [
      ["mvhd", 1, 12, 1],
      ["mvhd", 1, 16, 3],
      ["tkhd", 1, 20, 3],
      ["tkhd", 2, 20, 3],
      ["elst", 1, 8, 3],
    ],
  ],
  ["the movie is silent", "sound off", [["mvhd", 1, 24, 0]]],
  ["the movie plays at double speed", "movie rate", [["mvhd", 1, 20, 0x20000]]],
  ["the picture is off", "picture off", [["tkhd", 1, 0, 2]]],
])("refuses a file with good sound when %s", async (_, why, changes) => {
  const file = await made({ last: 800 });
  await check(file, { delay: DELAY });
  await refused(changed(file, changes), why, { delay: DELAY });
});
it("refuses a picture that is off, or a movie at another speed, without sound too", async () => {
  await refused(changed(await madeMp4(video), [["tkhd", 1, 0, 2]]), "picture off", undefined);
  await refused(changed(await madeMp4(video), [["mvhd", 1, 20, 1]]), "movie rate", undefined);
});

it("refuses a sound track whose header is too long, though all places agree", async () => {
  const file = await made();
  const long = file.readUInt32BE(at(file, "tkhd") + 20) + 2;
  changed(file, [
    ["mvhd", 1, 16, long],
    ["tkhd", 2, 20, long],
    ["elst", 1, 8, long],
  ]);
  await refused(file, "tkhd duration", { delay: DELAY });
});

it("allows packets up to the most AAC may have, listed one by one or as one size", async () => {
  for (const [soundBytes, ok] of [
    [1536, true],
    [1537, false],
  ] as const) {
    const listed = await madeMp4(video, soundFor(video), { soundBytes });
    // the list becomes a box nobody reads
    const list = 4 * soundFor(video).packets;
    const one = changed(Buffer.from(listed), [
      ["stsz", 2, -8, 20],
      ["stsz", 2, 4, soundBytes],
      ["stsz", 2, 12, list],
      ["stsz", 2, 16, 0x66726565],
    ]);
    for (const file of [listed, one])
      if (ok) await check(file, { delay: DELAY });
      else await refused(file, "sample size", { delay: DELAY });
  }
});

it("refuses bytes after the last chunk", async () => {
  const file = Buffer.concat([await made(), Buffer.alloc(4)]);
  const mdat = at(file, "mdat", 1) - 8;
  file.writeUInt32BE(file.readUInt32BE(mdat) + 4, mdat);
  await refused(file, "sample coverage", { delay: DELAY });
});

it("stops at the first track too many", async () => {
  // cut short, so that what follows isn't a box: a check that reads on would report that instead
  const file = changed(await made(), [["trak", 2, -8, 16]]);
  await refused(file, "track count", undefined);
});

it("refuses sound that lies in the picture's data", async () => {
  const file = await made();
  const [pictures, sounds] = [at(file, "stco", 1), at(file, "stco")];
  file.writeUInt32BE(file.readUInt32BE(pictures + 8), sounds + 8);
  await refused(file, "chunk position", { delay: DELAY });
});

/** Adds `box` at `where` in the index, inside the boxes `parents`, in room from the padding. */
function withBox(file: Buffer, box: Buffer, where: number, parents: number[]): Buffer {
  const free = at(file, "free", 1);
  const grown = Buffer.from(file);
  for (const body of parents)
    grown.writeUInt32BE(grown.readUInt32BE(body - 8) + box.length, body - 8);
  grown.writeUInt32BE(grown.readUInt32BE(free - 8) - box.length, free - 8);
  const rest = [grown.subarray(where, free), grown.subarray(free + box.length)];
  return Buffer.concat([grown.subarray(0, where), box, ...rest]);
}

/** Adds an edit to the picture's track that starts at `start`. */
function withPictureEdit(file: Buffer, start: number): Buffer {
  const edit = Buffer.alloc(36);
  edit.write("edts", 4, "latin1");
  edit.write("elst", 12, "latin1");
  const length = file.readUInt32BE(at(file, "tkhd", 1) + 20);
  for (const [i, n] of [36, 0, 28, 0, 0, 1, length, start, 65536].entries())
    if (n) edit.writeInt32BE(n, i * 4);
  const trak = at(file, "trak", 1);
  return withBox(file, edit, trak, [at(file, "moov", 1), trak]);
}

it("refuses another format listed before the AAC, which players would use", async () => {
  const file = await made();
  const alac = Buffer.alloc(36);
  alac.writeUInt32BE(36);
  alac.write("alac", 4, "latin1");
  const parents = ["trak", "mdia", "minf", "stbl", "stsd"].map((name) => at(file, name));
  const both = withBox(file, alac, at(file, "stsd") + 8, [at(file, "moov", 1), ...parents]);
  await refused(both, "stsd", { delay: DELAY });
});

it("refuses a packet that no chunk holds, though the data ends before it", async () => {
  const file = await madeMp4(video, soundFor(video), { order: "sound last" });
  const map = at(file, "stsc");
  const count = map + 12 * file.readUInt32BE(map + 4);
  file.writeUInt32BE(file.readUInt32BE(count) - 1, count);
  const mdat = at(file, "mdat", 1) - 8;
  file.writeUInt32BE(file.readUInt32BE(mdat) - 24, mdat);
  await refused(file.subarray(0, -24), "sample coverage", { delay: DELAY });
});

it("wants the picture to start at 0, also when its frames are stored in another order", async () => {
  const sound = { delay: DELAY };
  const plain = await made();
  await check(withPictureEdit(plain, 0), sound);
  await refused(withPictureEdit(plain, 1), "picture start", sound);

  const reordered = await madeMp4(video, soundFor(video), { reordered: true });
  await check(await madeMp4(video, undefined, { reordered: true }));
  await check(reordered, sound);
  await refused(withPictureEdit(reordered, -1), "picture start", sound);
  const ctts = at(reordered, "ctts", 1);
  const frame = reordered.readUInt32BE(at(reordered, "mdhd", 1) + 12) / video.fps;
  const moved = (by: number) => {
    const file = Buffer.from(reordered);
    for (let i = ctts + 12; i < ctts + 8 + 8 * file.readUInt32BE(ctts + 4); i += 8)
      file.writeInt32BE(file.readInt32BE(i) + by, i);
    return file;
  };
  // every picture one frame late, as encoders write that can't store a negative offset
  await refused(moved(frame), "edts", sound);
  await check(withPictureEdit(moved(frame), frame), sound);
  await refused(withPictureEdit(moved(-1), -1), "picture start", sound);
  // more pictures than there are, and none that seems to start at 0
  await refused(changed(reordered, [["ctts", 1, 8, 2]]), "ctts", sound);
  await refused(
    changed(reordered, [
      ["ctts", 1, 8, 0],
      ["ctts", 1, 16, 2],
    ]),
    "ctts",
    sound,
  );
});

it("stops when canceled", async () => {
  await expect(
    check(await made(), { delay: DELAY }, video, AbortSignal.abort()),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("never fails to answer, whatever word of the index is wrong", async () => {
  const spec = { ...video, total: 3 };
  const file = await made({}, spec);
  const start = at(file, "moov", 1);
  const end = start - 8 + file.readUInt32BE(start - 8);
  for (let i = start; i + 4 <= end; i += 4)
    for (const value of [0, 1, 0x7fffffff, 0xffffffff]) {
      const damaged = Buffer.from(file);
      damaged.writeUInt32BE(value, i);
      await check(damaged, { delay: DELAY }, spec).catch((e: Error) => {
        expect(e.message, `${i}: ${value}`).toContain("failed its own check");
      });
    }
});
