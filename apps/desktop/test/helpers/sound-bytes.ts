/** Sound files as bytes, and a stand-in for main that hands out their pieces. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type AskSound, SoundFiles } from "../../src/shared/sound-reader.js";

export const soundFixture = (name: "tone.mp3" | "tone.m4a"): Buffer =>
  readFileSync(join(import.meta.dirname, "../fixtures/sounds", name));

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

/** `SoundFiles` over bytes in memory, without main's check of them. `asks` lists each ask; `most` is
    how many ran at once. */
export function soundsOf(files: Record<string, Buffer>, instead?: AskSound) {
  const seen = { asks: [] as [string, number, number][], most: 0 };
  let now = 0;
  const sounds = new SoundFiles(async (sound, position, length) => {
    seen.asks.push([sound, position, length]);
    seen.most = Math.max(seen.most, ++now);
    try {
      await new Promise((go) => setImmediate(go));
      if (instead) return await instead(sound, position, length);
      const file = files[sound];
      if (!file) return { reason: "missing" };
      if (position + length > file.length) return { reason: "read" };
      const bytes = new Uint8Array(file.subarray(position, position + length));
      return { size: file.length, seconds: 0, bytes };
    } finally {
      now--;
    }
  });
  return { sounds, seen };
}
