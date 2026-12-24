/**
 * How long a sound plays, and what the reader has to know to play the same (its kind, its track).
 * Not with mediabunny, which plays it later in a worker: it makes an object for each sample a file
 * claims to have, without a pause, so a file of 150 KB held the app for a minute. Here a claimed
 * count is only multiplied, and never believed past what the file's size can hold. Import asks
 * this first, and so does main before it hands a page any piece of a sound (`sound-files.ts`).
 * It also refuses what would fill the memory there (a worker shares the page's): in an M4A, boxes
 * that stand where they don't belong, twice, or claim more than they hold.
 * Tests hold the answers to mediabunny's.
 */
import {
  READABLE_SOUNDS,
  type ReadableSound,
  withinSoundLimits,
} from "../shared/readable-sounds.js";
import { Damaged, type Header, PIECE } from "./header-reader.js";

export interface SoundLength {
  /** More than 0. */
  seconds: number;
  /** For a WAV that is cut off: the seconds it should have. */
  claims?: number;
  /** The places, from one byte up to another, that are no part of its sound, so no page gets them:
      in an MP3 tags, damage and frames of another kind; in a WAV all but its format and its sound.
      The seconds are those of the rest. */
  gaps?: [from: number, to: number][];
  /** For an M4A: which of its sound tracks this is, from 0. */
  track?: number;
  /** For an M4A: its edit list says where in the track the sound starts. Then Apple's note of the
      lead-in doesn't count. */
  edited?: true;
  /** For an M4A: the lead-in by Apple's note that `seconds` is without, in seconds. */
  noted?: number;
}
/** "codec": coded in a way Kinetic can't play; "limits": outside `SOUND_LIMITS`; "changes": its rate
    or channels change partway; "video": it has a picture track; null: not this kind of file. */
type Refused = "codec" | "limits" | "changes" | "video" | null;
type Length = SoundLength | Refused;
type Gaps = NonNullable<SoundLength["gaps"]>;

/** Pieces read for a sound: many hours in fragments of a few seconds. */
const MOST_PIECES = 16_384;
/** Places in a file that aren't sound. In an MP3 each is searched for the next frame: a tag every
    10 s for 14 hours, or damage. */
const MOST_BREAKS = 5_000;
/** Frames in a row that make another kind of sound: in anything else they are as good as impossible. */
const OTHER_SOUND = 3;

