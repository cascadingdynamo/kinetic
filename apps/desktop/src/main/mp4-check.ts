/**
 * Check the constant-rate video track Kinetic writes, and its AAC sound track if there should be
 * one. Only the headers and moov need reading. The (potentially much larger) mdat and recovery
 * mark stay on disk.
 */
import type { FileHandle } from "node:fs/promises";
import { exportReadBudget, type VideoSpec } from "../worker/protocol.js";

/** The sound a video must hold: AAC-LC in stereo at `RATE`. */
export interface SoundSpec {
  /** The samples of silence the encoder put first, as measured. The file must skip exactly these. */
  delay: number;
}
const RATE = 48_000;
/** Samples in one AAC packet, and the most bytes the standard allows it in stereo. */
const PACKET = 1024;
const PACKET_BYTES = 1536;

function requireThat(ok: boolean, check: string): asserts ok {
  if (!ok)
    throw new Error(`The video Kinetic wrote failed its own check (${check}); nothing was saved`);
}

async function read(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const b = Buffer.alloc(length);
  for (let i = 0; i < length; ) {
    const { bytesRead } = await file.read(b, i, length - i, at + i);
    requireThat(bytesRead > 0, "short read");
    i += bytesRead;
  }
  return b;
}

/** Only for a checked open export. Keep the handle alive while a canceled read finishes. */
export function sampleReader(file: FileHandle, size: number) {
  const charge = exportReadBudget(size);
  const pending = new Set<Promise<Buffer>>();
  let requested = 0;
  let completed = 0;
  return {
    async range(position: number, length: number) {
      requested++;
      charge(position, length);
      // CustomSource uses at most two concurrent reads. Never queue unbounded extra work.
      if (pending.size >= 2) throw new Error("Too many simultaneous sample reads");
      const bytes = read(file, position, length);
      pending.add(bytes);
      try {
        const result = await bytes;
        completed++;
        return result;
      } finally {
        pending.delete(bytes);
      }
    },
    complete: () => completed > 0 && completed === requested,
    drain: () => Promise.allSettled(pending),
  };
}

/** Direct children only. Every size is checked, also of the boxes nobody asks for. */
function* boxesIn(parent: Buffer): Generator<[name: string, body: Buffer]> {
  for (let pos = 0; pos < parent.length; ) {
    requireThat(pos + 8 <= parent.length, "box header");
    const size = parent.readUInt32BE(pos);
    requireThat(size >= 8 && size <= parent.length - pos, "box size");
    yield [parent.toString("latin1", pos + 4, pos + 8), parent.subarray(pos + 8, pos + size)];
    pos += size;
  }
}

/** Unknown boxes are skipped, including their payload. */
function children(parent: Buffer, names: string[]): Map<string, Buffer> {
  const boxes = new Map<string, Buffer>();
  for (const [name, body] of boxesIn(parent)) {
    if (!names.includes(name)) continue;
    requireThat(!boxes.has(name), "duplicate box");
    boxes.set(name, body);
  }
  return boxes;
}

function box(boxes: Map<string, Buffer>, name: string, min = 0): Buffer {
  const b = boxes.get(name);
  requireThat(b !== undefined && b.length >= min, name);
  return b;
}

function table(b: Buffer, width: number, name: string): number {
  requireThat(b.length >= 8, name);
  const entries = b.readUInt32BE(4);
  requireThat(entries > 0 && entries * width === b.length - 8, name);
  return entries;
}

/** A tkhd has no clock of its own (it uses the movie's), so its `scale` means nothing. */
function clock(b: Buffer, name: "mvhd" | "tkhd" | "mdhd"): { scale: number; duration: number } {
  const wide = b[0] === 1;
  const length = { mvhd: 100, tkhd: 84, mdhd: 24 }[name];
  requireThat((wide || b[0] === 0) && b.length === length + (wide ? 12 : 0), name);
  const fields = wide ? 20 : 12;
  const at = fields + (name === "tkhd" ? 8 : 4);
  const scale = b.readUInt32BE(fields);
  const duration = wide ? Number(b.readBigUInt64BE(at)) : b.readUInt32BE(at);
  requireThat((scale > 0 || name === "tkhd") && duration > 0, `${name} duration`);
  return { scale, duration };
}

