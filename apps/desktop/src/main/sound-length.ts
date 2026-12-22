/**
 * How long a sound plays, and whether its claims are safe to act on. Not with mediabunny, which
 * plays it later: it makes an object for each sample a file claims to have, without a pause, so a
 * file of 150 KB held the app for a minute. Here a claimed count is only multiplied, and never
 * believed past what the file's size can hold. Import asks this first, and so does main before it
 * hands a page any piece of a sound (`sound-files.ts`). Tests hold the answers to mediabunny's.
 */
import { READABLE_SOUNDS, type ReadableSound } from "../shared/readable-sounds.js";
import { Damaged, type Header, PIECE } from "./header-reader.js";

export interface SoundLength {
  /** More than 0. */
  seconds: number;
  /** For a WAV that is cut off: the seconds it should have. */
  claims?: number;
  /** The places in an MP3, from one byte up to another, that are no part of its sound: tags,
      damage, frames of another kind. The seconds are those of the rest. */
  gaps?: [from: number, to: number][];
}
/** "codec": coded in a way Kinetic can't play; "video": it has a picture track; null: not this kind
    of file. */
type Length = SoundLength | "codec" | "video" | null;

/** Pieces read for a sound: many hours in fragments of a few seconds. */
const MOST_PIECES = 16_384;
/** Places in an MP3 where its frames break off, each searched for the next: a tag every 10 s for
    14 hours, or damage. */
const MOST_BREAKS = 5_000;
/** Samples that all fragments of an M4A may claim together: 12 hours of AAC at 48 kHz. The library
    makes an object for each of them when it looks for a place it doesn't find. */
const MOST_IN_FRAGMENTS = 2 ** 21;

async function wav(h: Header): Promise<Length> {
  if (h.size < 12) return null;
  const head = Buffer.from(await h.bytes(0, 12));
  const kind = head.toString("latin1", 0, 4);
  if ((kind !== "RIFF" && kind !== "RF64") || head.toString("latin1", 8, 12) !== "WAVE")
    return null;
  // a recorder that was cut off, or that streams, leaves its sizes empty: then the file's end counts
  const open = (n: number) => n === 0 || n === 0xffffffff;
  const all = head.readUInt32LE(4);
  let end = open(all) ? h.size : Math.min(all + 8, h.size);
  let unfinished = open(all);
  let wide = 0;
  let rate = 0;
  let block = 0;
  for (let at = 12; at + 8 <= end; ) {
    const chunk = await h.bytes(at, 8);
    const type = chunk.toString("latin1", 0, 4);
    const size = chunk.readUInt32LE(4);
    at += 8;
    if (type === "ds64" && kind === "RF64") {
      const sizes = await h.bytes(at, 16);
      const whole = Number(sizes.readBigUInt64LE(0));
      unfinished = whole === 0;
      end = unfinished ? h.size : Math.min(whole + 8, h.size);
      wide = Number(sizes.readBigUInt64LE(8));
    } else if (type === "fmt ") {
      if (size < 16) throw new Damaged();
      const f = await h.bytes(at, Math.min(size, 26));
      const [channels, bits] = [f.readUInt16LE(2), f.readUInt16LE(14)];
      // 0xfffe: the real format stands in the longer header
      const format = f.readUInt16LE(0) === 0xfffe && f.length >= 26 ? f[24] : f.readUInt16LE(0);
      const playable =
        (format === 1 && [8, 16, 24, 32].includes(bits)) ||
        (format === 3 && [32, 64].includes(bits)) ||
        ((format === 6 || format === 7) && bits === 8);
      if (!playable) return "codec";
      rate = f.readUInt32LE(4);
      block = (channels * bits) / 8;
      if (rate === 0 || block === 0) throw new Damaged();
    } else if (type === "data") {
      if (block === 0) throw new Damaged();
      // a finished file may say 0 and mean it
      const unsaid = !wide && open(size) && (size !== 0 || unfinished);
      const said = unsaid ? end - at : wide || size;
      const last = (bytes: number) => Math.floor(bytes / block) / rate;
      return said > end - at
        ? { seconds: last(end - at), claims: last(said) }
        : { seconds: last(said) };
    }
    at += size + (size & 1);
  }
  throw new Damaged();
}

/** Layer III, by the version's two bits: samples each second (the first of three rates), and in
    one frame. */
