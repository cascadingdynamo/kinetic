import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { checkMp4 } from "../../src/main/mp4-check.js";

// Two sample chunks at three frames a second. The movie clock need not express 2/3 exactly.
const video = { width: 320, height: 180, fps: 3, total: 2 };
function words(...values: number[]) {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((x, i) => {
    b.writeUInt32BE(x, 4 * i);
  });
  return b;
}
const box = (name: string, ...contents: Buffer[]) =>
  Buffer.concat([
    words(8 + contents.reduce((n, b) => n + b.length, 0)),
    Buffer.from(name),
    ...contents,
  ]);
function movie(wide = false) {
  const ftyp = box("ftyp", Buffer.from("isom"), words(0));
  const free = box("free");
  const mdat = wide
    ? Buffer.concat([words(1), Buffer.from("mdat"), words(0, 28, 1, 2, 3)])
    : box("mdat", words(1, 2, 3));
  // Version 1 widens creation time, modification time and duration to 64 bits.
  const times = wide ? words(0x01000000, 0, 0, 0, 0) : words(0, 0, 0);
  const duration = (n: number) => (wide ? words(0, n) : words(n));
  const header = (offset: number) =>
    box(
      "moov",
      box("mvhd", times, words(1000), duration(667), words(65536), Buffer.alloc(76)),
      box(
        "trak",
        box(
          "tkhd",
          words(times.readUInt32BE() + 1), // on
          times.subarray(4),
          words(1, 0),
          duration(667),
          Buffer.alloc(52),
          words(video.width * 65536, video.height * 65536),
        ),
        box(
          "mdia",
          box("mdhd", times, words(3), duration(2), words(0)),
          box("hdlr", words(0, 0), Buffer.from("vide")),
          box(
            "minf",
            box(
              "stbl",
              box("stsz", words(0, 0, 2, 4, 8)),
              box("stts", words(0, 1, 2, 1)),
              box("stss", words(0, 1, 1)),
              box("stsc", words(0, 1, 1, 1, 1)),
              wide
                ? box("co64", words(0, 2, 0, offset, 0, offset + 4))
                : box("stco", words(0, 2, offset, offset + 4)),
            ),
          ),
        ),
      ),
    );
  return Buffer.concat([
    ftyp,
    header(ftyp.length + header(0).length + free.length + (wide ? 16 : 8)),
    free,
    mdat,
  ]);
}

async function check(file: Buffer) {
  const dir = await mkdtemp(join(tmpdir(), "kinetic-mp4-"));
  const h = await open(join(dir, "test.partial"), "wx+");
  try {
    await h.writeFile(Buffer.concat([file, Buffer.from("mark")]));
    await checkMp4(h, file.length, video);
  } finally {
    await h.close();
    await rm(dir, { recursive: true });
  }
}
it("accepts both offset widths with a recovery mark past the video", async () => {
  await check(movie());
  await check(movie(true));
});
it.each([
  ["mvhd", 20, 668],
  ["tkhd", 24, 666],
  ["mdhd", 20, 3],
  ["mvhd", 4, 0x01000000],
  ["tkhd", 4, 0x01000000],
  ["mdhd", 4, 0x01000000],
  ["tkhd", 80, 0],
  ["stsz", 12, 1],
  ["stsz", 20, 9],
  ["stts", 12, 1],
  ["stts", 16, 2],
  ["stco", 12, 8],
  ["stsc", 12, 2],
  ["stsc", 16, 3],
  ["stss", 12, 2],
  ["mdhd", 16, 1],
] as const)("rejects inconsistent %s at %i", async (type, at, n) => {
  const file = movie();
  file.writeUInt32BE(n, file.indexOf(type) + at);
  await expect(check(file)).rejects.toThrow(/failed its own check/);
});
it("requires the whole movie header before the data and nothing after", async () => {
  const file = movie();
  await expect(check(file.subarray(0, -1))).rejects.toThrow();
  await expect(check(Buffer.concat([file, box("free")]))).rejects.toThrow();
  const moov = file.indexOf("moov") - 4;
  const mdat = file.indexOf("mdat") - 4;
  await expect(
    check(Buffer.concat([file.subarray(0, moov), file.subarray(mdat), file.subarray(moov, mdat)])),
  ).rejects.toThrow();
});