/** As long as the video, to the nearest tick. */
function checkDuration(duration: number, scale: number, spec: VideoSpec, name: string): void {
  requireThat(Math.abs(duration - (spec.total * scale) / spec.fps) <= 0.5, `${name} duration`);
}

type Chunk = [start: number, end: number];

/** Where a track's chunks lie, in order. `total` must be known to be sane: a fixed size backs any count. */
function* chunksOf(
  boxes: Map<string, Buffer>,
  total: number,
  largest = Number.POSITIVE_INFINITY,
): Generator<Chunk, undefined> {
  const sizes = box(boxes, "stsz", 12);
  const fixed = sizes.readUInt32BE(4);
  requireThat(
    sizes.readUInt32BE(8) === total && sizes.length === 12 + (fixed ? 0 : 4 * total),
    "stsz",
  );
  const wide = boxes.has("co64");
  requireThat(wide !== boxes.has("stco"), "chunk offsets");
  const offsets = box(boxes, wide ? "co64" : "stco");
  const chunks = table(offsets, wide ? 8 : 4, "chunk offsets");
  const map = box(boxes, "stsc");
  const entries = table(map, 12, "stsc");
  let sample = 0;
  let chunk = 1;
  for (let i = 0; i < entries; i++) {
    const from = map.readUInt32BE(8 + i * 12);
    const count = map.readUInt32BE(12 + i * 12);
    const next = i + 1 === entries ? chunks + 1 : map.readUInt32BE(20 + i * 12);
    requireThat(
      from === chunk &&
        from < next &&
        next <= chunks + 1 &&
        count > 0 &&
        map.readUInt32BE(16 + i * 12) === 1,
      "stsc",
    );
    for (; chunk < next; chunk++) {
      requireThat(sample + count <= total, "chunk position");
      const start = wide
        ? Number(offsets.readBigUInt64BE(8 + (chunk - 1) * 8))
        : offsets.readUInt32BE(8 + (chunk - 1) * 4);
      let end = start;
      if (fixed) {
        requireThat(fixed <= largest, "sample size");
        end += fixed * count;
        sample += count;
      } else {
        for (let j = 0; j < count; j++) {
          const size = sizes.readUInt32BE(12 + 4 * sample++);
          requireThat(size > 0 && size <= largest, "sample size");
          end += size;
        }
      }
      yield [start, end];
    }
  }
  requireThat(sample === total, "sample coverage");
}

/** The tracks are the only occupants of mdat, each in its own order. Account for every byte once. */
function checkCoverage(tracks: Generator<Chunk, undefined>[], data: number, end: number): void {
  const heads = tracks.map((chunks) => chunks.next().value);
  let position = data;
  // The muxer initially reserves a 64-bit mdat header. Patching a short movie
  // down to 32 bits leaves eight padding bytes before the first sample.
  if (heads.every((head) => head && head[0] >= data + 8)) position += 8;
  while (heads.some(Boolean)) {
    const next = heads.findIndex((head) => head?.[0] === position);
    const chunk = heads[next];
    requireThat(chunk !== undefined, "chunk position");
    position = chunk[1];
    requireThat(position <= end, "sample bounds");
    heads[next] = tracks[next]?.next().value;
  }
  requireThat(position === end, "sample coverage");
}

const TABLES = ["stsd", "stsz", "stts", "stsc", "stco", "co64", "stss", "ctts"];

function checkVideoTimes(boxes: Map<string, Buffer>, spec: VideoSpec, scale: number): void {
  const times = box(boxes, "stts");
  const runs = table(times, 8, "stts");
  let frames = 0;
  for (let i = 0; i < runs; i++) {
    const count = times.readUInt32BE(8 + i * 8);
    // Each frame lasts exactly 1/fps in the media clock.
    requireThat(count > 0 && times.readUInt32BE(12 + i * 8) * spec.fps === scale, "frame rate");
    frames += count;
  }
  requireThat(frames === spec.total, "frame count");
  const sync = boxes.get("stss");
  if (sync) {
    const entries = table(sync, 4, "stss");
    let last = 0;
    for (let i = 0; i < entries; i++) {
      const n = sync.readUInt32BE(8 + i * 4);
      requireThat((i > 0 || n === 1) && n > last && n <= spec.total, "key frames");
      last = n;
    }
  }
}

