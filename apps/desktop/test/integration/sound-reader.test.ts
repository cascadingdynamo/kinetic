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
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  EncodedAudioPacketSource,
  type EncodedPacket,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { box, m4aBoxes, putInto, u32 } from "../helpers/media-files.js";
import { soundFixture, wavFile } from "../helpers/sound-bytes.js";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const FILES = {
  "tone.mp3": soundFixture("tone.mp3"),
  "tone.m4a": soundFixture("tone.m4a"),
  "tone-he.m4a": soundFixture("tone-he.m4a"),
  "bright-he2.m4a": soundFixture("bright-he2.m4a"),
  "tone.wav": wavFile(48_000 * 3 + 100, { rate: 48_000, channels: 2 }),
};

/** An M4A of 8 MB with 700,000 titles, each only a header that claims a text: main reads past them,
    the library goes through them for longer than the reader waits. */
const BUSY = (() => {
  const title = box("\u00a9nam", Buffer.from([0xff, 0xff, 0, 0]));
  const titles = box("udta", Buffer.alloc(title.length * 700_000, title));
  return putInto(m4aBoxes({ seconds: 5 }), ["moov", "trak"], titles);
})();

/** The packets of tone.m4a 20 times, 70 seconds, with their times in steps of 1/`scale`. `sloppy`:
    what is added to the time of packet `i`, in seconds. */
