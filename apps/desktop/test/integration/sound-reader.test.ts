/**
 * Sounds decoded by the browser's own decoders (Node has none for MP3 and AAC), compared with the
 * samples they were made from: in a plain page, and in the export's page, which asks main for the
 * pieces while it exports. Then the app's page asks main with a waveform's token.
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

const FILES = {
  "tone.mp3": soundFixture("tone.mp3"),
  "tone.m4a": soundFixture("tone.m4a"),
  "tone.wav": wavFile(48_000 * 3 + 100, { rate: 48_000, channels: 2 }),
};

/** `measure(ask)`: how far what `SoundFiles` reads of each file is from the samples it was made of. */
const MEASURE = `
import { SoundFiles } from "../../src/shared/sound-reader.js";
// the formula in fixtures/sounds/README.md
const tone = (i) => {
  const t = i / 44100;
  return 0.2 * Math.sin(2 * Math.PI * 330 * t) * (1 + Math.sin(2 * Math.PI * 1.3 * t)) +
    0.1 * Math.sin(2 * Math.PI * 1870 * t) * (1 + Math.sin(2 * Math.PI * 3.1 * t)) +
    0.4 * Math.exp(-((t % 0.5) * 400)) * Math.sin(2 * Math.PI * 3000 * (t % 0.5));
};
// and wavSample in helpers/sound-bytes.ts
const MADE_OF = {
  "tone.mp3": [154350, tone],
  "tone.m4a": [154350, tone],
  "tone.wav": [144100, (i, c) => ((i * 7 + c * 1000) % 30000) / 32768],
};
async function measure(ask) {
  const results = {};
  for (const [name, [total, sample]] of Object.entries(MADE_OF)) {
    const all = new SoundFiles(ask);
    const facts = await all.facts(name);
    // the error of a stretch against its own loudness, for each channel
    const error = (channels, from) => Math.max(...channels.map((part, c) => {
      let off = 0, loud = 0;
      part.forEach((v, i) => {
        const made = sample(from + i, c);
        off += (v - made) ** 2;
        loud += made ** 2;
      });
      return Math.sqrt(off / loud);
    }));
    const whole = await all.samples(name, 0, facts.rate * 5);
    const middle = [];
    for (const part of [0.31, 0.62, 0.9]) {
      const from = Math.round(total * part);
      // a reader of its own, so it starts there
      middle.push(error(await new SoundFiles(ask).samples(name, from, from + 4800), from));
    }
    results[name] = {
      ...facts,
      length: whole[0].length,
      whole: error(whole.map((channel) => channel.subarray(0, total)), 0),
      middle: Math.max(...middle),
    };
  }
  return results;
}
`;
const script = async (rest: string) => {
  const built = await build({
    bundle: true,
    write: false,
    platform: "browser",
    stdin: { resolveDir: import.meta.dirname, contents: MEASURE + rest },
  });
  return built.outputFiles[0]?.text ?? "";
};

type Results = Record<
  string,
  { rate: number; channels: number; length: number; whole: number; middle: number }
>;

describe("the browser's decoders", () => {
  const root = mkdtempSync(join(tmpdir(), "kinetic-sounds-"));
  let driver: Driver;
  let alone: Results;
  let exporting: { sounds: Results; other: unknown };
  beforeAll(async () => {
    const files = Object.entries(FILES).map(([name, b]) => [name, b.toString("base64")]);
    const page = await script(`
const files = Object.fromEntries(${JSON.stringify(files)}.map(([n, b]) =>
  [n, Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]));
window.result = measure(async (n, at, length) =>
  ({ size: files[n].length, seconds: 0, bytes: files[n].slice(at, at + length) }));`);
    writeFileSync(join(root, "sounds.js"), page);
    writeFileSync(join(root, "sounds.html"), '<script src="./sounds.js"></script>');

    const dir = join(root, "project");
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const [name, b] of Object.entries(FILES)) writeFileSync(join(dir, "assets", name), b);
    // so long that it can't end before the sounds are read
    const project = timelineProject([], { durationFrames: 20_000 });
    const assets = Object.keys(FILES).map((id) => ({ id, type: "audio", path: `assets/${id}` }));
    writeFileSync(join(dir, "project.json"), JSON.stringify({ ...project, assets }));

    driver = await startDriver();
    alone = await driver.call({
      cmd: "test-video",
      page: pathToFileURL(join(root, "sounds.html")).href,
    });
    exporting = await driver.call({
      cmd: "during-export",
      dir,
      out: join(root, "out.mp4"),
      script: await script(`
window.result = new Promise((done, failed) => window.hostApi.onJob((job) => {
  if (job.type !== "export") return;
  const ask = (n, at, length) => window.hostApi.sound(job.jobId, n, at, length);
  Promise.all([measure(ask), ask("other.mp3", 0, 1)])
    .then(([sounds, other]) => done({ sounds, other }), failed);
}));`),
    });
  });
  afterAll(async () => {
    await driver?.quit();
    removeTestDir(root);
  });

  // The error of 48 kbit/s MP3 is 5% (8% in a stretch), of AAC 1% (2%). One sample too early or
  // too late is 13%.
  it.each([
    ["tone.mp3", 44_100, 1, 154_350, 0.1],
    ["tone.m4a", 44_100, 1, 154_350, 0.05],
    ["tone.wav", 48_000, 2, 144_100, 1e-4],
  ])("%s has the samples it was made of, each at its place", (name, rate, channels, made, most) => {
    for (const r of [alone[name], exporting.sounds[name]]) {
      expect(r).toMatchObject({ rate, channels });
      expect(r?.whole).toBeLessThan(most);
      expect(r?.middle).toBeLessThan(most);
      // encoders fill up the last packet, and may add one
      expect(r?.length).toBeGreaterThanOrEqual(made);
      expect(r?.length).toBeLessThan(made + 2304);
    }
  });

  it("an export's page gets no sound that isn't its project's", () => {
    expect(exporting.other).toEqual({ reason: "missing" });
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