const MP3_VERSIONS: Record<number, [rate: number, samples: number]> = {
  0: [11025, 576],
  2: [22050, 576],
  3: [44100, 1152],
};
const MP3_RATES = [1, 48000 / 44100, 32000 / 44100];
const KBITS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBITS_LOW = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function mp3Frame(b: Buffer, at = 0) {
  if (b[at] !== 0xff || at + 4 > b.length) return null;
  const [second = 0, third = 0, fourth = 0] = [b[at + 1], b[at + 2], b[at + 3]];
  if ((second & 0xe6) !== 0xe2) return null;
  const id = (second >> 3) & 3;
  const version = MP3_VERSIONS[id];
  const step = MP3_RATES[(third >> 2) & 3];
  const kbits = (id === 3 ? KBITS : KBITS_LOW)[third >> 4];
  if (!version || !step || !kbits) return null;
  const rate = Math.round(version[0] * step);
  const mono = fourth >> 6 === 3;
  return {
    rate,
    samples: version[1],
    size: Math.floor((version[1] * kbits * 125) / rate) + ((third >> 1) & 1),
    // where an encoder writes its facts: behind the first frame's own, which vary in size
    info: id === 3 ? (mono ? 21 : 36) : mono ? 13 : 21,
    /** The same for every frame of one sound. */
    stream: id * 8 + ((third >> 2) & 3) * 2 + (mono ? 1 : 0),
  };
}

/** The first frame from `at` on, behind tags and up to `reach` bytes of something else. `stream`:
    only one of that sound. */
async function nextMp3Frame(h: Header, at: number, reach: number, stream?: number) {
  while (at + 10 <= h.size) {
    const tag = await h.bytes(at, 10);
    const size = tag.readUInt32BE(6);
    if (tag.toString("latin1", 0, 3) !== "ID3" || (size & 0x80808080) !== 0) break;
    // seven bits of each byte count
    at += 10 + [6, 7, 8, 9].reduce((n, i) => n * 128 + (tag[i] ?? 0), 0);
  }
  const end = Math.min(at + reach, h.size);
  while (at + 4 <= end) {
    const near = Buffer.from(await h.bytes(at, Math.min(PIECE, end - at)));
    for (let i = 0; i + 4 <= near.length; i++) {
      const frame = mp3Frame(near, i);
      if (!frame || (stream !== undefined && frame.stream !== stream)) continue;
      // two bytes that look like a frame are common in any file: the next one must follow
      const next = at + i + frame.size;
      if (next === h.size) return { at: at + i, frame };
      if (next + 4 > h.size) continue;
      const after = await h.bytes(next, 4);
      if (mp3Frame(after)?.stream === frame.stream || after.toString("latin1", 0, 3) === "TAG")
        return { at: at + i, frame };
    }
    at += near.length - 3;
  }
  return null;
}

/** An encoder's facts in place of sound: LAME's (for a varying or a constant bit rate), Fraunhofer's. */
const [XING, INFO, VBRI] = [0x58696e67, 0x496e666f, 0x56425249];

/**
 * An MP3 has its length nowhere for certain: a count may be missing, 0 or wrong, and a bit rate
 * may vary. So this goes from frame to frame as a player does, through the whole file, which an
 * import reads anyway to copy it. The reading is bounded by the file's size, and one with more than
 * `MOST_BREAKS` is refused.
 */