async function wav(h: Header): Promise<Length> {
  if (h.size < 12) return null;
  const head = Buffer.from(await h.bytes(0, 12));
  const kind = head.toString("latin1", 0, 4);
  if ((kind !== "RIFF" && kind !== "RF64") || head.toString("latin1", 8, 12) !== "WAVE")
    return null;
  // a recorder that was cut off, or that streams, leaves its sizes empty: then the file's end counts
  const all = head.readUInt32LE(4);
  let unfinished = all === 0;
  let end = unfinished || all === 0xffffffff ? h.size : Math.min(all + 8, h.size);
  let wide = 0;
  let rate = 0;
  let block = 0;
  // the library makes 32 bytes of each letter of a note, and takes the last sound of several
  const gaps: Gaps = [];
  const leaveOut = (from: number, to: number) => {
    const last = gaps.at(-1);
    if (last?.[1] === from) last[1] = to;
    else if (from < to && gaps.push([from, to]) > MOST_BREAKS) throw new Damaged();
  };
  for (let at = 12; at + 8 <= end; ) {
    const chunk = await h.bytes(at, 8);
    const type = chunk.toString("latin1", 0, 4);
    const size = chunk.readUInt32LE(4);
    at += 8;
    if ((type === "ds64" || type === "fmt ") && size > PIECE) throw new Damaged();
    if (kind === "RF64" && at === 20 && type !== "ds64") throw new Damaged();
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
      // 0xfffe: the real format stands in the longer header, which says that it has 22 bytes more
      const long = f.readUInt16LE(0) === 0xfffe && size >= 40 && f.readUInt16LE(16) >= 22;
      const format = f.readUInt16LE(long ? 24 : 0);
      const playable =
        (format === 1 && [8, 16, 24, 32].includes(bits)) ||
        (format === 3 && [32, 64].includes(bits)) ||
        ((format === 6 || format === 7) && bits === 8);
      if (!playable) return "codec";
      rate = f.readUInt32LE(4);
      block = (channels * bits) / 8;
      if (rate === 0 || block === 0) throw new Damaged();
      if (!withinSoundLimits(rate, channels)) return "limits";
    } else if (type === "data") {
      if (block === 0) throw new Damaged();
      const told = kind === "RF64" ? wide : size;
      // a finished file may say 0 and mean it; one that streams gives both sizes the other way
      const unsaid = (unfinished && told === 0) || (kind === "RIFF" && size === 0xffffffff);
      const said = unsaid ? end - at : told;
      const last = (bytes: number) => Math.floor(bytes / block) / rate;
      leaveOut(Math.min(at + said, end), h.size);
      return {
        seconds: last(Math.min(said, end - at)),
        ...(said > end - at ? { claims: last(said) } : {}),
        ...(gaps.length > 0 ? { gaps } : {}),
      };
    } else leaveOut(at - 8, Math.min(at + size + (size & 1), h.size));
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

/** Whether `OTHER_SOUND` frames of one sound stand in a row, the first of them at `at`. */
async function goesOn(h: Header, at: number, first: NonNullable<ReturnType<typeof mp3Frame>>) {
  let frame: ReturnType<typeof mp3Frame> = first;
  for (let n = 1; n < OTHER_SOUND; n++) {
    at += frame.size;
    if (at + 4 > h.size) return false;
    frame = mp3Frame(await h.bytes(at, 4));
    if (frame?.stream !== first.stream) return false;
  }
  return true;
}

/** The first frame from `at` on, behind tags and up to `reach` bytes of something else. `stream`:
    only one of that sound; "changes" when another sound comes first. */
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
      if (!frame) continue;
      if (stream !== undefined && frame.stream !== stream) {
        if (await goesOn(h, at + i, frame)) return "changes";
        continue;
      }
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
  if (!first || first === "changes") {
    if (h.size >= 3 && (await h.bytes(0, 3)).toString("latin1") === "ID3") throw new Damaged();
    return null;
  }
  h.mostPieces += 3 * Math.ceil(h.size / PIECE);
  const { rate, samples, stream } = first.frame;
  const facts = Buffer.from(await h.bytes(first.at, Math.min(first.frame.size, h.size - first.at)));
  const leadIn = encoderLeadIn(facts, first.frame.info);
  let at = first.at;
  let frames = 0;
  const gaps: Gaps = [];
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
    // the reader has one rate and one number of channels for a sound, and so has its decoder
    if (next === "changes") return next;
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

/** The type of the whole file, as a box. */
const FILE = "";
interface Box {
  type: string;
  /** Where its content starts, and where it ends. */
  at: number;
  end: number;
}

/** The most the library may load in one go to find its way: a day of 96 kHz has 35 MB. Its worker
    stops at 64 MB, with all it read before. */
const MOST_INDEX = 48 * 1024 * 1024;
/** Rows of a table that the library makes an object of, each about 60 bytes: 17 hours
    of 48 kHz whose packets each have a length of their own. */
const MOST_ROWS = 3_000_000;
/** Samples with a size of their own: two days of 48 kHz. */
const MOST_SAMPLES = 2 ** 23;
/** Bytes of text in the notes of an M4A. The library splits some of it into words. */
const MOST_TEXT = 8 * 1024 * 1024;

/** The tables of a track's samples: where each counts its rows, and the bits of a row. */
const TABLES: Record<string, [at: number, bits: number]> = {
  stts: [4, 64],
  ctts: [4, 64],
  stsc: [4, 96],
  stss: [4, 32],
  stco: [4, 32],
  co64: [4, 64],
  // these two say themselves what a row has
  stsz: [8, 32],
  stz2: [8, 0],
};
/** What the library goes into or counts rows in, and what each may stand in. It follows them
    anywhere, so one in another place would be a table that nobody here has looked at. */
const HOMES: Record<string, string[]> = {
  moof: [],
  mfra: [],
  // only in a description of samples, which is searched, not gone through
  sinf: [],
  schi: [],
  wave: [],
  trak: ["moov"],
  mvex: ["moov"],
  mdia: ["trak"],
  edts: ["trak"],
  minf: ["mdia"],
  dinf: ["minf"],
  stbl: ["minf"],
  stsd: ["stbl"],
  ...Object.fromEntries(Object.keys(TABLES).map((type) => [type, ["stbl"]])),
  traf: ["moof"],
  tfra: ["mfra"],
  udta: ["moov", "trak", "mdia", "minf"],
  meta: ["moov", "udta", "trak", "mdia", "minf"],
};
/** Those that stand once in their parent, by what they are: two tables can be two ways to say one thing. */
const ONCE: Record<string, string> = {
  mdia: "mdia",
  minf: "minf",
  stbl: "stbl",
  stsd: "stsd",
  ...Object.fromEntries(Object.keys(TABLES).map((type) => [type, type])),
  co64: "stco",
  stz2: "stsz",
};

/** The boxes in another one of an MP4, each further on than the last. One that makes no sense is just
    the end, unless it is `needed`: usually what has a home. */
async function* boxes(
  h: Header,
  { type: parent, at, end }: Box,
  needed = (type: string) => type in HOMES,
): AsyncGenerator<Box> {
  const seen = new Set<string>();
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
      if (!needed(type)) return;
      throw new Damaged();
    }
    // what stands in the file itself, the library takes only where it looks for it
    if (parent !== FILE && HOMES[type]?.includes(parent) === false) throw new Damaged();
    const once = ONCE[type];
    if (once) {
      if (seen.has(once)) throw new Damaged();
      seen.add(once);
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

/** Throws unless a box has the rows it claims, each of `bits`, from `at` on. */
function checkRows(b: Box, at: number, count: number, bits: number, most: number): void {
  if (count > most || at + (count * bits) / 8 > b.end) throw new Damaged();
}

/** How many rows a table of samples has. For the table of sizes (`stsz`, or `stz2` with sizes of 4 to
    16 bits) those are the samples; if all have one size, no more than the file has room for. */
async function rowsOf(h: Header, b: Box, [at, bits]: [number, number]): Promise<number> {
  const head = await h.bytes(b.at, at + 4);
  const count = head.readUInt32BE(at);
  const size = head.readUInt32BE(4);
  if (b.type === "stsz" && size > 0) return Math.min(count, Math.floor(h.size / size));
  // each sample has a byte at least, and each piece of a sound a sample
  const most = Math.min(bits > 32 && b.type !== "co64" ? MOST_ROWS : MOST_SAMPLES, h.size);
  checkRows(b, b.at + at + 4, count, bits || Math.max(size & 255, 4), most);
  return count;
}

/** How long a track's samples last together, by its tables. Its header says so too, and may lie. */
async function tableLength(h: Header, stbl: Box): Promise<number> {
  let left = 0;
  let lengths: Box | undefined;
  for await (const b of boxes(h, stbl)) {
    const table = TABLES[b.type];
    const rows = table ? await rowsOf(h, b, table) : 0;
    if (b.type === "stsz" || b.type === "stz2") left = rows;
    if (b.type === "stts") lengths = b;
  }
  let total = 0;
  // runs of samples of one length: how many, and the length
  for (let at = (lengths?.at ?? 0) + 8; lengths && left > 0 && at + 8 <= lengths.end; ) {
    const runs = await h.bytes(at, Math.min(1024, Math.floor((lengths.end - at) / 8)) * 8);
    for (let i = 0; i < runs.length && left > 0; i += 8) {
      const count = Math.min(runs.readUInt32BE(i), left);
      total += count * runs.readUInt32BE(i + 4);
      left -= count;
    }
    at += runs.length;
  }
  return total;
}

/** Whether a track's first kind of sample is a sound that Chromium plays and the mix takes. Null: it
    names none. */
async function playable(h: Header, stsd: Box): Promise<Track["playable"]> {
  if (stsd.end - stsd.at > PIECE) throw new Damaged();
  let kinds = Buffer.from(await h.bytes(stsd.at, 8)).readUInt32BE(4);
  const none = kinds === 0;
  for await (const _ of boxes(h, { ...stsd, at: stsd.at + 8 })) kinds--;
  const b = await h.bytes(stsd.at, stsd.end - stsd.at);
  // The library goes on past the last of too many, and into any box inside a description. These
  // would give it tables; none belongs there, whatever the kind of sound.
  if (kinds > 0 || ["stbl", "moof", "mfra", "mvex"].some((type) => b.includes(type)))
    throw new Damaged();
  if (none) return null;
  // it is locked
  if (b.includes("sinf")) return "codec";
  const entry = b.toString("latin1", 12, 16);
  if ([".mp3", "Opus", "fLaC"].includes(entry)) return "yes";
  const esds = b.indexOf("esds");
  if (entry !== "mp4a" || esds < 0) return "codec";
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
  const coding = b.readUInt8(at);
  if (![0x40, 0x67, 0x69, 0x6b].includes(coding)) return "codec";
  // how AAC is coded: five bits for its kind (2: the plain one), four for its rate, where 12 is
  // 7,350 and 15 writes it out in the next 24
  if (coding !== 0x40 || b[at + 13] !== 5) return "yes";
  at += 13;
  open(5);
  const coded = Buffer.concat([b.subarray(at), Buffer.alloc(5)]).readUIntBE(0, 5);
  const field = Math.floor(coded / 2 ** 31) & 15;
  const rate = field === 12 ? 7350 : field === 15 ? Math.floor(coded / 2 ** 7) % 2 ** 24 : 48_000;
  return Math.floor(coded / 2 ** 35) === 2 && !withinSoundLimits(rate, 1) ? "limits" : "yes";
}

interface Track {
  /** Null: it has none. */
  id: number | null;
  scale: number;
  /** In units of `scale`. */
  length: number;
  /** What an edit list leaves out at the start (an encoder's lead-in), or adds, in seconds. */
  shift: number;
  /** It leaves some out, not only waits. */
  edited: boolean;
  /** Null: nothing says what its samples are, so the library passes over the track. */
  playable: "yes" | "codec" | "limits" | null;
  /** Players leave a track that isn't alone. */
  enabled: boolean;
  /** Those of its fragments so far. */
  samples: number;
}

/** A sound track's facts; "video" for a picture track, null for any other. */
async function trackOf(h: Header, trak: Box, movieScale: number): Promise<Track | "video" | null> {
  const track: Track = {
    id: null,
    scale: 0,
    length: 0,
    shift: 0,
    edited: false,
    playable: null,
    enabled: false,
    samples: 0,
  };
  let kind = "";
  let edits: Box | undefined;
  for await (const b of boxes(h, trak)) {
    if (b.type === "tkhd") {
      const flags = (await h.bytes(b.at, 4)).readUInt32BE(0);
      const wide = flags >>> 24 === 1;
      track.enabled = (flags & 1) === 1;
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
          for await (const b of boxes(h, m)) {
            // only to look at what is in it
            if (b.type === "dinf") for await (const _ of boxes(h, b));
            if (b.type !== "stbl") continue;
            for await (const s of inside(h, b, "stsd")) {
              const found = await playable(h, s);
              // the library needs to know by then that it is a sound
              if (kind === "soun") track.playable = found;
            }
            track.length = await tableLength(h, b);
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
        track.edited = start !== 0;
        break;
      }
      const wait = wide ? Number(e.readBigUInt64BE(at)) : e.readUInt32BE(at);
      if (movieScale > 0) track.shift += wait / movieScale;
    }
  }
  return track;
}

/** What was found in a movie's titles and pictures. */
interface Notes {
  /** The bytes of text they claim together. */
  text: number;
  /** The lead-in in samples that Apple's encoders note there instead of in an edit list.
      shortcut: counted at the track's own rate, so HE-AAC, coded at half its rate, comes out 70 ms
      too long at 44.1 kHz, with its decoder's delay; its decoder settings would tell. */
  leadIn: number;
}

function addText(notes: Notes, bytes: number): void {
  notes.text += bytes;
  if (notes.text > MOST_TEXT) throw new Damaged();
}

/** Goes through a movie's `udta`. The sound plays without the notes, so one that makes no sense is
    passed over; only what claims too much text isn't: many notes can claim the same bytes. */
async function readTitles(h: Header, box: Box, notes: Notes): Promise<void> {
  for await (const b of boxes(h, box)) {
    if (b.type === "meta") await readMeta(h, b, notes);
    else if (b.type.startsWith("\u00a9") && b.at + 2 <= b.end)
      addText(notes, (await h.bytes(b.at, 2)).readUInt16BE(0));
  }
}

/** The same for a `meta`, there or beside it. */
async function readMeta(h: Header, box: Box, notes: Notes): Promise<void> {
  if (box.end - box.at < 8) return;
  // it starts with a version, unlike other boxes that hold boxes, but not in QuickTime's way
  const plain = (await h.bytes(box.at, 4)).readUInt32BE(0) !== 0;
  for await (const b of boxes(h, { ...box, at: box.at + (plain ? 0 : 4) })) {
    if (b.type === "keys" && b.end - b.at >= 8) {
      addText(notes, b.end - b.at);
      checkRows(b, b.at + 8, (await h.bytes(b.at + 4, 4)).readUInt32BE(0), 64, MOST_ROWS);
    }
    if (b.type !== "ilst") continue;
    for await (const item of boxes(h, b)) {
      const size = item.end - item.at;
      const head = await h.bytes(item.at, Math.min(size, 512));
      if (item.type === "----") {
        addText(notes, size);
        const note = /iTunSMPB.{4}data.{8} [0-9A-F]{8} ([0-9A-F]{8}) /s.exec(
          head.toString("latin1"),
        );
        if (note?.[1]) notes.leadIn ||= Number.parseInt(note[1], 16);
      } else if (size >= 12 && head.toString("latin1", 4, 8) === "data") {
        const claims = head.readUInt32BE(0);
        // a size of 64 bits: none is that long. 1 and 2 are text, anything else a picture or numbers
        if (claims === 1 || [1, 2].includes(head.readUInt32BE(8)))
          addText(notes, claims === 1 ? Infinity : claims);
      }
    }
  }
}

/** The library finds a file's list of its fragments by its last four bytes, wherever they point. */
async function checkPlaces(h: Header): Promise<void> {
  const at = h.size - (await h.bytes(h.size - 4, 4)).readUInt32BE(0);
  if (at < 0 || at > h.size - 16) return;
  for await (const list of boxes(h, { type: FILE, at, end: h.size }, () => false)) {
    if (list.type !== "mfra") return;
    if (list.end - list.at > MOST_INDEX) throw new Damaged();
    let left = MOST_ROWS;
    for await (const b of boxes(h, list)) {
      if (b.type !== "tfra") continue;
      const head = await h.bytes(b.at, 16);
      const word = head.readUInt32BE(8);
      const count = head.readUInt32BE(12);
      const places = head[0] === 1 ? 16 : 8;
      // the numbers of a run, a fragment and a sample, each of one to four bytes
      const numbers = [0, 2, 4].reduce((n, shift) => n + ((word >> shift) & 3) + 1, 0);
      checkRows(b, b.at + 16, count, (places + numbers) * 8, left);
      left -= count;
    }
    return;
  }
}

/** Where a fragment of the track ends, given where the last one did. */
async function fragmentEnd(h: Header, traf: Box, track: Track, usual: number, last: number) {
  let each = usual;
  let time = last;
  let mine = true;
  for await (const b of boxes(h, traf)) {
    if (!mine) continue;
    if (b.type === "tfhd") {
      const head = await h.bytes(b.at, 8);
      const flags = head.readUInt32BE(0) & 0xffffff;
      mine = head.readUInt32BE(4) === track.id;
      if (!mine) continue;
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
      // each sample has a byte at least
      track.samples += count;
      if (track.samples > h.size) throw new Damaged();
      const row = [0x100, 0x200, 0x400, 0x800].reduce((n, f) => n + (flags & f ? 4 : 0), 0);
      const from = b.at + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
      checkRows(b, from, count, row * 8, h.size);
      if (!(flags & 0x100)) {
        time += count * each;
        continue;
      }
      for (let done = 0; done < count; ) {
        const some = Math.min(1024, count - done);
        const rows = await h.bytes(from + done * row, some * row);
        for (let i = 0; i < some; i++) time += rows.readUInt32BE(i * row);
        done += some;
      }
    }
  }
  return mine ? time : last;
}

async function m4a(h: Header): Promise<Length> {
  const brand = h.size < 12 ? "" : (await h.bytes(4, 8)).toString("latin1");
  if (!brand.startsWith("ftyp")) return null;
  // a picture track in it is its cover
  const audioOnly = brand === "ftypM4A " || brand === "ftypM4B ";
  const tracks: Track[] = [];
  let track: Track | undefined;
  /** What a sample lasts in the fragments of each track, unless they say. */
  const usual = new Map<number, number>();
  let end = 0;
  const notes: Notes = { text: 0, leadIn: 0 };
  let inPieces = false;
  // what else stands at its end doesn't matter
  const needed = (type: string) => ["moov", "moof", "mdat"].includes(type);
  for await (const top of boxes(h, { type: FILE, at: 0, end: h.size }, needed)) {
    if ((top.type === "moov" || top.type === "moof") && top.end - top.at > MOST_INDEX)
      throw new Damaged();
    if (top.type === "moov") {
      let movieScale = 0;
      for await (const b of boxes(h, top)) {
        if (b.type === "mvhd") {
          const wide = (await h.bytes(b.at, 1))[0] === 1;
          movieScale = (await h.bytes(b.at + (wide ? 20 : 12), 4)).readUInt32BE(0);
        } else if (b.type === "trak") {
          const found = await trackOf(h, b, movieScale);
          if (found === "video" && !audioOnly) return "video";
          // counted as the library does: the page takes the track by its number
          if (found && found !== "video" && found.playable && found.id !== null) tracks.push(found);
        } else if (b.type === "udta") {
          await readTitles(h, b, notes);
        } else if (b.type === "meta") {
          await readMeta(h, b, notes);
        } else if (b.type === "mvex") {
          inPieces = true;
          for await (const t of inside(h, b, "trex")) {
            const d = await h.bytes(t.at, 16);
            usual.set(d.readUInt32BE(4), d.readUInt32BE(12));
          }
        }
      }
      const plays = tracks.filter((t) => t.playable === "yes");
      track = plays.find((t) => t.enabled) ?? plays[0] ?? tracks[0];
      end = track?.length ?? 0;
    } else if (top.type === "moof" && track) {
      for await (const t of inside(h, top, "traf"))
        end = Math.max(end, await fragmentEnd(h, t, track, usual.get(track.id ?? 0) ?? 0, end));
    }
  }
  if (inPieces) await checkPlaces(h);
  if (!track?.playable) throw new Damaged();
  if (track.playable !== "yes") return track.playable;
  const { scale, shift, edited } = track;
  const noted = edited ? 0 : notes.leadIn / scale;
  return {
    seconds: end / scale + shift - noted,
    track: tracks.indexOf(track),
    ...(edited ? { edited } : {}),
    ...(noted ? { noted } : {}),
  };
}

const READERS: Record<ReadableSound, (h: Header) => Promise<Length>> = {
  WAV: wav,
  MP3: mp3,
  M4A: m4a,
};

/** The length of a sound that is one of `READABLE_SOUNDS`. An M4A can still lie: it says itself how
    long each sample lasts, so one of a few KB may claim millions of seconds. Whoever places a clip
    by this length must cap it (a project has no longest length to cap it by here). */
export async function soundLength(
  h: Header,
): Promise<(SoundLength & { format: ReadableSound }) | Refused> {
  h.mostPieces = MOST_PIECES;
  for (const name of READABLE_SOUNDS) {
    const length = await READERS[name](h);
    if (length === null) continue;
    if (typeof length !== "object") return length;
    if (!(length.seconds > 0 && Number.isFinite(length.seconds))) throw new Damaged();
    return { ...length, format: name };
  }
  return null;
}
