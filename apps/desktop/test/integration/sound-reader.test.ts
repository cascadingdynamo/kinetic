/**
 * Sounds decoded by the browser's own decoders (Node has none for MP3 and AAC): from the middle
 * the same as in one go from the start. Then the whole way in the app: its page asks main for
 * pieces with a waveform's token.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { soundFixture, wavFile } from "../helpers/sound-bytes.js";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const src = join(import.meta.dirname, "../../src/shared/sound-reader.ts");
const FILES = {
  "tone.mp3": soundFixture("tone.mp3"),
  "tone.m4a": soundFixture("tone.m4a"),
  "tone.wav": wavFile(48_000 * 3 + 100, { rate: 48_000, channels: 2 }),
};

describe("the browser's decoders", () => {
  const root = mkdtempSync(join(tmpdir(), "kinetic-sounds-"));
  let driver: Driver;
  let results: Record<
    string,
    { rate: number; channels: number; length: number; loudest: number; worst: number }
  >;
  beforeAll(async () => {
    const files = Object.entries(FILES).map(([name, b]) => [name, b.toString("base64")]);
    const script = await build({
      bundle: true,
      write: false,
      platform: "browser",
      stdin: {
        resolveDir: import.meta.dirname,
        contents: `
import { AudioSampleSink, BufferSource, Input } from "mediabunny";
import { READABLE_SOUNDS } from "../../src/shared/readable-sounds.js";
import { SoundFiles } from ${JSON.stringify(src)};
const files = Object.fromEntries(${JSON.stringify(files)}.map(([n, b]) => [n, Uint8Array.fromBase64
  ? Uint8Array.fromBase64(b) : Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]));
const reader = () => new SoundFiles(async (n, at, length) =>
  ({ size: files[n].length, bytes: files[n].slice(at, at + length) }));
async function inOneGo(name, length) {
  const formats = READABLE_SOUNDS.map((s) => s.format);
  const input = new Input({ source: new BufferSource(files[name]), formats });
  const out = new Float32Array(length);
  for await (const s of new AudioSampleSink(await input.getPrimaryAudioTrack()).samples()) {
    const d = new Float32Array(s.numberOfFrames);
    s.copyTo(d, { planeIndex: 0, format: "f32-planar" });
    const at = Math.round(s.timestamp * s.sampleRate);
    for (let i = 0; i < d.length; i++) if (at + i >= 0 && at + i < length) out[at + i] = d[i];
    s.close();
  }
  input.dispose();
  return out;
}
window.result = (async () => {
  const results = {};
  for (const name of Object.keys(files)) {
    const facts = await reader().facts(name);
    const all = reader();
    const length = (await all.samples(name, 0, facts.rate * 5))[0].length;
    const whole = await inOneGo(name, length);
    let worst = 0, loudest = 0;
    const compare = ([part], from) => part.forEach((v, i) => {
      worst = Math.max(worst, Math.abs(v - whole[from + i]));
      loudest = Math.max(loudest, Math.abs(v));
    });
    for (let from = 0; from < length; from += 4800) compare(await all.samples(name, from, from + 4800), from);
    // alone, from the middle
    for (const part of [0.31, 0.62, 0.9]) {
      const from = Math.round(length * part);
      compare(await reader().samples(name, from, from + 4800), from);
    }
    results[name] = { ...facts, length, loudest, worst };
  }
  return results;
})();`,
      },
    });
    writeFileSync(join(root, "sounds.js"), script.outputFiles[0]?.text ?? "");
    writeFileSync(join(root, "sounds.html"), '<script src="./sounds.js"></script>');
    driver = await startDriver();
    const page = pathToFileURL(join(root, "sounds.html")).href;
    results = await driver.call({ cmd: "test-video", page });
  });
  afterAll(async () => {
    await driver?.quit();
    removeTestDir(root);
  });

  it.each([
    ["tone.mp3", 44_100, 1, 3.5],
    ["tone.m4a", 44_100, 1, 3.5],
    ["tone.wav", 48_000, 2, 3 + 100 / 48_000],
  ])("%s is the same from the middle as from the start", (name, rate, channels, seconds) => {
    const r = results[name];
    expect(r).toMatchObject({ rate, channels });
    expect(r?.loudest).toBeGreaterThan(0.3);
    expect(r?.worst).toBeLessThan(1e-4);
    // encoders fill up the last packet, and may add one
    expect(r?.length).toBeGreaterThanOrEqual(Math.floor(rate * seconds) - 1);
    expect(r?.length).toBeLessThan(rate * seconds + 2304);
  });
});

describe("in the app", () => {
  const { project, openTimeline } = timelineWindows();

  it("the page gets pieces of its project's sounds, and none for another token", async () => {
    const dir = project({
      ...timelineProject([
        {
          id: "a",
          name: "Music",
          kind: "audio",
          clips: [{ id: "s", asset: "tone", from: 0, duration: 60 }],
        },
      ]),
      assets: [{ id: "tone", type: "audio", path: "assets/tone.mp3" }],
    });
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "tone.mp3"), FILES["tone.mp3"]);
    const a = await openTimeline(dir);
    const ask = (source: string, session = "p.sessionId") =>
      a.ui(`(async () => {
        const p = ${STORE}.project;
        const piece = await window.kinetic.project.soundPiece(${source}, 100, 50, ${session});
        return piece?.bytes ? { size: piece.size, bytes: [...piece.bytes] } : piece;
      })()`);
    expect(await ask("p.waveSources.tone")).toEqual({
      size: FILES["tone.mp3"].length,
      bytes: [...FILES["tone.mp3"].subarray(100, 150)],
    });
    expect(await ask(JSON.stringify(join(dir, "assets", "tone.mp3")))).toEqual({
      reason: "changed",
    });
    expect(await ask("p.waveSources.tone", "p.sessionId + 1")).toBeNull();
  });
});
