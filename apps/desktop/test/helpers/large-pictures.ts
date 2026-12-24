/** Large pictures with the detail and grain of a photo, made in code for the memory measurement. */
import { execFile } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { open, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { crc32, createDeflate } from "node:zlib";
import { u16, u32 } from "./media-files.js";

export type PictureFormat = "jpeg" | "png";
export interface PictureSize {
  /** "48 MP", or "max". */
  name: string;
  width: number;
  height: number;
}

/**
 * The side of the largest square picture that can be shown. Import itself has no limit: it reads
 * the header and copies. Chromium's decoder refuses a picture of more than 2^31 - 1 bytes at 4
 * bytes a pixel (`SizeCalculationMayOverflow` in Blink's image_decoder.h), which is 536.8 MP.
 */
const MAX_SIDE = 23170;

/** `size`: megapixels at 4:3, as a phone's photo has, or "max". */
export function pictureSize(size: number | "max"): PictureSize {
  if (size === "max") return { name: "max", width: MAX_SIDE, height: MAX_SIDE };
  const width = 16 * Math.round(Math.sqrt((size * 1e6 * 4) / 3) / 16);
  return { name: `${size} MP`, width, height: Math.round((size * 1e6) / width) };
}

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
};

/** Rows of soft light, a texture and grain, each the difference to the pixel on its left. */
function* rows(width: number, height: number): Generator<Buffer> {
  const grain = new Int8Array(65536);
  let seed = 1;
  for (let i = 0; i < grain.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    grain[i] = ((seed >>> 16) % 9) - 4;
  }
  const across = Float64Array.from(
    { length: width },
    (_, x) => 50 * Math.sin((x / width) * 5) + 18 * Math.sin(x / 23),
  );
  const row = 1 + width * 3;
  for (let y = 0; y < height; ) {
    const some = Buffer.allocUnsafe(row * Math.min(64, height - y));
    for (let at = 0; at < some.length; y++) {
      some[at++] = 1; // each byte is the difference to the pixel before
      const down = 40 * Math.cos((y / height) * 4) + 12 * Math.sin(y / 31);
      let [r, g, b] = [0, 0, 0];
      for (let x = 0, n = Math.imul(y, 40503); x < width; x++, n++) {
        const light = 128 + (across[x] as number) + down + (grain[n & 65535] as number);
        const [r1, g1, b1] = [light | 0, (light * 0.8 + 20) | 0, (230 - light * 0.7) | 0];
        some[at++] = r1 - r;
        some[at++] = g1 - g;
        some[at++] = b1 - b;
        r = r1;
        g = g1;
        b = b1;
      }
    }
    yield some;
  }
}

/** Writes one picture. A JPEG is the PNG converted by macOS's `sips`, at quality 90. */
export async function makePicture(
  file: string,
  format: PictureFormat,
  { width, height }: { width: number; height: number },
): Promise<void> {
  const png = format === "png" ? file : `${file}.png`;
  await pipeline(
    rows(width, height),
    createDeflate({ level: 1, chunkSize: 1 << 20 }),
    async function* (packed: AsyncIterable<Buffer>) {
      yield Buffer.from("89504e470d0a1a0a", "hex");
      yield chunk("IHDR", Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])]));
      for await (const data of packed) yield chunk("IDAT", data);
      yield chunk("IEND", Buffer.alloc(0));
    },
    createWriteStream(png),
  );
  if (format === "png") return;
  const options = ["-s", "format", "jpeg", "-s", "formatOptions", "90"];
  await promisify(execFile)("sips", [...options, png, "--out", file]);
  await rm(png);
}

/** A copy with a comment of its own: import takes files with the same bytes as one asset. */
export async function copyPicture(from: string, to: string, format: PictureFormat, mark: string) {
  const text = Buffer.from(`Comment\0${mark}`, "latin1");
  // after a PNG's header, and after a JPEG's first mark
  const [at, comment] =
    format === "png"
      ? [33, chunk("tEXt", text)]
      : [2, Buffer.concat([Buffer.from([0xff, 0xfe]), u16(text.length + 2), text])];
  const head = Buffer.alloc(at);
  const source = await open(from);
  try {
    await source.read(head, 0, at, 0);
  } finally {
    await source.close();
  }
  await pipeline(async function* () {
    yield Buffer.concat([head, comment]);
    yield* createReadStream(from, { start: at, highWaterMark: 1 << 20 });
  }, createWriteStream(to));
}