/** The body of the MPEG-4 descriptor `b` starts with. */
function descriptor(b: Buffer, tag: number): Buffer {
  requireThat(b[0] === tag, "esds");
  let length = 0;
  let at = 1;
  for (let more = true; more; at++) {
    requireThat(at <= 4 && at < b.length, "esds");
    const byte = b.readUInt8(at);
    length = length * 128 + (byte & 127);
    more = byte >= 128;
  }
  requireThat(length <= b.length - at, "esds");
  return b.subarray(at, at + length);
}

/** Both places that state the format must agree: players differ in which one they believe. */
function checkAac(stsd: Buffer): void {
  const entry = box(children(stsd.subarray(8), ["mp4a"]), "mp4a", 28);
  requireThat(stsd.readUInt32BE(4) === 1 && stsd.length === entry.length + 16, "stsd");
  requireThat(
    entry.readUInt16BE(8) === 0 &&
      entry.readUInt16BE(16) === 2 &&
      entry.readUInt32BE(24) === RATE * 65536,
    "sound format",
  );
  const es = descriptor(box(children(entry.subarray(28), ["esds"]), "esds", 4).subarray(4), 3);
  const decoder = descriptor(es.subarray(3), 4);
  const config = descriptor(decoder.subarray(13), 5);
  requireThat(
    es[2] === 0 &&
      decoder[0] === 0x40 &&
      config.length >= 2 &&
      // AAC-LC, 48 kHz, stereo, 1,024 samples a packet
      config.readUInt16BE(0) === 0x1190 &&
      // an extension that doubles the rate when decoded
      !(config.length >= 5 && config.readUInt16BE(2) === 0x56e5 && config.readUInt8(4) >= 128),
    "sound format",
  );
}

/** Counts the packets. Together they last `length` samples. */
function checkSoundTimes(boxes: Map<string, Buffer>, length: number): number {
  // Every packet can be decoded by itself and plays in order.
  requireThat(!boxes.has("stss") && !boxes.has("ctts"), "sound order");
  const times = box(boxes, "stts");
  const runs = table(times, 8, "stts");
  let packets = 0;
  let samples = 0;
  for (let i = 0; i < runs; i++) {
    const count = times.readUInt32BE(8 + i * 8);
    const each = times.readUInt32BE(12 + i * 8);
    // Only the last packet may say that it is partly filled.
    const last = i + 1 === runs && count === 1 && each > 0 && each < PACKET;
    requireThat(count > 0 && (each === PACKET || last), "sound rate");
    packets += count;
    samples += count * each;
  }
  requireThat(samples === length, "sound length");
  return packets;
}

/** The one edit that starts the sound after the encoder's silence, or none without such silence. */
function checkEdit(track: Map<string, Buffer>, delay: number, duration: number): void {
  if (delay === 0) {
    requireThat(!track.has("edts"), "sound start");
    return;
  }
  const elst = box(children(box(track, "edts"), ["elst"]), "elst");
  const wide = elst[0] === 1;
  requireThat((wide || elst[0] === 0) && table(elst, wide ? 20 : 12, "elst") === 1, "sound start");
  const [length, start] = wide
    ? [Number(elst.readBigUInt64BE(8)), Number(elst.readBigInt64BE(16))]
    : [elst.readUInt32BE(8), elst.readInt32BE(12)];
  requireThat(
    length === duration && start === delay && elst.readUInt32BE(elst.length - 4) === 65536,
    "sound start",
  );
}

/** The sound starts with the video, covers it and ends at most two packets after it. */
function checkSound(
  trak: Buffer,
  spec: VideoSpec,
  delay: number,
  movieScale: number,
): { duration: number; chunks: Generator<Chunk, undefined> } {
  const track = children(trak, ["tkhd", "edts", "mdia"]);
  const tkhd = box(track, "tkhd");
  const { duration } = clock(tkhd, "tkhd");
  // on, and at full volume
  requireThat(
    (tkhd.readUInt8(3) & 1) === 1 && tkhd.readUInt16BE(tkhd.length - 48) === 256,
    "sound off",
  );
  checkEdit(track, delay, duration);
  const media = children(box(track, "mdia"), ["hdlr", "mdhd", "minf"]);
  requireThat(box(media, "hdlr", 12).toString("latin1", 8, 12) === "soun", "sound track");
  const mdhd = clock(box(media, "mdhd"), "mdhd");
  requireThat(mdhd.scale === RATE, "sound rate");
  const heard = mdhd.duration - delay;
  const video = (spec.total * RATE) / spec.fps;
  // Counted from a later frame of the project, the video's samples can round down.
  requireThat(heard >= Math.floor(video) && heard <= video + 2 * PACKET, "sound length");
  // Its start and its end are rounded apart. A tick of the movie clock is less than a sample.
  requireThat(
    movieScale >= RATE && Math.abs(duration - (heard * movieScale) / RATE) <= 1,
    "tkhd duration",
  );
  const boxes = children(box(children(box(media, "minf"), ["stbl"]), "stbl"), TABLES);
  checkAac(box(boxes, "stsd", 8));
  const packets = checkSoundTimes(boxes, mdhd.duration);
  return { duration, chunks: chunksOf(boxes, packets, PACKET_BYTES) };
}