async function mp3(h: Header): Promise<Length> {
  const first = await nextMp3Frame(h, 0, 4096);
  if (!first) {
    if (h.size >= 3 && (await h.bytes(0, 3)).toString("latin1") === "ID3") throw new Damaged();
    return null;
  }
  h.mostPieces += 3 * Math.ceil(h.size / PIECE);
  const { rate, samples, stream } = first.frame;
  const facts = Buffer.from(await h.bytes(first.at, Math.min(first.frame.size, h.size - first.at)));
  const leadIn = encoderLeadIn(facts, first.frame.info);
  let at = first.at;
  let frames = 0;
  const gaps: [number, number][] = [];
  while (at + 4 <= h.size) {
    // a byte early, for the frame before being a byte short
    const from = Math.max(first.at, at - 1);
    const piece = await h.bytes(from, Math.min(PIECE, h.size - from));
    const end = from + piece.length;
    const word = (i: number) => (i + 4 <= piece.length ? piece.readUInt32BE(i) : 0);
    let lost = false;
    // the facts stand in a frame's first 40 bytes
    while (!lost && at + 4 <= end && (at + 40 <= end || end === h.size)) {
      let frame = mp3Frame(piece, at - from);
      // some encoders make frames a byte short
      if (frame?.stream !== stream && at > from) {
        frame = mp3Frame(piece, at - from - 1);
        if (frame?.stream === stream) at--;
      }
      if (frame?.stream !== stream) {
        lost = true;
        break;
      }
      const [xing, vbri] = [word(at - from + frame.info), word(at - from + 36)];
      const sound = xing !== XING && xing !== INFO && vbri !== VBRI;
      at += frame.size;
      if (sound && at <= h.size) frames++;
    }
    if (!lost) continue;
    // something else: a tag, the start of another file, damage; what follows it plays, however far
    const next = await nextMp3Frame(h, at, h.size, stream);
    gaps.push([at, next?.at ?? h.size]);
    if (gaps.length > MOST_BREAKS) throw new Damaged();
    if (!next) break;
    at = next.at;
  }
  return { seconds: (frames * samples - leadIn) / rate, ...(gaps.length > 0 ? { gaps } : {}) };
}

/** The samples of lead-in that LAME's kind of header gives. Its count of frames isn't believed. */
function encoderLeadIn(b: Buffer, at: number): number {
  const word = b.length >= at + 12 ? b.readUInt32BE(at) : 0;
  if (word !== XING && word !== INFO) return 0;
  const flags = b.readUInt32BE(at + 4);
  // a count, a size, a table and a quality stand before the encoder's name, each if its flag is set
  const lame = at + 8 + [4, 4, 100, 4].reduce((n, size, i) => n + (flags & (1 << i) ? size : 0), 0);
  const named = /^(LAME|Lavf|Lavc)/.test(b.toString("latin1", lame, lame + 4));
  // what every decoder adds itself, and what the encoder says it added
  return named && lame + 24 <= b.length ? 529 + (b.readUInt16BE(lame + 21) >> 4) : 0;
}

interface Box {
  type: string;
  /** Where its content starts, and where it ends. */
  at: number;
  end: number;
}

/** The boxes between two places of an MP4, each further on than the last. `needed`: one that makes no
    sense is just the end, unless it is of these types. */
async function* boxes(
  h: Header,
  { at, end }: Omit<Box, "type">,
  needed?: string[],
): AsyncGenerator<Box> {
  while (at + 8 <= end) {
    const head = await h.bytes(at, 8);
    const type = head.toString("latin1", 4, 8);
    let size = head.readUInt32BE(0);
    let start = at + 8;
    if (size === 1 && start + 8 <= end) {
      size = Number((await h.bytes(start, 8)).readBigUInt64BE(0));
      start += 8;
    }
    // 0: to the end
    const next = size === 0 ? end : at + size;
    if (next < start || next > end) {
      if (needed && !needed.includes(type)) return;
      throw new Damaged();
    }
    yield { type, at: start, end: next };
    at = next;
  }
}

/** The boxes of one type in `box`, or those of the type `child` in them. */
async function* inside(h: Header, box: Box, type: string, child?: string): AsyncGenerator<Box> {
  for await (const b of boxes(h, box)) {
    if (b.type !== type) continue;
    if (child === undefined) yield b;
    else for await (const c of boxes(h, b)) if (c.type === child) yield c;
  }
}

/** Boxes the library looks inside, wherever they stand. */
const HOLDERS = "trak mdia minf dinf stbl edts sinf schi wave mvex mfra traf udta meta".split(" ");

/** All boxes of one type in `box`, however deep: where the library finds them, too. */
async function* deep(
  h: Header,
  box: Omit<Box, "type">,
  type: string,
  depth = 0,
): AsyncGenerator<Box> {
  if (depth > 8) throw new Damaged();
  for await (const b of boxes(h, box, [...HOLDERS, type])) {
    if (b.type === type) yield b;
    if (!HOLDERS.includes(b.type)) continue;
    // in most files it starts with a version
    const plain = b.type !== "meta" || (await h.bytes(b.at, 4)).readUInt32BE(0) !== 0;
    yield* deep(h, plain ? b : { ...b, at: b.at + 4 }, type, depth + 1);
  }
}

