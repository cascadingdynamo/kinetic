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
    for (const delay of [0, 1024, 2112])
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

it("refuses sound that lies in the picture's data", async () => {
  const file = await made();
  const [pictures, sounds] = [at(file, "stco", 1), at(file, "stco")];
  file.writeUInt32BE(file.readUInt32BE(pictures + 8), sounds + 8);
  await refused(file, "chunk position", { delay: DELAY });
});

it("refuses a picture moved against the sound", async () => {
  const sound = { delay: DELAY };
  const file = await made();
  const shifted = Buffer.from(file);
  shifted.write("ctts", at(file, "stss", 1) - 4, "latin1");
  await refused(shifted, "picture start", sound);
  // an edit list in the picture's track, in room taken from the padding after the index
  const [moov, trak, free] = [at(file, "moov", 1), at(file, "trak", 1), at(file, "free", 1)];
  const grow = (body: number, by: number) =>
    file.writeUInt32BE(file.readUInt32BE(body - 8) + by, body - 8);
  grow(moov, 8);
  grow(trak, 8);
  grow(free, -8);
  const edit = Buffer.from([0, 0, 0, 8, ...Buffer.from("edts")]);
  const parts = [file.subarray(0, trak), edit, file.subarray(trak, free)];
  await refused(Buffer.concat([...parts, file.subarray(free + 8)]), "picture start", sound);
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
