/**
 * How long a sound plays, from its header. Not with mediabunny, which plays it later: it makes an
 * object for each sample a file claims to have, without a pause, so a file of 150 KB held the app
 * for a minute. Here a claimed count is only multiplied. Tests hold the answers to mediabunny's.
 */
import { READABLE_SOUNDS, type ReadableSound } from "../shared/readable-sounds.js";
import { Damaged, type Header } from "./header-reader.js";

/** Seconds; "codec": coded in a way Kinetic can't play; "video": it has a picture track; null: not
    this kind of file. */
type Length = number | "codec" | "video" | null;

/** Pieces read for a sound: many hours in fragments of a few seconds. */
const MOST_PIECES = 16_384;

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
  let wide: number | undefined;
  let rate = 0;
  let block = 0;
  for (let at = 12; at + 8 <= end; ) {
    const chunk = await h.bytes(at, 8);
    const type = chunk.toString("latin1", 0, 4);
    const size = chunk.readUInt32LE(4);
    at += 8;
    if (type === "ds64" && kind === "RF64") {
      const sizes = await h.bytes(at, 16);
      end = Math.min(Number(sizes.readBigUInt64LE(0)) + 8, h.size);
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
      const said = wide ?? size;
      const bytes = open(size) && !wide ? end - at : Math.min(said, end - at);
      return Math.floor(bytes / block) / rate;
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
  const [sync, second = 0, third = 0, fourth = 0] = b.subarray(at, at + 4);
  if (sync !== 0xff || (second & 0xe6) !== 0xe2) return null;
  const id = (second >> 3) & 3;
  const version = MP3_VERSIONS[id];
  const step = MP3_RATES[(third >> 2) & 3];
  const kbits = (id === 3 ? KBITS : KBITS_LOW)[third >> 4];
  if (!version || !step || !kbits) return null;
  const rate = Math.round(version[0] * step);
  const mono = fourth >> 6 === 3;
  // its mean size; one frame is that in whole bytes, and one more when it is padded
  const mean = (version[1] * kbits * 125) / rate;
  const size = Math.floor(mean) + ((third >> 1) & 1);
  // where an encoder writes its facts: behind the first frame's own, which vary in size
  const info = id === 3 ? (mono ? 21 : 36) : mono ? 13 : 21;
  // the same for every frame of one sound
  const stream = `${id} ${rate} ${mono}`;
  return {
    rate,
    samples: version[1],
    mean,
    size,
    stream,
    info,
  };
}

/** Where the sound starts: tags stand before it, and up to 4 KB of something else. */
async function firstMp3Frame(h: Header) {
  let at = 0;
  for (; at + 10 <= h.size; ) {
    const tag = await h.bytes(at, 10);
    const size = tag.readUInt32BE(6);
    if (tag.toString("latin1", 0, 3) !== "ID3" || (size & 0x80808080) !== 0) break;
    // seven bits of each byte count
    at += 10 + [6, 7, 8, 9].reduce((n, i) => n * 128 + (tag[i] ?? 0), 0);
  }
  if (at + 4 > h.size) return null;
  const near = Buffer.from(await h.bytes(at, Math.min(4096, h.size - at)));
  for (let i = 0; i + 4 <= near.length; i++) {
    const frame = mp3Frame(near, i);
    if (!frame) continue;
    // two bytes that look like a frame are common in any file: the next one must follow
    const next = at + i + frame.size;
    if (next === h.size) return { at: at + i, frame };
    if (next + 4 > h.size) continue;
    const after = await h.bytes(next, 4);
    if (mp3Frame(after)?.stream === frame.stream || after.toString("latin1", 0, 3) === "TAG")
      return { at: at + i, frame };
  }
  return null;
}

async function mp3(h: Header): Promise<Length> {
  const first = await firstMp3Frame(h);
  if (!first) {
    if (h.size >= 3 && (await h.bytes(0, 3)).toString("latin1") === "ID3") throw new Damaged();
    return null;
  }
  const { frame } = first;
  let from = first.at;
  let leadIn = 0;
  const info = Buffer.from(await h.bytes(from, Math.min(frame.size, h.size - from)));
  const word = info.toString("latin1", frame.info, frame.info + 4);
  if ((word === "Xing" || word === "Info") && info.length >= frame.info + 12) {
    const flags = info.readUInt32BE(frame.info + 4);
    let lame = frame.info + 8;
    for (const [flag, bytes] of [
      [1, 4],
      [2, 4],
      [4, 100],
      [8, 4],
    ] as const)
      if (flags & flag) lame += bytes;
    if (
      /^(LAME|Lavf|Lavc)/.test(info.toString("latin1", lame, lame + 4)) &&
      lame + 24 <= info.length
    )
      // what every decoder adds itself, and what the encoder says it added
      leadIn = 529 + (info.readUInt16BE(lame + 21) >> 4);
    if (flags & 1) return (info.readUInt32BE(frame.info + 8) * frame.samples - leadIn) / frame.rate;
    from += frame.size;
  } else if (info.toString("latin1", 36, 40) === "VBRI" && info.length >= 54) {
    return (info.readUInt32BE(50) * frame.samples) / frame.rate;
  }
  // shortcut: a varying bit rate without a count of frames (no known encoder leaves it out) gives
  // a wrong length; going through every frame would tell it
  let end = h.size;
  if (end - from >= 128 && (await h.bytes(end - 128, 3)).toString("latin1") === "TAG") end -= 128;
  if (end - from >= 32) {
    const tag = await h.bytes(end - 32, 32);
    if (tag.toString("latin1", 0, 8) === "APETAGEX")
      end -= tag.readUInt32LE(12) + (tag.readUInt32LE(20) & 0x80000000 ? 32 : 0);
  }
  return (Math.round((end - from) / frame.mean) * frame.samples - leadIn) / frame.rate;
}

interface Box {
  type: string;
  /** Where its content starts, and where it ends. */
  at: number;
  end: number;
}

/** The boxes between two places of an MP4, each further on than the last. */
async function* boxes(h: Header, { at, end }: Omit<Box, "type">): AsyncGenerator<Box> {
  while (at + 8 <= end) {
    const head = await h.bytes(at, 8);
    const type = head.toString("latin1", 4, 8);
    let size = head.readUInt32BE(0);
    let start = at + 8;
    if (size === 1) {
      size = Number((await h.bytes(start, 8)).readBigUInt64BE(0));
      start += 8;
    }
    // 0: to the end
    const next = size === 0 ? end : at + size;
    if (next < start || next > end) throw new Damaged();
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
          const d = await h.bytes(m.at + (wide ? 20 : 12), wide ? 12 : 8);
          track.scale = d.readUInt32BE(0);
          const length = wide ? Number(d.readBigInt64BE(4)) : d.readInt32BE(4);
          // all ones: not known
          track.length = length === -1 ? 0 : wide ? length : length >>> 0;
        }
        if (m.type === "minf")
          for await (const s of inside(h, m, "stbl", "stsd")) track.playable = await playable(h, s);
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
    shortcut: counted at the track's own rate, so HE-AAC, coded at half its rate, comes out 0.05 s
    short; its decoder settings would tell. */
async function appleLeadIn(h: Header, udta: Box): Promise<number> {
  for await (const meta of inside(h, udta, "meta")) {
    // it starts with a version, unlike other boxes that hold boxes
    const items = inside(h, { ...meta, at: meta.at + 4 }, "ilst", "----");
    for await (const item of items) {
      const b = await h.bytes(item.at, Math.min(item.end - item.at, 512));
      const note = /iTunSMPB.{4}data.{8} [0-9A-F]{8} ([0-9A-F]{8}) /s.exec(b.toString("latin1"));
      if (note?.[1]) return Number.parseInt(note[1], 16);
    }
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

async function m4a(h: Header, audioOnly: boolean): Promise<Length> {
  if (h.size < 8 || (await h.bytes(4, 4)).toString("latin1") !== "ftyp") return null;
  let track: Track | undefined;
  /** What a sample lasts in the fragments of each track, unless they say. */
  const usual = new Map<number, number>();
  let end = 0;
  let leadIn = 0;
  for await (const top of boxes(h, { at: 0, end: h.size })) {
    if (top.type === "moov") {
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
    } else if (top.type === "moof" && track) {
      for await (const t of inside(h, top, "traf"))
        end = Math.max(end, await fragmentEnd(h, t, track, usual.get(track.id) ?? 0, end));
    }
  }
  if (!track) throw new Damaged();
  if (!track.playable) return "codec";
  return end / track.scale + (track.shift || -leadIn / track.scale);
}

const READERS: Record<ReadableSound, (h: Header, audioOnly: boolean) => Promise<Length>> = {
  WAV: wav,
  MP3: mp3,
  M4A: m4a,
};

/** The length of a sound that is one of `READABLE_SOUNDS`. `audioOnly`: a picture track in it is
    its cover. */
export async function soundLength(h: Header, audioOnly: boolean): Promise<Length> {
  h.mostPieces = MOST_PIECES;
  for (const name of READABLE_SOUNDS) {
    const length = await READERS[name](h, audioOnly);
    if (length !== null) return length;
  }
  return null;
}
