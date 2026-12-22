/** Small media files made in code, for tests of what a header says. */
import { crc32, deflateSync } from "node:zlib";

const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
};

/** `extra`: chunks put before the picture's data. `fill`: makes the bytes differ. */
export function pngFile(
  width: number,
  height: number,
  o: { alpha?: boolean; extra?: string[]; fill?: number } = {},
): Buffer {
  const row = 1 + width * (o.alpha ? 4 : 3);
  const pixels = Buffer.alloc(row * height, o.fill ?? 100);
  for (let y = 0; y < height; y++) pixels[y * row] = 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk(
      "IHDR",
      Buffer.concat([u32(width), u32(height), Buffer.from([8, o.alpha ? 6 : 2, 0, 0, 0])]),
    ),
    ...(o.extra ?? []).map((type) => chunk(type, Buffer.alloc(8))),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function jpegFile(width: number, height: number, orientation?: number): Buffer {
  const block = (mark: number, data: Buffer) =>
    Buffer.concat([Buffer.from([0xff, mark]), u16(data.length + 2), data]);
  const exif = Buffer.concat([
    Buffer.from("Exif\0\0MM\0*", "latin1"),
    u32(8),
    u16(1),
    Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1]),
    u16(orientation ?? 1),
    u16(0),
    u32(0),
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...(orientation === undefined ? [] : [block(0xe1, exif)]),
    block(
      0xc0,
      Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.from([1, 1, 17, 0])]),
    ),
    block(0xda, Buffer.alloc(6)),
    Buffer.from([0, 0xff, 0xd9]),
  ]);
}

export function gifFile(pictures: number, see = false): Buffer {
  const one = Buffer.concat([
    Buffer.from([0x21, 0xf9, 4, see ? 1 : 0, 0, 0, 0, 0]),
    Buffer.from([0x2c, 0, 0, 0, 0, 30, 0, 20, 0, 0, 2, 2, 0x4c, 1, 0]),
  ]);
  return Buffer.concat([
    Buffer.from("GIF89a", "latin1"),
    Buffer.from([30, 0, 20, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]),
    ...Array<Buffer>(pictures).fill(one),
    Buffer.from([0x3b]),
  ]);
}

const riff = (form: string, ...parts: Buffer[]) => {
  const body = Buffer.concat([Buffer.from(form, "latin1"), ...parts]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from("RIFF"), size, body]);
};
const le = (n: number, bytes: number) => {
  const b = Buffer.alloc(bytes);
  b.writeUIntLE(n, 0, bytes);
  return b;
};

export const webpFile = {
  /** VP8X: `flags` 0x10 transparency, 0x02 moving. */
  extended: (w: number, h: number, flags: number) =>
    riff("WEBP", Buffer.from("VP8X"), le(10, 4), le(flags, 4), le(w - 1, 3), le(h - 1, 3)),
  lossless: (w: number, h: number, alpha: boolean) =>
    riff(
      "WEBP",
      Buffer.from("VP8L"),
      le(9, 4),
      Buffer.from([0x2f]),
      le(w - 1 + (h - 1) * 2 ** 14 + (alpha ? 2 ** 28 : 0), 4),
      Buffer.alloc(5),
    ),
  lossy: (w: number, h: number) =>
    riff(
      "WEBP",
      Buffer.from("VP8 "),
      le(10, 4),
      Buffer.from([0, 0, 0, 0x9d, 1, 0x2a]),
      le(w, 2),
      le(h, 2),
    ),
};

const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, "latin1"), body]);
};
export const ftyp = (...brands: string[]) =>
  box("ftyp", Buffer.from(brands[0] ?? ""), u32(0), Buffer.from(brands.slice(1).join("")));

/** Item 1 is a small preview, item 2 the picture; the last property marks a transparency item. */
export function avifFile(
  w: number,
  h: number,
  o: { turned?: boolean; alpha?: boolean; brand?: string } = {},
): Buffer {
  const alpha = "urn:mpeg:mpegB:cicp:systems:auxiliary:alpha\0";
  return Buffer.concat([
    ftyp(o.brand ?? "avif", "mif1"),
    box(
      "meta",
      u32(0),
      box("pitm", u32(0), u16(2)),
      box(
        "iprp",
        box(
          "ipco",
          box("ispe", u32(0), u32(4), u32(4)),
          box("ispe", u32(0), u32(w), u32(h)),
          box("irot", Buffer.from([o.turned ? 1 : 0])),
          ...(o.alpha ? [box("auxC", u32(0), Buffer.from(alpha))] : []),
        ),
        box("ipma", u32(0), u32(2), u16(1), Buffer.from([1, 1]), u16(2), Buffer.from([2, 0x82, 3])),
      ),
    ),
    box("mdat", Buffer.alloc(16)),
  ]);
}

export function wavFile(seconds: number, rate = 8000): Buffer {
  const data = Buffer.alloc(Math.round(seconds * rate) * 2);
  const format = [le(1, 2), le(1, 2), le(rate, 4), le(rate * 2, 4), le(2, 2), le(16, 2)];
  return riff(
    "WAVE",
    Buffer.from("fmt "),
    le(16, 4),
    ...format,
    Buffer.from("data"),
    le(data.length, 4),
    data,
  );
}

/** Frames of 128 kbit/s at 44.1 kHz: 1152 samples each. */
export function mp3File(frames: number): Buffer {
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000);
  return Buffer.concat(Array<Buffer>(frames).fill(frame));
}

export const fontFile = (start = "00010000") =>
  Buffer.concat([Buffer.from(start, "hex"), Buffer.alloc(200)]);
