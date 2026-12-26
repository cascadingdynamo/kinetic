/**
 * What a file is, read from its header and never from its name: a picture, a sound or a font, with
 * the facts a caller needs to place it, or why Kinetic can't use it. The file is untrusted: the
 * reading and the work are bounded (`Header`), a length or offset in it is never believed past the
 * end of what was read, and whatever makes no sense is "damaged". An error here that isn't a
 * `Damaged` is the disk's.
 */
import { joined, type Sentence, say } from "@kinetic/engine";
import { READABLE_SOUNDS, SOUND_LIMITS } from "../shared/readable-sounds.js";
import type { OpenFile } from "./atomic-file.js";
import { Damaged, Header, isDamaged, PIECE } from "./header-reader.js";
import { soundLength } from "./sound-length.js";

/** Width and height as shown, a phone's rotation counted. `transparency`: the file has a channel
    for it, which doesn't prove that any pixel is see-through. */
export interface PictureFacts {
  kind: "image";
  width: number;
  height: number;
  transparency: boolean;
  /** It holds more than one picture; Kinetic shows the first. */
  moving: boolean;
}
export type MediaFacts = PictureFacts | { kind: "audio"; seconds: number } | { kind: "font" };

/** Why a file can't come in: a code for programs, and what is wrong with what to do about it. */
export interface MediaProblem {
  code: string;
  why: Sentence;
}

const damaged: MediaProblem = {
  code: "import.damaged",
  why: say`The file is damaged or incomplete. Get it again, then import that.`,
};
const soundNames = joined(
  READABLE_SOUNDS.map((name) => say`${name}`),
  ", ",
);
const unreadableSound: MediaProblem = {
  code: "import.unreadableSound",
  why: say`Kinetic can't read this kind of sound. Save it as one of these: ${soundNames}.`,
};
/** The largest HEIC photo given to the system's converter, which holds it decoded. */
const MOST_PIXELS = 2 ** 28;
const { minRate, maxRate, channels } = SOUND_LIMITS;
/** Sounds of a kind it can read, but not made so. */
const ODD_SOUNDS = {
  limits: {
    code: "import.unreadableSound",
    why: say`Kinetic can read sounds with ${minRate} to ${maxRate} samples a second and up to ${channels} channels. Save it that way, then import that.`,
  },
  changes: {
    code: "import.unreadableSound",
    why: say`The sound's sample rate or number of channels changes partway. Save it with the same ones throughout, then import that.`,
  },
} satisfies Record<string, MediaProblem>;
const PROBLEMS = {
  heic: {
    code: "import.heic",
    why: say`Kinetic can read HEIC photos only on a Mac. Save it as JPEG, then import that.`,
  },
  heicPart: {
    code: "import.heicFailed",
    why: say`It holds several pictures, and its main one isn't the first. Save that one as JPEG, then import that.`,
  },
  heicTurned: {
    code: "import.heicFailed",
    why: say`Kinetic can't turn a HEIC picture that has transparency. Save it as PNG, then import that.`,
  },
  heicLarge: {
    code: "import.tooLarge",
    why: say`HEIC photos can have at most ${Math.floor(MOST_PIXELS / 1e6)} megapixels. Save it smaller, then import that.`,
  },
  svg: {
    code: "import.svg",
    why: say`Kinetic can't read SVG pictures. Save it as PNG, then import that.`,
  },
  raw: {
    code: "import.raw",
    why: say`Kinetic can't read TIFF or camera raw pictures. Save it as JPEG or PNG, then import that.`,
  },
  video: {
    code: "import.video",
    why: say`Kinetic can't use video files yet.`,
  },
  collection: {
    code: "import.fontCollection",
    why: say`It holds several fonts in one file. Import a file with one font (TTF, OTF, WOFF or WOFF2).`,
  },
  unknown: {
    code: "import.unsupported",
    why: say`Kinetic can't read this kind of file. Import a picture (PNG, JPEG, WebP, GIF, AVIF), a sound (${soundNames}) or a font (TTF, OTF, WOFF, WOFF2).`,
  },
} satisfies Record<string, MediaProblem>;

