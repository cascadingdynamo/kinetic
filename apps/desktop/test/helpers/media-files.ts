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

const MP3_KBITS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
/** A frame at 44.1 kHz: 1152 samples, whatever its kbit/s. `mark`: text where an encoder's facts
    stand, with the number of frames it claims. */
export function mp3Frame(kbits = 128, mark?: "Xing" | "Info" | "VBRI", claims = 0): Buffer {
  const frame = Buffer.alloc(Math.floor((144 * kbits) / 44.1));
  frame.writeUInt32BE(0xfffb0000 + MP3_KBITS.indexOf(kbits) * 0x1000);
  if (mark) frame.write(mark, 36, "latin1");
  if (mark === "VBRI") {
    frame.writeUInt16BE(1, 40);
    frame.writeUInt32BE(claims, 50);
  } else if (mark) {
    frame.writeUInt32BE(1, 40);
    frame.writeUInt32BE(claims, 44);
  }
  return frame;
}
export const mp3File = (frames: number, kbits = 128): Buffer =>
  Buffer.concat(Array<Buffer>(frames).fill(mp3Frame(kbits)));

/** An M4A of one sound track, whose samples last 960 each. `fragments`: runs of samples after it,
    each with its count and, when given, a table of that many lengths. */
export function m4aBoxes(o: {
  seconds?: number;
  video?: boolean;
  /** Samples of the encoder's lead-in, which the edit list skips. */
  leadIn?: number;
  /** The lead-in is noted Apple's way, beside the title. */
  apple?: boolean;
  /** That note is written as QuickTime does, without a version before it. */
  quickTime?: boolean;
  /** The seconds its header gives, if not the true ones. */
  claims?: number;
  /** The samples its table of lengths gives, if not as many as it holds. */
  claimsSamples?: number;
  fragments?: { count: number; table?: boolean }[];
}): Buffer {
  const rate = 48000;
  const total = (o.seconds ?? 0) * rate + (o.leadIn ?? 0);
  const samples = o.fragments ? 0 : Math.ceil(total / 960);
  const last = total - (samples - 1) * 960;
  const tables = [
    samples === 0
      ? box("stts", u32(0), u32(0))
      : box(
          "stts",
          u32(0),
          u32(2),
          u32((o.claimsSamples ?? samples) - 1),
          u32(960),
          u32(1),
          u32(last),
        ),
    box("stsc", u32(0), u32(1), u32(1), u32(samples), u32(1)),
    box("stco", u32(0), u32(1), u32(0)),
    box("stsz", u32(0), u32(0), u32(samples), ...Array<Buffer>(samples).fill(u32(4))),
  ];
  const track = (id: number, kind: string, entry: Buffer) =>
    box(
      "trak",
      box("tkhd", u32(1), u32(0), u32(0), u32(id), Buffer.alloc(68)),
      ...(o.leadIn && !o.apple
        ? [box("edts", box("elst", u32(0), u32(1), u32(0), u32(o.leadIn), u32(0x10000)))]
        : []),
      box(
        "mdia",
        box(
          "mdhd",
          u32(0),
          u32(0),
          u32(0),
          u32(rate),
          u32(o.claims === undefined ? total : o.claims * rate),
          u32(0),
        ),
        box("hdlr", u32(0), u32(0), Buffer.from(kind), Buffer.alloc(13)),
        box("minf", box("stbl", box("stsd", u32(0), u32(1), entry), ...tables)),
      ),
    );
  // one description inside another: AAC, and how it is coded
  const esds = Buffer.concat([
    Buffer.from([0, 0, 0, 0, 3, 25, 0, 1, 0, 4, 17, 0x40, 0x15]),
    Buffer.alloc(11),
    Buffer.from([5, 2, 0x11, 0x88, 6, 1, 2]),
  ]);
  const mp4a = box(
    "mp4a",
    Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]),
    Buffer.alloc(8),
    u16(1),
    u16(16),
    u32(0),
    u32(rate * 0x10000),
    box("esds", esds),
  );
  const hex = (o.leadIn ?? 0).toString(16).toUpperCase().padStart(8, "0");
  const note = box(
    "----",
    box("mean", u32(0), Buffer.from("com.apple.iTunes")),
    box("name", u32(0), Buffer.from("iTunSMPB")),
    box("data", u32(1), u32(0), Buffer.from(` 00000000 ${hex} 00000000 0000000000000000`)),
  );
  const items = [box("hdlr", Buffer.alloc(25)), box("ilst", note)];
  const meta = o.quickTime ? box("meta", ...items) : box("meta", u32(0), ...items);
  const run = (f: { count: number; table?: boolean }) =>
    box(
      "moof",
      box("mfhd", u32(0), u32(1)),
      box(
        "traf",
        box("tfhd", u32(0x020000), u32(1)),
        f.table
          ? box("trun", u32(0x100), u32(f.count), ...Array<Buffer>(f.count).fill(u32(960)))
          : box("trun", u32(0), u32(f.count)),
      ),
    );
  return Buffer.concat([
    ftyp(o.video ? "isom" : "M4A ", "isom"),
    box(
      "moov",
      box("mvhd", u32(0), u32(0), u32(0), u32(1000), u32(0), Buffer.alloc(80)),
      ...(o.video ? [track(2, "vide", box("avc1", Buffer.alloc(78)))] : []),
      track(1, "soun", mp4a),
      ...(o.apple ? [box("udta", meta)] : []),
      ...(o.fragments
        ? [box("mvex", box("trex", u32(0), u32(1), u32(1), u32(960), u32(1), u32(0)))]
        : []),
    ),
    ...(o.fragments ?? []).map(run),
    box("mdat", Buffer.alloc(samples * 4)),
  ]);
}

export const fontFile = (start = "00010000") =>
  Buffer.concat([Buffer.from(start, "hex"), Buffer.alloc(200)]);
