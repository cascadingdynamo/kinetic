/**
 * Sound in the Preview, in the real window with the browser's own decoders and output: what goes
 * to the output is compared, sample for sample, with the engine's mix of the same project read by a
 * reader of its own. A break in the sound counts as a fault unless the player noted that the page or
 * the output had stood still for longer than what it had been given (`held`). Test apps open the
 * output without a device, so nothing is heard. By hand, KINETIC_SOUND_MINUTES=10 plays the first
 * test for that long, in a loop.
 *
 * Chromium drives an output without a device by a timer, and drops each buffer whose turn it missed
 * (`FakeAudioWorker`), so on a starved machine the output itself runs slower than real time. The
 * clock is therefore held against what is heard, that against the output's own time, and the clock
 * against the computer's too when the output kept pace with it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { soundFixture, wavFile } from "../helpers/sound-bytes.js";
import { type AppHarness, clickOn } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const MINUTES = Number(process.env.KINETIC_SOUND_MINUTES ?? 0);
const PLAY_MS = MINUTES * 60_000 || 20_000;

/** Draws for about 0.1 s: the picture skips frames, the sound doesn't. */
const SLOW = `import { defineComponent } from "kinetic";
export default defineComponent({
  name: "Slow",
  props: {},
  draw({ ctx, width }) {
    let x = 0;
    for (let i = 0; i < 6e7; i++) x += Math.sqrt(i);
    ctx.fillRect(0, 0, x > 0 ? width / 2 : 1, 10);
  },
});
`;

const FILES = {
  "tone.wav": wavFile(48_000 * 24, { rate: 48_000, channels: 2 }),
  "tone.mp3": soundFixture("tone.mp3"),
  "tone.m4a": soundFixture("tone.m4a"),
};
type Clip = Record<string, unknown>;
const audio = (id: string, clips: Clip[], more: Clip = {}) => ({
  id,
  name: id,
  kind: "audio",
  clips,
  ...more,
});