/** The longest list of items of an AVIF or HEIC picture held in memory. */
const MOST_ITEMS = 1024 * 1024;

type Size = Omit<PictureFacts, "kind">;

async function png(h: Header): Promise<Size> {
  const head = await h.bytes(8, 25);
  if (head.toString("latin1", 4, 8) !== "IHDR") throw new Damaged();
  const colorType = head[17] ?? 0;
  let transparency = colorType === 4 || colorType === 6;
  let moving = false;
  for (let at = 33; ; ) {
    const chunk = await h.bytes(at, 8);
    const type = chunk.toString("latin1", 4, 8);
    if (type === "IDAT") break;
    if (type === "IEND") throw new Damaged();
    if (type === "tRNS") transparency = true;
    if (type === "acTL") moving = true;
    at += 12 + chunk.readUInt32BE(0);
  }
  return { width: head.readUInt32BE(8), height: head.readUInt32BE(12), transparency, moving };
}

/** The rotation mark of a photo's Exif block (1 to 8), 1 when it has none that can be read. */
function orientationOf(exif: Buffer): number {
  const little = exif.toString("latin1", 0, 2) === "II";
  const u16 = (at: number) => (little ? exif.readUInt16LE(at) : exif.readUInt16BE(at));
  const u32 = (at: number) => (little ? exif.readUInt32LE(at) : exif.readUInt32BE(at));
  try {
    const list = u32(4);
    for (let n = u16(list), at = list + 2; n > 0; n--, at += 12)
      if (u16(at) === 0x0112) return u16(at + 8);
  } catch {
    // an offset past the block's end: the photo itself can still be fine
  }
  return 1;
}

async function jpeg(h: Header): Promise<Size> {
  let turned = false;
  let seen = false;
  let stray = 0;
  for (let at = 2; ; ) {
    const mark = await h.bytes(at, 2);
    const type = mark[1] ?? 0;
    // stray bytes and padding between blocks are skipped, as every reader does
    if (mark[0] !== 0xff || type === 0xff || type === 0) {
      if (++stray > PIECE) throw new Damaged();
      at++;
      continue;
    }
    if (type === 0x01 || (type >= 0xd0 && type <= 0xd8)) {
      at += 2;
      continue;
    }
    // the picture's data or its end, and no size before it
    if (type === 0xd9 || type === 0xda) throw new Damaged();
    const length = (await h.bytes(at + 2, 2)).readUInt16BE(0);
    if (length < 2) throw new Damaged();
    if (type >= 0xc0 && type <= 0xcf && type !== 0xc4 && type !== 0xc8 && type !== 0xcc) {
      const size = await h.bytes(at + 5, 4);
      const [height, width] = [size.readUInt16BE(0), size.readUInt16BE(2)];
      return {
        width: turned ? height : width,
        height: turned ? width : height,
        transparency: false,
        moving: false,
      };
    }
    if (type === 0xe1 && !seen && length > 8) {
      const block = await h.bytes(at + 4, length - 2);
      if (block.toString("latin1", 0, 6) === "Exif\0\0") {
        seen = true;
        const orientation = orientationOf(block.subarray(6));
        turned = orientation >= 5 && orientation <= 8;
      }
    }
    at += 2 + length;
  }
}

async function webp(h: Header): Promise<Size> {
  const b = await h.bytes(12, 18);
  const type = b.toString("latin1", 0, 4);
  if (type === "VP8X") {
    const flags = b[8] ?? 0;
    return {
      width: b.readUIntLE(12, 3) + 1,
      height: b.readUIntLE(15, 3) + 1,
      transparency: (flags & 0x10) !== 0,
      moving: (flags & 0x02) !== 0,
    };
  }
  if (type === "VP8L" && b[8] === 0x2f) {
    const bits = b.readUInt32LE(9);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      transparency: ((bits >>> 28) & 1) === 1,
      moving: false,
    };
  }
  if (type === "VP8 " && b.readUIntBE(11, 3) === 0x9d012a)
    return {
      width: b.readUInt16LE(14) & 0x3fff,
      height: b.readUInt16LE(16) & 0x3fff,
      transparency: false,
      moving: false,
    };
  throw new Damaged();
}