/** The places where the index at the end of an M4A in fragments says they start. */
async function* indexed(h: Header): AsyncGenerator<number> {
  const at = h.size - (await h.bytes(h.size - 4, 4)).readUInt32BE(0);
  if (at < 0 || at + 8 > h.size || (await h.bytes(at + 4, 4)).toString("latin1") !== "mfra") return;
  for await (const t of deep(h, { at, end: h.size }, "tfra")) {
    const head = Buffer.from(await h.bytes(t.at, 16));
    const time = head[0] === 1 ? 8 : 4;
    const lengths = head.readUInt32BE(8);
    // a time and a place, then three numbers of one to four bytes
    const row = 2 * time + 3 + ((lengths >> 4) & 3) + ((lengths >> 2) & 3) + (lengths & 3);
    const from = t.at + 16;
    const count = head.readUInt32BE(12);
    if (from + count * row > t.end) throw new Damaged();
    for (let i = 0; i < count; i++) {
      const place = await h.bytes(from + i * row + time, time);
      yield time === 8 ? Number(place.readBigUInt64BE(0)) : place.readUInt32BE(0);
    }
  }
}

/** Counts what all fragments claim, also those of other tracks and those only the index leads to,
    and refuses more than the file has bytes: each sample has one at least. */
async function boundFragments(h: Header): Promise<void> {
  const most = Math.min(h.size, MOST_IN_FRAGMENTS);
  const seen = new Set<number>();
  let claimed = 0;
  const follow = async (from: number) => {
    for await (const top of boxes(h, { at: from, end: h.size }, [])) {
      if (seen.has(top.at)) return;
      seen.add(top.at);
      if (top.type !== "moof") continue;
      for await (const run of deep(h, top, "trun")) {
        claimed += (await h.bytes(run.at + 4, 4)).readUInt32BE(0);
        if (claimed > most) throw new Damaged();
      }
    }
  };
  await follow(0);
  for await (const place of indexed(h)) await follow(place);
}

/** How many samples a track's table of sizes (`stsz`, or `stz2` with sizes of 4 to 16 bits) has: no
    more than the table, or for one size the file, has room for. */
async function sampleCount(h: Header, b: Box): Promise<number> {
  const head = await h.bytes(b.at, 12);
  const [size, count] = [head.readUInt32BE(4), head.readUInt32BE(8)];
  const room = (b.end - b.at - 12) * 8;
  if (b.type === "stz2") return Math.min(count, Math.floor(room / Math.max(size & 255, 4)));
  return Math.min(count, size === 0 ? room / 32 : Math.floor(h.size / size));
}

/** How long a track's samples last together, by its tables. Its header says so too, and may lie. */
async function tableLength(h: Header, stbl: Box): Promise<number> {
  let left = 0;
  let lengths: Box | undefined;
  for await (const b of boxes(h, stbl)) {
    if (b.type === "stsz" || b.type === "stz2") left = await sampleCount(h, b);
    if (b.type === "stts") lengths = b;
  }
  let total = 0;
  // runs of samples of one length: how many, and the length
  for (let at = (lengths?.at ?? 0) + 8; lengths && left > 0 && at + 8 <= lengths.end; at += 8) {
    const run = await h.bytes(at, 8);
    const count = Math.min(run.readUInt32BE(0), left);
    total += count * run.readUInt32BE(4);
    left -= count;
  }
  return total;
}

/** Whether a track's first kind of sample is a sound that Chromium plays. */
async function playable(h: Header, stsd: Box): Promise<boolean> {
  const b = await h.bytes(stsd.at, Math.min(stsd.end - stsd.at, 4096));
  const entry = b.toString("latin1", 12, 16);
  if ([".mp3", "Opus", "fLaC"].includes(entry)) return true;
  const esds = b.indexOf("esds");
  if (entry !== "mp4a" || esds < 0) return false;
  // descriptions, each a kind, a length of up to four bytes, and its content
  let at = esds + 8;
  const open = (kind: number) => {
    if (b.readUInt8(at++) !== kind) throw new Damaged();
    for (let n = 0; n < 4 && b.readUInt8(at++) & 0x80; n++);
  };
  open(3);
  const flags = b.readUInt8(at + 2);
  at += 3;
  if (flags & 0x80) at += 2;
  if (flags & 0x40) at += 1 + b.readUInt8(at);
  if (flags & 0x20) at += 2;
  open(4);
  // AAC (MPEG-4, MPEG-2) and MP3 (MPEG-2, MPEG-1)
  return [0x40, 0x67, 0x69, 0x6b].includes(b.readUInt8(at));
}

