/** Sound files as bytes, and a stand-in for main that hands out their pieces. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReadableSound } from "../../src/shared/readable-sounds.js";
import type { SoundPiece } from "../../src/shared/sound-piece.js";
import { type AskSound, SoundFiles, type SoundWorker } from "../../src/shared/sound-reader.js";
import { type SoundPort, serveSound } from "../../src/worker/sound-decoder.js";

export const soundFixture = (
  name: "tone.mp3" | "tone.m4a" | "tone-he.m4a" | "bright-he2.m4a",
): Buffer => readFileSync(join(import.meta.dirname, "../fixtures/sounds", name));

/** A 16-bit WAV of `samples` per channel; sample `i` of channel `c` is `(i * 7 + c * 1000) % 30000`. */
export function wavFile(samples: number, o: { rate?: number; channels?: number } = {}): Buffer {
  const { rate = 8000, channels = 1 } = o;
  const b = Buffer.alloc(44 + samples * channels * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * channels * 2, 28);
  b.writeUInt16LE(channels * 2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(b.length - 44, 40);
  for (let i = 0; i < samples; i++)
    for (let c = 0; c < channels; c++) b.writeInt16LE(wavSample(i, c), 44 + (i * channels + c) * 2);
  return b;
}
export const wavSample = (i: number, c = 0) => (i * 7 + c * 1000) % 30_000;

/** What main says of the file with each piece of it, by its first bytes. */
export function pieceOf(file: Buffer, position: number, length: number, seconds = 0): SoundPiece {
  if (position + length > file.length) return { reason: "read" };
  const [start, four] = [file.toString("latin1", 0, 3), file.toString("latin1", 4, 8)];
  const format: ReadableSound =
    start === "ID3" || file[0] === 0xff ? "MP3" : four === "ftyp" ? "M4A" : "WAV";
  const bytes = new Uint8Array(file.subarray(position, position + length));
  return { size: file.length, seconds, format, track: 0, bytes };
}

/** The decoder without a thread of its own: messages are copied, or handed over as `transfer` says,
    and come later, as from a real one. */
export function soundWorker(): SoundWorker {
  let over = false;
  const send = <T>(
    to: () => { onmessage: ((e: never) => void) | null },
    data: T,
    transfer: Transferable[] = [],
  ) => {
    const copy = structuredClone(data, { transfer });
    setImmediate(() => {
      if (!over) to().onmessage?.({ data: copy } as never);
    });
  };
  const page: SoundWorker = {
    postMessage: (m, transfer) => send(() => port, m, transfer),
    terminate: () => {
      over = true;
    },
    onmessage: null,
    onerror: null,
  };
  const port: SoundPort = {
    postMessage: (m, transfer) => send(() => page, m, transfer),
    onmessage: null,
  };
  serveSound(port);
  return page;
}

/** `SoundFiles` over bytes in memory, without main's check of them. `asks` lists each ask; `most` is
    how many ran at once; `started`: the workers, `workers`: those not ended, `mostWorkers`: at once. */
export function soundsOf(
  files: Record<string, Buffer>,
  instead?: AskSound,
  start: () => SoundWorker = soundWorker,
  places?: number,
  seconds?: number,
) {
  const seen = {
    asks: [] as [string, number, number][],
    most: 0,
    started: 0,
    workers: 0,
    mostWorkers: 0,
  };
  let now = 0;
  const ask: AskSound = async (sound, position, length) => {
    seen.asks.push([sound, position, length]);
    seen.most = Math.max(seen.most, ++now);
    try {
      await new Promise((go) => setImmediate(go));
      if (instead) return await instead(sound, position, length);
      const file = files[sound];
      return file ? pieceOf(file, position, length) : { reason: "missing" };
    } finally {
      now--;
    }
  };
  const sounds = new SoundFiles(
    ask,
    () => {
      const worker = start();
      const { terminate } = worker;
      seen.mostWorkers = Math.max(seen.mostWorkers, ++seen.workers);
      seen.started++;
      worker.terminate = () => {
        seen.workers--;
        terminate();
      };
      return worker;
    },
    places,
    seconds,
  );
  return { sounds, seen };
}
