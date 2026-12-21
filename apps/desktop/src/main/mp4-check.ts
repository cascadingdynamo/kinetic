/**
 * Check the single, constant-rate video track Kinetic writes. Only the headers and moov
 * need reading. The (potentially much larger) mdat and recovery mark stay on disk.
 */
import type { FileHandle } from "node:fs/promises";
import { exportReadBudget, type VideoSpec } from "../worker/protocol.js";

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

/** Direct children only. Unknown boxes are skipped, including their payload. */
function children(parent: Buffer, names: string[]): Map<string, Buffer> {
  const boxes = new Map<string, Buffer>();
  for (let pos = 0; pos < parent.length; ) {
    requireThat(pos + 8 <= parent.length, "box header");
    const size = parent.readUInt32BE(pos);
    requireThat(size >= 8 && size <= parent.length - pos, "box size");
    const name = parent.toString("latin1", pos + 4, pos + 8);
    if (names.includes(name)) {
      requireThat(!boxes.has(name), "duplicate box");
      boxes.set(name, parent.subarray(pos + 8, pos + size));
    }
    pos += size;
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

/** The track uses the movie clock. Media has its own clock with whole ticks per frame. */
function checkDuration(
  b: Buffer,
  name: "mvhd" | "tkhd" | "mdhd",
  spec: VideoSpec,
  movieScale?: number,
): number {
  const wide = b[0] === 1;
  const length = { mvhd: 100, tkhd: 84, mdhd: 24 }[name];
  requireThat((wide || b[0] === 0) && b.length === length + (wide ? 12 : 0), name);
  const fields = wide ? 20 : 12;
  const scale = movieScale ?? b.readUInt32BE(fields);
  const at = fields + (name === "tkhd" ? 8 : 4);
  const duration = wide ? Number(b.readBigUInt64BE(at)) : b.readUInt32BE(at);
  requireThat(
    scale > 0 && duration > 0 && Math.abs(duration - (spec.total * scale) / spec.fps) <= 0.5,
    `${name} duration`,
  );
  return scale;
}

function checkSamples(
  stbl: Buffer,
  spec: VideoSpec,
  scale: number,
  data: number,
  end: number,
): void {
  const boxes = children(stbl, ["stsz", "stts", "stsc", "stco", "co64", "stss"]);
  const sizes = box(boxes, "stsz", 12);
  const fixed = sizes.readUInt32BE(4);
  const total = sizes.readUInt32BE(8);
  requireThat(total === spec.total && sizes.length === 12 + (fixed ? 0 : 4 * total), "stsz");
  const times = box(boxes, "stts");
  const runs = table(times, 8, "stts");
  let frames = 0;
  for (let i = 0; i < runs; i++) {
    const count = times.readUInt32BE(8 + i * 8);
    // Each frame lasts exactly 1/fps in the media clock.
    requireThat(count > 0 && times.readUInt32BE(12 + i * 8) * spec.fps === scale, "frame rate");
    frames += count;
  }
  requireThat(frames === total, "frame count");
  const sync = boxes.get("stss");
  if (sync) {
    const entries = table(sync, 4, "stss");
    let last = 0;
    for (let i = 0; i < entries; i++) {
      const n = sync.readUInt32BE(8 + i * 4);
      requireThat((i > 0 || n === 1) && n > last && n <= total, "key frames");
      last = n;
    }
  }

  // The track is the sole occupant of mdat. Account for every byte, in sample order.
  const wide = boxes.has("co64");
  requireThat(wide !== boxes.has("stco"), "chunk offsets");
  const offsets = box(boxes, wide ? "co64" : "stco");
  const chunks = table(offsets, wide ? 8 : 4, "chunk offsets");
  const map = box(boxes, "stsc");
  const entries = table(map, 12, "stsc");
  let sample = 0;
  let position = data;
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
      const offset = wide
        ? Number(offsets.readBigUInt64BE(8 + (chunk - 1) * 8))
        : offsets.readUInt32BE(8 + (chunk - 1) * 4);
      // The muxer initially reserves a 64-bit mdat header. Patching a short movie
      // down to 32 bits leaves eight padding bytes before the first sample.
      if (chunk === 1 && offset === data + 8) position = offset;
      requireThat(offset === position && sample + count <= total, "chunk position");
      if (fixed) {
        position += fixed * count;
        sample += count;
      } else {
        for (let j = 0; j < count; j++) {
          const size = sizes.readUInt32BE(12 + 4 * sample++);
          requireThat(size > 0, "sample size");
          position += size;
        }
      }
      requireThat(position <= end, "sample bounds");
    }
  }
  requireThat(sample === total && position === end, "sample coverage");
}

export async function checkMp4(file: FileHandle, end: number, spec: VideoSpec): Promise<void> {
  let pos = 0;
  async function header() {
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
  requireThat(
    movie.name === "moov" && movie.length <= Math.min(64 * 1024 * 1024, 65536 + 64 * spec.total),
    "fast start",
  );
  let data = await header();
  if (data.name === "free") data = await header();
  requireThat(data.name === "mdat" && pos === end && data.length > 0, "mdat");

  const moov = await read(file, movie.body, movie.length);
  const boxes = children(moov, ["mvhd", "trak"]);
  const movieScale = checkDuration(box(boxes, "mvhd"), "mvhd", spec);
  const track = children(box(boxes, "trak"), ["tkhd", "mdia"]);
  const tkhd = box(track, "tkhd");
  checkDuration(tkhd, "tkhd", spec, movieScale);
  requireThat(
    tkhd.readUInt32BE(tkhd.length - 8) === spec.width * 65536 &&
      tkhd.readUInt32BE(tkhd.length - 4) === spec.height * 65536,
    "picture size",
  );
  const media = children(box(track, "mdia"), ["hdlr", "mdhd", "minf"]);
  requireThat(box(media, "hdlr", 12).toString("latin1", 8, 12) === "vide", "video track");
  const scale = checkDuration(box(media, "mdhd"), "mdhd", spec);
  const stbl = box(children(box(media, "minf"), ["stbl"]), "stbl");
  checkSamples(stbl, spec, scale, data.body, end);
}