interface Track {
  id: number;
  scale: number;
  /** In units of `scale`. */
  length: number;
  /** What an edit list leaves out at the start (an encoder's lead-in), or adds, in seconds. */
  shift: number;
  playable: boolean;
}

/** A sound track's facts; "video" for a picture track, null for any other. */
async function trackOf(h: Header, trak: Box, movieScale: number): Promise<Track | "video" | null> {
  const track: Track = { id: 0, scale: 0, length: 0, shift: 0, playable: false };
  let kind = "";
  let edits: Box | undefined;
  for await (const b of boxes(h, trak)) {
    if (b.type === "tkhd") {
      const wide = (await h.bytes(b.at, 1))[0] === 1;
      track.id = (await h.bytes(b.at + (wide ? 20 : 12), 4)).readUInt32BE(0);
    } else if (b.type === "edts") {
      for await (const e of inside(h, b, "elst")) edits = e;
    } else if (b.type === "mdia") {
      for await (const m of boxes(h, b)) {
        if (m.type === "hdlr") kind = (await h.bytes(m.at + 8, 4)).toString("latin1");
        if (m.type === "mdhd") {
          const wide = (await h.bytes(m.at, 1))[0] === 1;
          track.scale = (await h.bytes(m.at + (wide ? 20 : 12), 4)).readUInt32BE(0);
        }
        if (m.type === "minf")
          for await (const stbl of inside(h, m, "stbl")) {
            for await (const s of inside(h, stbl, "stsd")) track.playable = await playable(h, s);
            track.length = await tableLength(h, stbl);
          }
      }
    }
  }
  if (kind === "vide") return "video";
  if (kind !== "soun") return null;
  if (track.scale === 0) throw new Damaged();
  if (edits) {
    const e = Buffer.from(await h.bytes(edits.at, Math.min(edits.end - edits.at, 4096)));
    const wide = e[0] === 1;
    const step = wide ? 20 : 12;
    // empty edits first wait, then one says where the sound starts
    for (
      let n = Math.min(e.readUInt32BE(4), (e.length - 8) / step), at = 8;
      n >= 1;
      n--, at += step
    ) {
      const start = wide ? Number(e.readBigInt64BE(at + 8)) : e.readInt32BE(at + 4);
      if (start !== -1) {
        track.shift -= start / track.scale;
        break;
      }
      const wait = wide ? Number(e.readBigUInt64BE(at)) : e.readUInt32BE(at);
      if (movieScale > 0) track.shift += wait / movieScale;
    }
  }
  return track;
}

/** The lead-in in samples that Apple's encoders note beside the title instead of in an edit list.
    shortcut: counted at the track's own rate, so HE-AAC, coded at half its rate, comes out up to 0.1 s
    short; its decoder settings would tell. */
async function appleLeadIn(h: Header, udta: Box): Promise<number> {
  try {
    for await (const meta of inside(h, udta, "meta")) {
      // it starts with a version, unlike other boxes that hold boxes, but not in QuickTime's way
      const plain = (await h.bytes(meta.at + 4, 4)).toString("latin1") === "hdlr";
      const items = inside(h, { ...meta, at: meta.at + (plain ? 0 : 4) }, "ilst", "----");
      for await (const item of items) {
        const b = await h.bytes(item.at, Math.min(item.end - item.at, 512));
        const note = /iTunSMPB.{4}data.{8} [0-9A-F]{8} ([0-9A-F]{8}) /s.exec(b.toString("latin1"));
        if (note?.[1]) return Number.parseInt(note[1], 16);
      }
    }
  } catch (e) {
    // titles and pictures: the sound plays without them
    if (!(e instanceof Damaged)) throw e;
  }
  return 0;
}

