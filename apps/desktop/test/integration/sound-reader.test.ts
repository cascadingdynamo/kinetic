/**
 * Sounds decoded by the browser's own decoders in the reader's workers (Node has neither), compared
 * with the samples they were made from: in the export's page, which asks main for the pieces while
 * it exports, and in the app's page, which asks with a waveform's token. And a file made to keep
 * its reader busy, which must not hold up the page.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { box, m4aBoxes, putInto } from "../helpers/media-files.js";
import { soundFixture, wavFile } from "../helpers/sound-bytes.js";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const FILES = {
  "tone.mp3": soundFixture("tone.mp3"),
  "tone.m4a": soundFixture("tone.m4a"),
  "tone.wav": wavFile(48_000 * 3 + 100, { rate: 48_000, channels: 2 }),
};

/** An M4A of 8 MB with 700,000 titles, each only a header that claims a text: main reads past them,
    the library goes through them for longer than the reader waits. */
const BUSY = (() => {
  const title = box("\u00a9nam", Buffer.from([0xff, 0xff, 0, 0]));
  const titles = box("udta", Buffer.alloc(title.length * 700_000, title));
  return putInto(m4aBoxes({ seconds: 5 }), ["moov", "trak"], titles);
})();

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
      const own = new SoundFiles(ask);
      middle.push(error(await own.samples(name, from, from + 4800), from));
      own.close();
    }
    all.close();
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

// The error of 48 kbit/s MP3 is 5% (8% in a stretch), of AAC 1% (2%). One sample too early or
// too late is 13%.
const EXPECTED = [
  ["tone.mp3", 44_100, 1, 154_350, 0.1],
  ["tone.m4a", 44_100, 1, 154_350, 0.05],
  ["tone.wav", 48_000, 2, 144_100, 1e-4],
] as const;
function expectSounds(sounds: Results) {
  for (const [name, rate, channels, made, most] of EXPECTED) {
    const r = sounds[name];
    expect(r, name).toMatchObject({ rate, channels });
    expect(r?.whole, name).toBeLessThan(most);
    expect(r?.middle, name).toBeLessThan(most);
    // encoders fill up the last packet, and may add one
    expect(r?.length, name).toBeGreaterThanOrEqual(made);
    expect(r?.length, name).toBeLessThan(made + 2304);
  }
}
const audio = (ids: string[]) => ids.map((id) => ({ id, type: "audio", path: `assets/${id}` }));