async function gif(h: Header): Promise<Size> {
  const head = await h.bytes(0, 13);
  const table = (packed: number) => (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);
  const facts = { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
  let transparency = false;
  let at = 13 + table(head[10] ?? 0);
  const skipBlocks = async () => {
    for (;;) {
      const length = (await h.bytes(at, 1))[0] ?? 0;
      at += 1 + length;
      if (length === 0) return;
    }
  };
  let pictures = 0;
  try {
    for (;;) {
      const type = (await h.bytes(at, 1))[0];
      if (type === 0x2c) {
        if (++pictures === 2) return { ...facts, transparency, moving: true };
        at += 10 + table((await h.bytes(at, 10))[9] ?? 0) + 1;
      } else if (type === 0x21) {
        const block = await h.bytes(at, 4);
        if (block[1] === 0xf9 && pictures === 0) transparency = ((block[3] ?? 0) & 1) === 1;
        at += 2;
      } else break;
      await skipBlocks();
    }
  } catch (e) {
    // the first picture is there; whether a second one follows can't be told
    if (!(e instanceof Damaged) || pictures === 0) throw e;
  }
  if (pictures === 0) throw new Damaged();
  return { ...facts, transparency, moving: false };
}

/** The boxes of `b` between two places, each always further on than the last. */
function* boxes(b: Buffer, from: number, to: number) {
  for (let at = from; at + 8 <= to; ) {
    const size = b.readUInt32BE(at);
    // 0: to the end. A 64-bit size (1) has no place in a list this small.
    const end = size === 0 ? to : at + size;
    if (end < at + 8 || end > to) throw new Damaged();
    yield { type: b.toString("latin1", at + 4, at + 8), at: at + 8, end };
    at = end;
  }
}

const ALPHA = [":auxiliary:alpha", "urn:mpeg:hevc:2015:auxid:1\0"];

/** The main picture of an AVIF or HEIC file. `upright`: it is stored the way it is shown.
    `pictures`: the ids of those a viewer can show, in their order, without the previews, tiles and
    depth maps that belong to one. */
async function heif(h: Header) {
  let at = 0;
  let meta: Buffer | undefined;
  while (!meta) {
    const box = await h.bytes(at, 8);
    let size = box.readUInt32BE(0);
    if (size === 1) size = Number((await h.bytes(at + 8, 8)).readBigUInt64BE(0));
    if (size < 8) throw new Damaged();
    if (box.toString("latin1", 4, 8) === "meta") {
      if (size > MOST_ITEMS) throw new Damaged();
      meta = await h.bytes(at, size);
    }
    at += size;
  }
  const b = meta;
  let main = 0;
  const properties: { type: string; at: number; end: number }[] = [];
  const uses = new Map<number, number[]>();
  const listed: number[] = [];
  const parts = new Set<number>();
  const links: { type: string; from: number; to: number[] }[] = [];
  for (const box of boxes(b, 12, b.length)) {
    if (box.type === "pitm")
      main = b[box.at] === 0 ? b.readUInt16BE(box.at + 4) : b.readUInt32BE(box.at + 4);
    if (box.type === "iinf")
      for (const { type, at: from, end } of boxes(b, box.at + (b[box.at] === 0 ? 6 : 8), box.end)) {
        const wide = b[from] === 3 ? 2 : 0;
        const hidden = (b.readUInt8(from + 3) & 1) === 1;
        const kind = b.toString("latin1", from + 8 + wide, Math.min(from + 12 + wide, end));
        if (type === "infe" && !hidden && !["Exif", "mime", "uri ", "tmap"].includes(kind))
          listed.push(b.readUIntBE(from + 4, 2 + wide));
      }
    if (box.type === "iref") {
      const wide = b[box.at] === 0 ? 2 : 4;
      for (const { type, at: from, end } of boxes(b, box.at + 4, box.end)) {
        // a preview or a map names its picture; a picture made of others names those
        const id = b.readUIntBE(from, wide);
        if (type === "thmb" || type === "auxl") parts.add(id);
        const last = from + wide + 2 + b.readUInt16BE(from + wide) * wide;
        if (last > end) throw new Damaged();
        const to: number[] = [];
        for (let p = from + wide + 2; p < last; p += wide) to.push(b.readUIntBE(p, wide));
        if (type === "dimg") for (const part of to) parts.add(part);
        links.push({ type, from: id, to });
      }
    }
    if (box.type !== "iprp") continue;
    for (const part of boxes(b, box.at, box.end)) {
      if (part.type === "ipco") properties.push(...boxes(b, part.at, part.end));
      if (part.type !== "ipma") continue;
      const wideIds = b[part.at] !== 0;
      const wide = ((b[part.at + 3] ?? 0) & 1) === 1;
      let p = part.at + 8;
      // each turn moves on, and a read past the end throws
      for (let items = b.readUInt32BE(part.at + 4); items > 0; items--) {
        const id = wideIds ? b.readUInt32BE(p) : b.readUInt16BE(p);
        p += wideIds ? 4 : 2;
        const of: number[] = [];
        for (let n = b.readUInt8(p++); n > 0; n--) {
          of.push(wide ? b.readUInt16BE(p) & 0x7fff : b.readUInt8(p) & 0x7f);
          p += wide ? 2 : 1;
        }
        uses.set(id, of);
      }
    }
  }
  let size: { width: number; height: number } | undefined;
  let turned = false;
  let upright = true;
  // each read once, however many pictures claim it
  const alphas = properties.map(({ type, at: from, end }) => {
    const text = type === "auxC" ? b.toString("latin1", from + 4, end) : "";
    return ALPHA.some((name) => text.includes(name));
  });
  const isAlpha = (id: number) => (uses.get(id) ?? []).some((n) => alphas[n - 1]);
  // the main picture, and the tiles it is made of: transparency can belong to either
  const shown = new Set([main]);
  for (const { type, from, to } of links)
    if (type === "dimg" && from === main) for (const id of to) shown.add(id);
  const transparency = links.some(
    ({ type, from, to }) => type === "auxl" && to.some((id) => shown.has(id)) && isAlpha(from),
  );
  for (const n of uses.get(main) ?? []) {
    const property = properties[n - 1];
    if (property?.type === "ispe")
      size = { width: b.readUInt32BE(property.at + 4), height: b.readUInt32BE(property.at + 8) };
    if (property?.type === "irot") {
      const quarters = b.readUInt8(property.at) & 3;
      turned = quarters % 2 === 1;
      if (quarters > 0) upright = false;
    }
    if (property?.type === "imir") upright = false;
  }
  if (!size) throw new Damaged();
  return {
    width: turned ? size.height : size.width,
    height: turned ? size.width : size.height,
    transparency,
    upright,
    main,
    pictures: listed.filter((id) => id === main || !parts.has(id)),
  };
}

async function avif(h: Header, moving: boolean): Promise<Size> {
  const { width, height, transparency } = await heif(h);
  return { width, height, transparency, moving };
}

/** A sound one of the readers knows, with its length. */
async function sound(h: Header): Promise<MediaFacts | MediaProblem> {
  const found = await soundLength(h);
  if (found === null) return PROBLEMS.unknown;
  if (found === "video") return PROBLEMS.video;
  if (found === "codec") return unreadableSound;
  if (typeof found === "string") return ODD_SOUNDS[found];
  return { kind: "audio", seconds: found.seconds };
}

const HEIC = ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"];

async function look(
  file: Pick<OpenFile, "read">,
  size: number,
  signal: AbortSignal | undefined,
): Promise<MediaFacts | MediaProblem> {
  const h = new Header(file, size, signal);
  const head = await h.bytes(0, Math.min(size, 4096));
  const text = (from: number, to: number) => head.toString("latin1", from, to);
  const picture = (facts: Size): MediaFacts => {
    if (facts.width < 1 || facts.height < 1) throw new Damaged();
    return { kind: "image", ...facts };
  };
  const [start, four, form] = [head.toString("hex", 0, 4), text(0, 4), text(8, 12)];

  if (head.toString("hex", 0, 8) === "89504e470d0a1a0a") return picture(await png(h));
  if (start.startsWith("ffd8ff")) return picture(await jpeg(h));
  if (text(0, 6) === "GIF87a" || text(0, 6) === "GIF89a") return picture(await gif(h));
  if (four === "RIFF" && form === "WEBP") return picture(await webp(h));
  if (["00010000", "74727565", "4f54544f", "774f4646", "774f4632"].includes(start)) {
    if (size < 44) throw new Damaged();
    return { kind: "font" };
  }
  if (four === "ttcf") return PROBLEMS.collection;
  if (text(4, 8) === "ftyp") {
    // the main kind, a version, then the others it also is
    const end = Math.min(head.readUInt32BE(0), head.length);
    const kinds = [form];
    for (let at = 16; at + 4 <= end; at += 4) kinds.push(text(at, at + 4));
    if (kinds.includes("avif") || kinds.includes("avis"))
      return picture(await avif(h, kinds.includes("avis")));
    if (kinds.some((k) => HEIC.includes(k))) return PROBLEMS.heic;
    if (form === "crx ") return PROBLEMS.raw;
    if (form === "qt  ") return PROBLEMS.video;
    return sound(h);
  }
  if (["49492a00", "4d4d002a", "49495500", "4949524f", "49495253"].includes(start))
    return PROBLEMS.raw;
  if (text(0, 8) === "FUJIFILM") return PROBLEMS.raw;
  if (start === "1a45dfa3" || (four === "RIFF" && form === "AVI ")) return PROBLEMS.video;
  if (/^(?:\xef\xbb\xbf)?\s*<(?:svg|[?!])/.test(text(0, 512)))
    return /<svg[\s>]/.test(text(0, head.length)) ? PROBLEMS.svg : PROBLEMS.unknown;
  const found = await sound(h);
  // sounds no reader takes
  const other =
    ["OggS", "fLaC", "caff", "MThd"].includes(four) ||
    (four === "FORM" && (form === "AIFF" || form === "AIFC"));
  return found === PROBLEMS.unknown && other ? unreadableSound : found;
}

/** What the open file is, or why it can't be used. Throws only the disk's own errors, and the
    signal's reason once it is aborted. */
export async function mediaFacts(
  file: Pick<OpenFile, "read">,
  size: number,
  signal?: AbortSignal,
): Promise<MediaFacts | MediaProblem> {
  if (size === 0) return { code: "import.empty", why: say`The file is empty.` };
  return orDamaged(look(file, size, signal));
}

/** What the HEIC photo in the open file should look like once converted, or why the system's
    converter would get it wrong. For a file that `mediaFacts` refuses as `import.heic`. */
export async function heicFacts(
  file: OpenFile,
  size: number,
  signal?: AbortSignal,
): Promise<Size | MediaProblem> {
  return orDamaged(
    (async () => {
      const h = new Header(file, size, signal);
      const sequence = ["msf1", "hevc", "hevx"].includes((await h.bytes(8, 4)).toString("latin1"));
      const { width, height, transparency, upright, main, pictures } = await heif(h);
      if (width < 1 || height < 1 || !pictures.includes(main)) throw new Damaged();
      if (width * height > MOST_PIXELS) return PROBLEMS.heicLarge;
      // the converter takes the first picture, whichever is the main one
      if (pictures[0] !== main) return PROBLEMS.heicPart;
      // a PNG tells how it is turned in a note that not every reader follows
      if (transparency && !upright) return PROBLEMS.heicTurned;
      return { width, height, transparency, moving: sequence || pictures.length > 1 };
    })(),
  );
}

async function orDamaged<T>(work: Promise<T>): Promise<T | MediaProblem> {
  try {
    return await work;
  } catch (e) {
    if (isDamaged(e)) return damaged;
    throw e;
  }
}