async function longM4a(scale: number, sloppy = (_: number) => 0): Promise<Buffer> {
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(FILES["tone.m4a"]) });
  const track = await input.getPrimaryAudioTrack();
  const decoderConfig = await track?.getDecoderConfig();
  if (!track || !decoderConfig) throw new Error("no sound");
  const packets: EncodedPacket[] = [];
  for await (const packet of new EncodedPacketSink(track).packets()) packets.push(packet);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const source = new EncodedAudioPacketSource("aac");
  output.addAudioTrack(source);
  await output.start();
  const total = packets.length * 20;
  for (let i = 0; i < total; i++) {
    const packet = packets[i % packets.length]?.clone({
      timestamp: (i * 1024) / 44_100,
      duration: 1024 / 44_100,
    });
    if (packet) await source.add(packet, { decoderConfig });
  }
  await output.finalize();
  const file = Buffer.from(target.buffer ?? new ArrayBuffer(0));
  // its index stands last, so a longer table in it moves nothing
  const time = (i: number) => Math.round(((i * 1024) / 44_100 + sloppy(i)) * scale);
  const lasts = Array.from({ length: total }, (_, i) => [u32(1), u32(time(i + 1) - time(i))]);
  file.writeUInt32BE(scale, file.lastIndexOf("mdhd") + 16);
  file.write("free", file.lastIndexOf("stts"));
  const table = box("stts", u32(0), u32(total), ...lasts.flat());
  return putInto(file, ["moov", "trak", "mdia", "minf", "stbl"], table);
}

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
    // the file's own work takes more than 5 s, for each of its two workers
    console.info(`the page was held up for at most ${Math.round(r.gap)} ms`);
    expect(r.gap).toBeLessThan(2500);
  });

  it("HE-AAC is on time to the sample, and at every second's border as from the start", async () => {
    const a = await open(FILES).app;
    await a.ui(
      `${await script(`
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from "mediabunny";
const p = ${STORE}.project;
const ask = (n, at, length) =>
  window.kinetic.project.soundPiece(p.waveSources[n], at, length, p.sessionId);
window.soundResult = null;
const read = async (name, from, to) => {
  const own = new SoundFiles(ask);
  const sound = await own.samples(name, from, to);
  own.close();
  return sound;
};
// all packets through one decoder that never starts anew, without the lead-in and the decoder's delay
const straight = async (name) => {
  const { size } = await ask(name, 0, 0);
  const { bytes } = await ask(name, 0, size);
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) });
  const track = await input.getPrimaryAudioTrack();
  const out = [[], []];
  const decoder = new AudioDecoder({
    output: (s) => {
      for (const [c, channel] of out.entries()) {
        const part = new Float32Array(s.numberOfFrames);
        s.copyTo(part, { format: "f32-planar", planeIndex: Math.min(c, s.numberOfChannels - 1) });
        for (const v of part) channel.push(v);
      }
      s.close();
    },
    error: (e) => { window.soundResult = { error: String(e) }; },
  });
  decoder.configure(await track.getDecoderConfig());
  for await (const packet of new EncodedPacketSink(track).packets())
    decoder.decode(packet.toEncodedAudioChunk());
  await decoder.flush();
  return out.map((channel) => channel.slice(2112 * 2 + 962));
};
// the tones and clicks of bright-he2.m4a that both channels have, without its treble
const click = (t) => 0.4 * Math.exp(-((t % 0.5) * 400)) * Math.sin(2 * Math.PI * 3000 * (t % 0.5));
const bright = (i) => {
  const t = i / 44100;
  return 0.12 * Math.sin(2 * Math.PI * 330 * t) + 0.12 * Math.sin(2 * Math.PI * 523 * t) +
    click(t) + click(t + 0.21);
};
// by how many samples it comes later than what it was made of: where the two are most alike
const lateBy = (sound, made) => {
  const [from, to, most] = [60000, 90000, 5000];
  const all = Float32Array.from({ length: to + most }, (_, i) => made(i));
  let best = { like: -1 };
  for (let late = -most; late <= most; late++) {
    let both = 0, square = 0;
    for (let i = from; i < to; i += 2) {
      both += sound[i] * all[i - late];
      square += all[i - late] ** 2;
    }
    if (both / Math.sqrt(square) > best.like) best = { like: both / Math.sqrt(square), late };
  }
  return best.late;
};
// how many dB what "of" makes of 20 ms is louder or softer in one than in the other, at most.
// The decoder's own noise depends on where it started, so samples can't be compared.
const apart = (one, other, of) => {
  let most = 0;
  for (let at = 882; at + 882 <= 44100 * 7; at += 882) {
    let [a, b] = [1e-6, 1e-6];
    for (let i = at; i < at + 882; i++) {
      a += of(one, i) ** 2;
      b += of(other, i) ** 2;
    }
    most = Math.max(most, Math.abs(10 * Math.log10(a / b)));
  }
  return most;
};
(async () => {
  const [tones, both] = [await read("tone-he.m4a", 0, 44100 * 9), await read("bright-he2.m4a", 0, 44100 * 9)];
  let unlike = 0;
  for (const [name, whole] of [["tone-he.m4a", tones], ["bright-he2.m4a", both]])
    for (const from of [30000, 44100, 100000, 44100 * 3]) {
      const part = await read(name, from, from + 5000);
      for (const [c, channel] of part.entries())
        channel.forEach((v, i) => { unlike = Math.max(unlike, Math.abs(v - whole[c][from + i])); });
    }
  const once = await straight("bright-he2.m4a");
  return {
    late: [lateBy(tones[0], tone), lateBy(both[0].map((v, i) => v + both[1][i]), bright)],
    unlike,
    stereo: apart(both, once, ([left, right], i) => left[i] - right[i]),
    treble: apart(both, once, ([left], i) => left[i] - left[i - 1]),
  };
})().then((r) => { window.soundResult = r; }, (e) => { window.soundResult = { error: String(e) }; });`)};0`,
    );
    await a.waitFor("window.soundResult !== null", { label: "the sounds read", timeoutMs: 60_000 });
    const r = (await a.ui("window.soundResult")) as Record<string, number>;
    console.info("HE-AAC", JSON.stringify(r));
    // 962 samples are the decoder's delay: another decoder may have another
    expect(r.late).toEqual([0, 0]);
    expect(r.unlike).toBeLessThan(1e-3);
    // with a second of packets before each border, the 7th has no stereo: 70 dB and 10 dB
    expect(r.stereo).toBeLessThan(3);
    expect(r.treble).toBeLessThan(3);
  });

  it("the browser gives the sound of each packet in turn, with the time it was given", async () => {
    const names = ["tone.mp3", "tone.m4a", "tone-he.m4a"] as const;
    const a = await open(FILES).app;
    await a.ui(
      `${await script(`
import { serveSound } from "../../src/worker/sound-decoder.js";
const p = ${STORE}.project;
const ask = (n, at, length) =>
  window.kinetic.project.soundPiece(p.waveSources[n], at, length, p.sessionId);
window.soundResult = null;
const Real = AudioDecoder;
let rows;
window.AudioDecoder = class extends Real {
  constructor({ output, error }) {
    const row = [];
    rows.push(row);
    super({ error, output: (s) => { row.push([s.timestamp, s.numberOfFrames, s.sampleRate]); output(s); } });
  }
};
// the worker's code in the page, where its decoder can be watched
const here = () => {
  const page = { onmessage: null, onerror: null, terminate() {} };
  const port = { onmessage: null, postMessage: (data) => setTimeout(() => page.onmessage?.({ data })) };
  page.postMessage = (data) => setTimeout(() => port.onmessage?.({ data }));
  serveSound(port);
  return page;
};
(async () => {
  const result = {};
  for (const name of ${JSON.stringify(names)}) {
    rows = [];
    const sounds = new SoundFiles(ask, here);
    // from the middle first
    await sounds.samples(name, 44100 * 2, 44100 * 3);
    await sounds.samples(name, 0, 44100 * 4);
    sounds.close();
    result[name] = rows;
  }
  return result;
})().then((r) => { window.soundResult = r; }, (e) => { window.soundResult = { error: String(e) }; });`)};0`,
    );
    await a.waitFor("window.soundResult !== null", { label: "the sounds read", timeoutMs: 60_000 });
    const r = (await a.ui("window.soundResult")) as Record<string, [number, number, number][][]>;
    for (const [name, each] of [
      ["tone.mp3", 1152],
      ["tone.m4a", 1024],
      ["tone-he.m4a", 2048],
    ] as const) {
      expect(r[name]?.length, name).toBeGreaterThan(3);
      for (const row of r[name] ?? [])
        for (const [i, [time, frames, rate]] of row.entries()) {
          expect([frames, rate], name).toEqual([each, 44_100]);
          expect(Math.abs(time - (i * each * 1e6) / 44_100), `${name} ${i}`).toBeLessThan(1000);
        }
    }
  });

  it("an M4A has the same samples whatever the steps of its times, at every second's border", async () => {
    const files = {
      "exact.m4a": await longM4a(44_100),
      "ms.m4a": await longM4a(1000),
      "coarse.m4a": await longM4a(600),
      // each up to 2 ms early or late, and a clock that calls each 23.2 ms "23"
      "early-late.m4a": await longM4a(44_100, (i) => (i % 2 ? 0.0019 : -0.0019)),
      "drift.m4a": await longM4a(1000, (i) => i * (0.023 - 1024 / 44_100)),
      "tone.mp3": FILES["tone.mp3"],
    };
    const a = await open(files).app;
    await a.ui(
      `${await script(`
const p = ${STORE}.project;
const ask = (n, at, length) =>
  window.kinetic.project.soundPiece(p.waveSources[n], at, length, p.sessionId);
window.soundResult = null;
(async () => {
  const read = async (name, from, to) => {
    const own = new SoundFiles(ask);
    const [sound] = await own.samples(name, from, to);
    own.close();
    return sound;
  };
  const unlike = (a, b) => a.length !== b.length ? "length " + b.length : a.findIndex((v, i) => v !== b[i]);
  const names = ["ms.m4a", "coarse.m4a", "early-late.m4a", "drift.m4a"];
  const exact = await read("exact.m4a", 0, 44100 * 100);
  const result = { length: exact.length, loud: exact.some((v) => Math.abs(v) > 0.1), whole: {}, seeks: [] };
  for (const name of names) result.whole[name] = unlike(exact, await read(name, 0, 44100 * 100));
  for (let s = 1; s < 70; s += 6)
    for (const name of ["exact.m4a", ...names]) {
      const from = s * 44100 - 200;
      const at = unlike(exact.subarray(from, from + 400), await read(name, from, from + 400));
      if (at !== -1) result.seeks.push([name, s, at]);
    }
  return result;
})().then((r) => { window.soundResult = r; }, (e) => { window.soundResult = { error: String(e) }; });`)};0`,
    );
    await a.waitFor("window.soundResult !== null", { label: "the sounds read", timeoutMs: 60_000 });
    const r = (await a.ui("window.soundResult")) as { length: number };
    const whole = { "ms.m4a": -1, "coarse.m4a": -1, "early-late.m4a": -1, "drift.m4a": -1 };
    expect(r).toMatchObject({ loud: true, whole, seeks: [] });
    expect(r.length % 1024).toBe(0);
    expect(r.length).toBeGreaterThan(44_100 * 70);
  });

  // the unit tests have Node's ports; Chromium's empty nothing once they notice that nobody is there
  it("released arrays are empty at once, also after many calls", async () => {
    const a = await open({ "tone.mp3": FILES["tone.mp3"] }).app;
    await a.ui(
      `${await script(`
import { release } from "../../src/shared/sound-reader.js";
window.leftOf = (calls) => {
  let left = 0;
  for (let i = 0; i < calls; i++) {
    const pair = [new Float32Array(4800), new Float32Array(4800)];
    release(pair);
    left += pair[0].length + pair[1].length;
  }
  return left;
};`)};0`,
    );
    expect(await a.ui("window.leftOf(1)")).toBe(0);
    expect(await a.ui("window.leftOf(20000)")).toBe(0);
    expect(await a.ui("window.leftOf(1)")).toBe(0);
  });

  it("closing the project ends the workers of its sounds, one in the middle of its work too", async () => {
    const long = wavFile(48_000 * 20, { rate: 48_000, channels: 2 });
    const names = ["1.wav", "2.wav", "3.wav"];
    const sounds = Object.fromEntries(names.map((name) => [name, long]));
    const a = await open({ ...sounds, "tone.mp3": FILES["tone.mp3"], "busy.m4a": BUSY }).app;
    await a.ui(
      `${await script(`
const p = ${STORE}.project;
// what the busy one has of its titles: it is at work once it has them all
let titles = 0;
const atWork = Promise.withResolvers();
// It gets its file only once the project has closed: on a slow disk that takes longer than a worker
// may compute, and the one that takes over would be told that the project is over.
const closed = Promise.withResolvers();
const fromMain = (n, at, length) =>
  window.kinetic.project.soundPiece(p.waveSources[n], at, length, p.sessionId);
let kept;
const keep = async () => {
  const facts = await fromMain("busy.m4a", 0, 0);
  const bytes = new Uint8Array(facts.size);
  for (let at = 0; at < facts.size; at += 1048576)
    bytes.set((await fromMain("busy.m4a", at, Math.min(1048576, facts.size - at))).bytes, at);
  kept = { ...facts, bytes };
};
const ask = async (n, at, length) => {
  if (n !== "busy.m4a") return fromMain(n, at, length);
  await closed.promise;
  if ((titles += length) >= 700000 * 12) atWork.resolve();
  return { ...kept, bytes: kept.bytes.slice(at, at + length) };
};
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
    await Promise.all([keep(), ...names.map((name) => all.facts(name))]);
    window.sounds.busy = how(all.facts("busy.m4a"));
    return live.size;
  },
  work: async () => { closed.resolve(); await atWork.promise; return live.size; },
  // far from what was read, so main is asked
  after: () => Promise.all(names.map((name) => how(all.samples(name, 900000, 900100)))),
  end: async () => { all.close(); return [await window.sounds.busy, live.size]; },
};`)};0`,
    );
    expect(await a.ui("window.sounds.start()")).toBe(4);
    await a.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    await a.waitFor(`!${STORE}.project`, { label: "the project closed" });
    expect(await a.ui("window.sounds.after()")).toEqual(Array(3).fill("AbortError"));
    // the one that is busy asks main for nothing, so whoever reads the sounds ends it
    expect(await a.ui("window.sounds.live()")).toBe(1);
    expect(await a.ui("window.sounds.work()")).toBe(1);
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