describe("in an export's page", () => {
  const root = mkdtempSync(join(tmpdir(), "kinetic-sounds-"));
  let driver: Driver;
  let exporting: { sounds: Results; other: unknown };
  beforeAll(async () => {
    const dir = join(root, "project");
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const [name, b] of Object.entries(FILES)) writeFileSync(join(dir, "assets", name), b);
    // so long that it can't end before the sounds are read
    const project = timelineProject([], { durationFrames: 20_000 });
    writeFileSync(
      join(dir, "project.json"),
      JSON.stringify({ ...project, assets: audio(Object.keys(FILES)) }),
    );
    driver = await startDriver();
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

  it("each sound has the samples it was made of, each at its place", () => {
    expectSounds(exporting.sounds);
  });

  it("it gets no sound that isn't its project's", () => {
    expect(exporting.other).toEqual({ reason: "missing" });
  });
});

describe("in the app's page", () => {
  const { project, openTimeline } = timelineWindows();
  const open = (files: Record<string, Buffer>) => {
    const dir = project({
      ...timelineProject([
        {
          id: "a",
          name: "Music",
          kind: "audio",
          clips: [{ id: "s", asset: "tone.mp3", from: 0, duration: 60 }],
        },
      ]),
      assets: audio(Object.keys(files)),
    });
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const [name, b] of Object.entries(files)) writeFileSync(join(dir, "assets", name), b);
    return { dir, app: openTimeline(dir) };
  };

  it("sounds are right, and a file that keeps its worker busy holds up neither the page nor them", async () => {
    const a = await open({ ...FILES, "busy.m4a": BUSY }).app;
    await a.ui(
      `${await script(`
const p = ${STORE}.project;
const ask = (n, at, length) =>
  window.kinetic.project.soundPiece(p.waveSources[n], at, length, p.sessionId);
window.soundResult = null;
(async () => {
  const sounds = await measure(ask);
  // the longest time in which the page did nothing else
  let last = performance.now(), gap = 0;
  const clock = setInterval(() => {
    gap = Math.max(gap, performance.now() - last);
    last = performance.now();
  }, 10);
  const all = new SoundFiles(ask);
  let over = false;
  const busy = all.facts("busy.m4a").then(() => "it opened", (e) => e.problem).finally(() => {
    over = true;
  });
  const [other] = await all.samples("tone.wav", 48000, 48100);
  const meanwhile = !over && other.length;
  const problem = await busy;
  clearInterval(clock);
  const [after] = await all.samples("tone.wav", 0, 100);
  all.close();
  return { sounds, problem, meanwhile, after: after.length, gap };
})().then((r) => { window.soundResult = r; }, (e) => { window.soundResult = { error: String(e) }; });`)};0`,
    );
    await a.waitFor("window.soundResult !== null", { label: "the sounds read", timeoutMs: 60_000 });
    const r = (await a.ui("window.soundResult")) as { sounds: Results; gap: number };
    expect(r).toMatchObject({ problem: "unreadable", meanwhile: 100, after: 100 });
    expectSounds(r.sounds);
    // the file's own work takes more than 5 s
    expect(r.gap).toBeLessThan(2500);
  });

  it("closing the project ends the workers of its sounds, one in the middle of its work too", async () => {
    const long = wavFile(48_000 * 20, { rate: 48_000, channels: 2 });
    const names = ["1.wav", "2.wav", "3.wav"];
    const sounds = Object.fromEntries(names.map((name) => [name, long]));
    const a = await open({ ...sounds, "tone.mp3": FILES["tone.mp3"], "busy.m4a": BUSY }).app;
    await a.ui(
      `${await script(`
const p = ${STORE}.project;
const ask = (n, at, length) =>
  window.kinetic.project.soundPiece(p.waveSources[n], at, length, p.sessionId);
const live = new Set();
class Counted extends Worker {
  constructor(...how) { super(...how); live.add(this); }
  terminate() { live.delete(this); super.terminate(); }
}
const all = new SoundFiles(ask, () => new Counted("sound-worker.js", { type: "module" }));
const names = ${JSON.stringify(names)};
const how = (work) => work.then(() => "it was read", (e) => e.name);
window.sounds = {
  live: () => live.size,
  start: async () => {
    await Promise.all(names.map((name) => all.facts(name)));
    window.sounds.busy = how(all.facts("busy.m4a"));
    return live.size;
  },
  // far from what was read, so main is asked
  after: () => Promise.all(names.map((name) => how(all.samples(name, 900000, 900100)))),
  end: async () => { all.close(); return [await window.sounds.busy, live.size]; },
};`)};0`,
    );
    expect(await a.ui("window.sounds.start()")).toBe(4);
    await a.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    await a.waitFor(`!${STORE}.project`, { label: "the project closed" });
    expect(await a.ui("window.sounds.after()")).toEqual(Array(3).fill("AbortError"));
    // the one that is busy asks for nothing, so whoever reads the sounds ends it
    expect(await a.ui("window.sounds.live()")).toBe(1);
    expect(await a.ui("window.sounds.end()")).toEqual(["AbortError", 0]);
  });

  it("it gets pieces of its project's sounds, and none for another token", async () => {
    const { dir, app } = open({ "tone.mp3": FILES["tone.mp3"] });
    const a = await app;
    const ask = (source: string, session = "p.sessionId") =>
      a.ui(`(async () => {
        const p = ${STORE}.project;
        const piece = await window.kinetic.project.soundPiece(${source}, 100, 50, ${session});
        return piece?.bytes ? { ...piece, bytes: [...piece.bytes] } : piece;
      })()`);
    expect(await ask("p.waveSources['tone.mp3']")).toMatchObject({
      size: FILES["tone.mp3"].length,
      format: "MP3",
      bytes: [...FILES["tone.mp3"].subarray(100, 150)],
    });
    expect(await ask(JSON.stringify(join(dir, "assets", "tone.mp3")))).toEqual({
      reason: "changed",
    });
    expect(await ask("p.waveSources['tone.mp3']", "p.sessionId + 1")).toBeNull();
  });
});