/** What the page notes and works out. `compare` takes the blocks since the last anchor. */
const PAGE = `
import { mixSound, resolveSound, soundNeeds } from "@kinetic/engine";
import { SoundFiles } from "../../src/shared/sound-reader.js";
import { soloView } from "../../src/shared/solo.js";
import { partsAt } from "../../src/ui/preview/sound/played.js";
import { LOST_MS } from "../../src/ui/preview/sound/play-clock.js";
import { blocksTo } from "../../src/ui/preview/sound/output.js";
const { store, sound } = window.__kineticPreview;
const project = () => store.getState().project;
let runs = [];
sound.watch = (b) => {
  if (b.pos === 0 || runs.length === 0) runs.push([]);
  runs.at(-1).push({ at: b.at, pos: b.pos, step: b.step, late: b.late, held: b.held,
    left: b.mix.left.slice(), right: b.mix.right.slice(), given: [b.left.slice(), b.right.slice()] });
};
let times = [];
const look = () => {
  const { output, base } = sound;
  // what is heard, before the clock: a buffer that comes in between must not put the clock behind it
  const at = output?.heard()?.at ?? 0;
  // the output's own time, which the clock doesn't read
  const own = (output?.time() ?? 0) / 48;
  times.push([performance.now(), sound.elapsed(), output, own, at, base / 48]);
  requestAnimationFrame(look);
};
requestAnimationFrame(look);
const files = new SoundFiles((n, at, length) =>
  window.kinetic.project.soundPiece(n, at, length, project().sessionId));
const mixOf = async (items, start, length) => {
  const [readers, got] = [new Map(), new Map()];
  for (const { asset } of items) {
    const name = project().waveSources[asset];
    const { rate } = await files.facts(name);
    readers.set(asset, { rate, read: (from, to) => got.get(asset + from + "-" + to) ?? null });
  }
  for (const need of soundNeeds(items, readers, start, length))
    got.set(need.item.asset + need.from + "-" + need.to,
      await files.samples(project().waveSources[need.item.asset], need.from, need.to));
  return mixSound(items, readers, start, length);
};
window.heard = {
  forget: () => { runs = []; times = []; },
  blocks: () => runs.at(-1)?.length ?? 0,
  times: () => {
    let back = 0;
    for (let i = 1; i < times.length; i++) if (times[i][1] < times[i - 1][1]) back++;
    // from where the sound leads on: \`base\` is the place in the output that belongs to time 0
    const start = times.findIndex((row) => row[1] > 0 && Number.isFinite(row[5]));
    if (start < 0) throw new Error("the clock never ran with the sound");
    const moving = times.slice(start);
    const [first, last] = [moving[0], moving.at(-1)];
    // the first look falls anywhere between two buffers, so the clock may be ahead by then
    const lead = first[1] - (first[4] - first[5]);
    // \`given\`: how far what is heard came, a new output counted on from the last (\`own\`: the same
    // of its own time). While it stands still for LOST_MS or more the computer's clock leads:
    // \`alone\` is that time, never too short
    let [given, own, alone, since, outputs, behind, ahead] = [0, 0, 0, first[0], 1, 0, 0];
    // how far what is heard strays from the output's own time: the clock goes by what is heard, so
    // the two could be wrong together
    let apart = 0;
    for (let i = 1; i < moving.length; i++) {
      const [before, row] = [moving[i - 1], moving[i]];
      let still = row[0] - since;
      if (still < LOST_MS) still = 0;
      if (row[2] === before[2]) own += row[3] - before[3];
      else outputs++;
      apart = Math.max(apart, Math.abs(row[3] - row[4] - (first[3] - first[4])));
      if (row[2] === before[2] && row[4] !== before[4]) {
        given += row[4] - before[4];
        alone += still;
        still = 0;
        since = before[0];
      }
      const played = lead + row[1] - first[1];
      behind = Math.max(behind, given - played);
      ahead = Math.max(ahead, played - given - alone - still);
    }
    const wall = last[0] - first[0];
    return { back, drift: last[1] - first[1] - wall, output: own - wall, outputs, behind, ahead, apart };
  },
  // with an asset: that one played by itself, whole
  compare: async (played, solo = [], asset) => {
    const run = runs.at(-1);
    let items = resolveSound(soloView(project().load.project, solo));
    if (asset) {
      const { seconds } = await window.kinetic.project.soundPiece(project().waveSources[asset], 0, 0, project().sessionId);
      const end = Math.ceil(seconds * 48000);
      items = [{ clipId: asset, asset, start: 0, end, contentStart: 0, volume: 1 }];
    }
    const out = { blocks: run.length, missing: (items[0]?.end ?? 0) - run.reduce((n, b) => n + b.left.length, 0), first: run[0].pos, late: 0, wrong: 0, gaps: 0, steps: 0, held: 0, loud: 0 };
    for (const [i, b] of run.entries()) {
      const before = run[i - 1];
      if (b.held) out.held++;
      else if (before) {
        if (b.at !== before.at + before.left.length) out.gaps++;
        if (b.at - b.pos !== before.at - before.pos) out.gaps++;
        if (!b.late && !before.late && (b.step[0] || b.step[1])) out.steps++;
      }
      // what the output was given is the mix, and the step before it fading out
      for (const [c, mix] of [b.left, b.right].entries())
        for (let s = 0; s < mix.length; s++) {
          const fade = s < 240 ? b.step[c] * (1 - (s + 1) / 240) : 0;
          if (Math.abs(b.given[c][s] - mix[s] - fade) > 1e-6) out.wrong++;
        }
      if (b.late) { out.late++; continue; }
      let at = 0;
      for (const { start, length } of partsAt({ fps: project().fps, loop: false, ...played }, b.pos, b.left.length)) {
        const mix = await mixOf(items, start, length);
        for (let s = 0; s < length; s++, at++) {
          if (mix.left[s] !== b.left[at] || mix.right[s] !== b.right[at]) out.wrong++;
          if (Math.abs(b.left[at]) > 0.01) out.loud++;
        }
      }
    }
    return out;
  },
  // a number for what an export of the project would mix of its 1 second from second 2 on
  exported: async (doc) => {
    const { left, right } = await mixOf(resolveSound(doc), 96000, 48000);
    let n = 0;
    for (const side of [left, right]) for (const x of side) n = (n * 31 + Math.round(x * 1e6)) | 0;
    return n;
  },
  // what the output makes of a press of Mute, of the next, and of two within 3 ms, on a sound that
  // is 1 throughout. Without a device
  mute: async () => {
    const context = new OfflineAudioContext(2, 48000, 48000);
    const out = blocksTo(context);
    const ones = () => new Float32Array(48000).fill(1);
    out.play(0, ones(), ones());
    for (const [at, on] of [[12032, true], [24064, false], [36096, true], [36224, false]])
      context.suspend(at / 48000).then(() => { out.mute(on, at); return context.resume(); });
    const line = (await context.startRendering()).getChannelData(1);
    const most = (from, to, f) => line.subarray(from, to).reduce((m, x, i) => Math.max(m, f(x, i)), 0);
    return {
      before: most(0, 12032, (x) => Math.abs(1 - x)),
      muted: most(12032 + 1440, 24064, Math.abs),
      back: most(24064 + 1440, 36096, (x) => Math.abs(1 - x)),
      end: line.at(-1),
      step: most(1, 48000, (x, i) => Math.abs(x - line[i])),
    };
  },
  // what the output makes of a drag: all that is ahead is cut and given anew every 16 ms, as it
  // renders. Without a device; the furthest any sample of either side is from what was meant
  drag: async () => {
    const context = new OfflineAudioContext(2, 96000, 48000);
    const out = blocksTo(context);
    const want = [new Float32Array(96000), new Float32Array(96000)];
    const noise = () => Float32Array.from({ length: 4800 }, () => Math.random() - 0.5);
    for (let q = 0; q < 60; q++) {
      const now = q * 768;
      const change = () => {
        // never the same place within a sample, sometimes sooner than the last cut
        const from = now + 1440 + ((q * 1009) % 4800);
        out.cut(from);
        for (const side of want) side.fill(0, from);
        for (let i = 0; i < 5; i++) {
          const sides = [noise(), noise()];
          out.play(from + i * 4800, ...sides);
          for (const c of [0, 1]) want[c].set(sides[c], from + i * 4800);
        }
      };
      if (q === 0) change();
      else context.suspend(now / 48000).then(() => { change(); return context.resume(); });
    }
    const got = await context.startRendering();
    return Math.max(...want.map((side, c) => {
      const heard = got.getChannelData(c);
      return side.reduce((most, v, i) => Math.max(most, Math.abs(v - heard[i])), 0);
    }));
  },
};`;