/** Where a fragment of the track ends, given where the last one did. */
async function fragmentEnd(h: Header, traf: Box, track: Track, usual: number, last: number) {
  let each = usual;
  let time = last;
  for await (const b of boxes(h, traf)) {
    if (b.type === "tfhd") {
      const head = await h.bytes(b.at, 8);
      const flags = head.readUInt32BE(0) & 0xffffff;
      if (head.readUInt32BE(4) !== track.id) return last;
      const at = b.at + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
      if (flags & 8) each = (await h.bytes(at, 4)).readUInt32BE(0);
      if (flags & 0x10000) each = 0;
    } else if (b.type === "tfdt") {
      const wide = (await h.bytes(b.at, 1))[0] === 1;
      const t = await h.bytes(b.at + 4, wide ? 8 : 4);
      time = wide ? Number(t.readBigUInt64BE(0)) : t.readUInt32BE(0);
    } else if (b.type === "trun") {
      const head = await h.bytes(b.at, 8);
      const flags = head.readUInt32BE(0) & 0xffffff;
      const count = head.readUInt32BE(4);
      if (!(flags & 0x100)) {
        time += count * each;
        continue;
      }
      const row = [0x100, 0x200, 0x400, 0x800].reduce((n, f) => n + (flags & f ? 4 : 0), 0);
      const from = b.at + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
      if (from + count * row > b.end) throw new Damaged();
      for (let done = 0; done < count; ) {
        const some = Math.min(1024, count - done);
        const rows = await h.bytes(from + done * row, some * row);
        for (let i = 0; i < some; i++) time += rows.readUInt32BE(i * row);
        done += some;
      }
    }
  }
  return time;
}

async function m4a(h: Header): Promise<Length> {
  const brand = h.size < 12 ? "" : (await h.bytes(4, 8)).toString("latin1");
  if (!brand.startsWith("ftyp")) return null;
  // a picture track in it is its cover
  const audioOnly = brand === "ftypM4A " || brand === "ftypM4B ";
  let track: Track | undefined;
  /** What a sample lasts in the fragments of each track, unless they say. */
  const usual = new Map<number, number>();
  let end = 0;
  let leadIn = 0;
  // what else stands at its end doesn't matter
  for await (const top of boxes(h, { at: 0, end: h.size }, ["moov", "moof", "mdat"])) {
    if (top.type === "moov") {
      // an index of fragments has no place here, but the library would follow it
      for await (const _ of deep(h, top, "tfra")) throw new Damaged();
      for await (const s of deep(h, top, "stsd"))
        if (s.end - s.at > PIECE || (await h.bytes(s.at, s.end - s.at)).includes("tfra"))
          throw new Damaged();
      let movieScale = 0;
      for await (const b of boxes(h, top)) {
        if (b.type === "mvhd") {
          const wide = (await h.bytes(b.at, 1))[0] === 1;
          movieScale = (await h.bytes(b.at + (wide ? 20 : 12), 4)).readUInt32BE(0);
        } else if (b.type === "trak") {
          const found = await trackOf(h, b, movieScale);
          if (found === "video" && !audioOnly) return "video";
          if (found && found !== "video" && !track?.playable) track = found;
        } else if (b.type === "udta") {
          leadIn = await appleLeadIn(h, b);
        } else if (b.type === "mvex") {
          for await (const t of inside(h, b, "trex")) {
            const d = await h.bytes(t.at, 16);
            usual.set(d.readUInt32BE(4), d.readUInt32BE(12));
          }
        }
      }
      end = track?.length ?? 0;
      if (track) await boundFragments(h);
    } else if (top.type === "moof" && track) {
      for await (const t of inside(h, top, "traf"))
        end = Math.max(end, await fragmentEnd(h, t, track, usual.get(track.id) ?? 0, end));
    }
  }
  if (!track) throw new Damaged();
  if (!track.playable) return "codec";
  return { seconds: end / track.scale + (track.shift || -leadIn / track.scale) };
}

const READERS: Record<ReadableSound, (h: Header) => Promise<Length>> = {
  WAV: wav,
  MP3: mp3,
  M4A: m4a,
};

/** The length of a sound that is one of `READABLE_SOUNDS`. An M4A can still lie: it says itself how
    long each sample lasts, so one of a few KB may claim millions of seconds. Whoever places a clip
    by this length must cap it (a project has no longest length to cap it by here). */
export async function soundLength(h: Header): Promise<Length> {
  h.mostPieces = MOST_PIECES;
  for (const name of READABLE_SOUNDS) {
    const length = await READERS[name](h);
    if (length === null) continue;
    if (typeof length === "object" && !(length.seconds > 0 && Number.isFinite(length.seconds)))
      throw new Damaged();
    return length;
  }
  return null;
}