/** Without `sound` the file must hold no sound track. */
export async function checkMp4(
  file: FileHandle,
  end: number,
  spec: VideoSpec,
  { sound, signal }: { sound?: SoundSpec | undefined; signal?: AbortSignal | undefined } = {},
): Promise<void> {
  const delay = sound?.delay ?? 0;
  requireThat(Number.isInteger(delay) && delay >= 0 && delay <= 4 * PACKET, "sound delay");
  let pos = 0;
  async function header() {
    signal?.throwIfAborted();
    requireThat(pos + 8 <= end, "header");
    const b = await read(file, pos, 8);
    const name = b.toString("latin1", 4, 8);
    let size = b.readUInt32BE();
    const start = pos;
    pos += 8;
    if (size === 1) {
      requireThat(pos + 8 <= end, "long header");
      size = Number((await read(file, pos, 8)).readBigUInt64BE());
      pos += 8;
    }
    requireThat(size >= pos - start && size <= end - start, "box extent");
    const body = pos;
    pos = start + size;
    return { name, body, length: pos - body };
  }
  const first = await header();
  requireThat(first.name === "ftyp" && first.length >= 8, "ftyp");
  const movie = await header();
  const packets = sound ? Math.ceil(((spec.total / spec.fps) * RATE + delay) / PACKET) + 2 : 0;
  requireThat(
    movie.name === "moov" &&
      movie.length <= Math.min(64 * 1024 * 1024, 65536 + 64 * (spec.total + packets)),
    "fast start",
  );
  let data = await header();
  if (data.name === "free") data = await header();
  requireThat(data.name === "mdat" && pos === end && data.length > 0, "mdat");

  signal?.throwIfAborted();
  const moov = await read(file, movie.body, movie.length);
  signal?.throwIfAborted();
  const { scale: movieScale, duration } = clock(box(children(moov, ["mvhd"]), "mvhd"), "mvhd");
  const traks: Buffer[] = [];
  for (const [name, body] of boxesIn(moov)) if (name === "trak") traks.push(body);
  const [picture, second] = traks;
  requireThat(picture !== undefined && traks.length === (sound ? 2 : 1), "track count");

  const track = children(picture, ["tkhd", "edts", "mdia"]);
  const tkhd = box(track, "tkhd");
  const shown = clock(tkhd, "tkhd").duration;
  checkDuration(shown, movieScale, spec, "tkhd");
  requireThat(
    tkhd.readUInt32BE(tkhd.length - 8) === spec.width * 65536 &&
      tkhd.readUInt32BE(tkhd.length - 4) === spec.height * 65536,
    "picture size",
  );
  const media = children(box(track, "mdia"), ["hdlr", "mdhd", "minf"]);
  requireThat(box(media, "hdlr", 12).toString("latin1", 8, 12) === "vide", "video track");
  const mdhd = clock(box(media, "mdhd"), "mdhd");
  checkDuration(mdhd.duration, mdhd.scale, spec, "mdhd");
  const boxes = children(box(children(box(media, "minf"), ["stbl"]), "stbl"), TABLES);
  checkVideoTimes(boxes, spec, mdhd.scale);
  const chunks = [chunksOf(boxes, spec.total)];

  if (second) {
    // Either would move the picture against the sound.
    requireThat(!track.has("edts") && !boxes.has("ctts"), "picture start");
    const heard = checkSound(second, spec, delay, movieScale);
    requireThat(duration === Math.max(shown, heard.duration), "mvhd duration");
    chunks.push(heard.chunks);
  } else checkDuration(duration, movieScale, spec, "mvhd");
  checkCoverage(chunks, data.body, end);
}