describe("sound in the Preview", () => {
  const { project, openTimeline } = timelineWindows();
  const open = async (
    tracks: Clip[],
    o: { files?: Record<string, Buffer>; slow?: boolean; solo?: string[] } = {},
  ) => {
    const files = { ...FILES, ...o.files };
    const slow = { id: "slow", component: "Slow", from: 0, duration: 700, props: {} };
    const visual = { id: "v", name: "Picture", kind: "visual", clips: o.slow ? [slow] : [] };
    const dir = project({
      ...timelineProject([visual, ...tracks], { durationFrames: 720 }),
      assets: Object.keys(files).map((id) => ({ id, type: "audio", path: `assets/${id}` })),
    });
    mkdirSync(join(dir, "assets"), { recursive: true });
    mkdirSync(join(dir, "components"), { recursive: true });
    for (const [name, b] of Object.entries(files)) writeFileSync(join(dir, "assets", name), b);
    if (o.solo) {
      const values = { "kinetic.timeline.solo": o.solo };
      mkdirSync(join(dir, ".kinetic"), { recursive: true });
      writeFileSync(join(dir, ".kinetic", "prefs.json"), JSON.stringify({ version: 2, values }));
    }
    if (o.slow) writeFileSync(join(dir, "components", "Slow.tsx"), SLOW);
    // the size given, so that a smaller screen (Windows CI) does not put Mute in More
    const a = await openTimeline(dir, true, [1280, 800]);
    const built = await build({
      bundle: true,
      write: false,
      platform: "browser",
      stdin: { resolveDir: import.meta.dirname, contents: PAGE },
    });
    await a.ui(`${built.outputFiles[0]?.text ?? ""};0`);
    return a;
  };
  /** Waits until this run has given the output `n` blocks. */
  const blocks = (a: AppHarness, n: number, timeoutMs = 30_000) =>
    a.waitFor(`window.heard.blocks() >= ${n}`, { label: `${n} blocks of sound`, timeoutMs });
  const compare = (a: AppHarness, played: Record<string, unknown>, solo: string[] = []) =>
    a.ui(`window.heard.compare(${JSON.stringify(played)}, ${JSON.stringify(solo)})`) as Promise<
      Record<"blocks" | "first" | "late" | "wrong" | "gaps" | "steps" | "held" | "loud", number>
    >;
  const EXACT = { wrong: 0, gaps: 0, steps: 0 };
  const MUSIC = audio("music", [
    { id: "wav", asset: "tone.wav", from: 0, duration: 700, volume: 0.6 },
  ]);
  const OTHERS = audio("others", [
    { id: "mp3", asset: "tone.mp3", from: 45, duration: 90, offset: 5 },
    { id: "m4a", asset: "tone.m4a", from: 150, duration: 100, volume: 1.5 },
  ]);

  it(
    "playback stays in step: a slow component never changes a sample or the clock",
    async () => {
      const a = await open([MUSIC, OTHERS], { slow: true });
      if (MINUTES) await a.ui(`${STORE}.setLoop(true)`);
      // what is measured begins with Play
      await a.ui(`window.heard.forget(), ${STORE}.play(), 0`);
      // a hang bound: an output at a fifth of its speed needs 100 s for these 20
      await blocks(a, PLAY_MS / 100, PLAY_MS + 160_000);
      const times = (await a.ui("window.heard.times()")) as Record<
        "back" | "drift" | "output" | "outputs" | "behind" | "ahead" | "apart",
        number
      >;
      await a.ui(`${STORE}.pause()`);
      const r = await compare(a, { frame: 0, lo: 0, hi: 719, loop: MINUTES > 0 });
      console.info(
        `${r.blocks} blocks, late: ${r.late}, held up: ${r.held}, drift against the computer's clock: ${times.drift} ms, the output's own: ${times.output} ms (${times.outputs} opened); against the output, at most ${times.behind} ms behind and ${times.ahead} ms ahead; what is heard, at most ${times.apart} ms from the output's own time`,
      );
      expect(r).toMatchObject(EXACT);
      expect(r.loud).toBeGreaterThan(48_000);
      // a cold disk may take longer than Play waits
      expect(r.late).toBeLessThan(10);
      expect(times.back).toBe(0);
      // the computer's clock leads until a slow start has its sound, so the two may differ a little
      const near = 150 + MINUTES * 60;
      // both are read from the output, which goes on by a whole buffer (21 ms) at once
      expect(times.apart).toBeLessThan(100);
      // whatever the output's speed, the clock goes with it: between two buffers it goes on by
      // itself for LOST_MS (250) at most, and never faster than the computer's. It is never behind
      // what is heard, but by a buffer (21 ms) where page and output both stood still that long
      expect(times.behind).toBeLessThan(50);
      expect(times.ahead).toBeLessThan(250 + near);
      expect(times.drift).toBeLessThan(near);
      // an output that kept pace leaves the clock no excuse
      if (Math.abs(times.output) < near) expect(times.drift).toBeGreaterThan(-near);
    },
    240_000 + PLAY_MS * 2,
  );

  it("a seek starts at the exact sample, into the middle of an MP3 and an M4A too", async () => {
    const a = await open([MUSIC, OTHERS]);
    await a.ui(`${STORE}.play()`);
    await blocks(a, 3);
    const seek = async (frame: number) => {
      await a.ui(`window.heard.forget(), ${STORE}.setFrame(${frame}), 0`);
      await blocks(a, 8);
      const r = await compare(a, { frame, lo: 0, hi: 719 });
      expect(r, `frame ${frame}`).toMatchObject(EXACT);
      return r;
    };
    const FRAMES = [77, 203, 391, 60];
    for (const frame of FRAMES) await seek(frame);
    // now all is decoded: nothing is late, unless the machine was held up just then
    for (const frame of FRAMES) {
      let r = await seek(frame);
      for (let i = 0; i < 2 && r.first + r.late > 0; i++) r = await seek(frame);
      expect(r, `frame ${frame} again`).toMatchObject({ first: 0, late: 0 });
    }
    // paused: nothing more goes out
    await a.ui(`${STORE}.pause(), window.heard.forget(), 0`);
    await a.ui(`${STORE}.setFrame(100)`);
    await a.settle();
    expect(await a.ui("window.heard.blocks()")).toBe(0);
  }, 120_000);

  it("a loop keeps its length: each round of a short range at 7 fps from its exact sample", async () => {
    const a = await open([MUSIC, OTHERS]);
    await a.ui(`(() => {
      const s = ${STORE};
      const doc = structuredClone(s.project.load.project);
      doc.settings.fps = 7;
      s.showDocument(doc);
      s.setLoop(true);
      s.setFrame(50);
      return 0; })()`);
    const run = (id: string) =>
      a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
    await run("playback.setIn");
    await a.ui(`${STORE}.setFrame(52)`);
    await run("playback.setOut");
    await a.ui(`window.heard.forget(), ${STORE}.setFrame(50), ${STORE}.play(), 0`);
    await blocks(a, 60);
    const r = await compare(a, { frame: 50, lo: 50, hi: 52, loop: true });
    expect(r).toMatchObject(EXACT);
    expect(r.loud).toBeGreaterThan(10_000);
  }, 120_000);

  it("solo is what is heard, and an unreadable sound is in Live Checks", async () => {
    const bad = audio("bad", [{ id: "x", asset: "bad.mp3", from: 0, duration: 60 }]);
    const a = await open([MUSIC, OTHERS, bad], {
      solo: ["others"],
      files: { "bad.mp3": Buffer.from("this is no sound".repeat(500)) },
    });
    await a.waitFor(`${STORE}.soundProblems.length > 0`, { label: "the check", timeoutMs: 30_000 });
    expect(await a.ui(`${STORE}.soundProblems.map((p) => [p.code, p.severity])`)).toEqual([
      ["unreadable-asset-file", "error"],
    ]);
    await a.ui(`${STORE}.setFrame(50), ${STORE}.play(), 0`);
    await blocks(a, 10);
    const all = await compare(a, { frame: 50, lo: 0, hi: 719 }, ["others"]);
    expect(all).toMatchObject(EXACT);
  }, 120_000);

  it("Mute Preview Sound changes neither the blocks, the clock, the project file nor an export's mix", async () => {
    const a = await open([MUSIC, OTHERS]);
    const { dir } = (await a.ui(`({ dir: ${STORE}.project.dir })`)) as { dir: string };
    const state = async () => {
      await a.whenSettled();
      const file = readFileSync(join(dir, "project.json"), "utf8");
      return {
        file,
        history: await a.ui("window.__kineticTest.history.entries().length"),
        mix: await a.ui(`window.heard.exported(${file})`),
      };
    };
    const before = await state();
    expect(before.mix).not.toBe(0);
    await a.ui(`window.heard.forget(), ${STORE}.play(), 0`);
    await blocks(a, 5);
    const button = "[data-transport=mute]";
    const pressed = (on: boolean) =>
      a.waitFor(`document.querySelector('${button}').getAttribute('aria-pressed') === '${on}'`, {
        label: on ? "muted" : "heard again",
      });
    await clickOn(a, button);
    await pressed(true);
    await blocks(a, 15);
    await clickOn(a, button);
    await pressed(false);
    await blocks(a, 25);
    await clickOn(a, button);
    await pressed(true);
    await a.ui(`${STORE}.pause()`);
    expect(await compare(a, { frame: 0, lo: 0, hi: 719 })).toMatchObject(EXACT);
    expect(await a.ui("window.heard.times().back")).toBe(0);
    // still muted
    expect(await state()).toEqual(before);
  }, 120_000);

  it("an asset played by itself is its file, whole, while the Preview is muted; then the project again", async () => {
    const a = await open([MUSIC]);
    const muted = () => a.ui("window.__kineticPreview.sound.muted");
    await a.ui("window.__kineticTest.api.runCommand('playback.mute').then(() => 0)");
    await a.ui(`${STORE}.play()`);
    await blocks(a, 5);
    expect(await muted()).toBe(true);
    // on no clip, and an MP3: read from its start
    await a.ui(`window.heard.forget(), ${STORE}.playAsset("tone.mp3")`);
    expect(await muted()).toBe(false);
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    await a.waitFor(`${STORE}.playingAsset === null`, { label: "its end", timeoutMs: 60_000 });
    expect(await muted()).toBe(true);
    const own = (await a.ui(
      'window.heard.compare({ frame: 0, fps: 48000 }, [], "tone.mp3")',
    )) as Record<string, number>;
    expect(own.first, "the first sample of the asset that went to the output").toBe(0);
    expect(own).toMatchObject({ ...EXACT, missing: 0 });
    expect(own.loud).toBeGreaterThan(10_000);
    // nothing more goes out until the next Play, which is the project's sound, muted as before
    await a.ui(`window.heard.forget(), ${STORE}.setFrame(30), 0`);
    await a.settle();
    expect(await a.ui("window.heard.blocks()")).toBe(0);
    await a.ui(`${STORE}.play()`);
    await blocks(a, 5);
    await a.ui(`${STORE}.pause()`);
    expect(await compare(a, { frame: 30, lo: 0, hi: 719 })).toMatchObject(EXACT);
    expect(await muted()).toBe(true);
  }, 120_000);

  it("the output falls silent and comes back without a click", async () => {
    const a = await open([MUSIC]);
    const r = (await a.ui("window.heard.mute()")) as Record<string, number>;
    expect(r).toMatchObject({ before: 0, muted: 0, back: 0, end: 1 });
    expect(r.step).toBeLessThan(0.01);
  });

  it("the output joins and cuts blocks at the exact sample, however often", async () => {
    const a = await open([MUSIC]);
    expect(await a.ui("window.heard.drag()")).toBeLessThan(1e-6);
  });
});
