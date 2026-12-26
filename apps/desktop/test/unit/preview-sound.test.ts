/**
 * The Preview's sound without a sound card: the clock's rules, what a loop plays, and the player
 * with the real scheduling on a stand-in for Web Audio and a clock moved by hand. What a loudspeaker
 * would hear, both sides, is compared with the engine's own mix.
 */
import { mixSound, resolveSound, type SoundReader, sampleAtFrame } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportMix } from "../../src/host/export-mix.js";
import { soundOf } from "../../src/main/export-checks.js";
import { PREVIEW_MUTED_ID } from "../../src/shared/settings/core.js";
import { SoundError } from "../../src/shared/sound-reader.js";
import { type SoundFailure, soundProblems } from "../../src/shared/sound-words.js";
import { blocksTo, type SoundOutput } from "../../src/ui/preview/sound/output.js";
import { HeardTime, PlayClock } from "../../src/ui/preview/sound/play-clock.js";
import { type Played, partsAt, playedLength } from "../../src/ui/preview/sound/played.js";
import { type Sent, SoundPlayer } from "../../src/ui/preview/sound/player.js";
import { createPreviewSound, hasSound } from "../../src/ui/preview/sound/preview-sound.js";
import { loadSettings } from "../../src/ui/settings/registry.js";
import { type StoreState, useStore } from "../../src/ui/store.js";
import { FakeWebAudio } from "../helpers/fake-web-audio.js";

/** Called for each mix, so a test can let it take time. */
const mixing = vi.hoisted(() => ({ took: () => {} }));
vi.mock("@kinetic/engine", async (load) => {
  const engine = await load<typeof import("@kinetic/engine")>();
  const mixSound: typeof engine.mixSound = (...a) => {
    mixing.took();
    return engine.mixSound(...a);
  };
  return { ...engine, mixSound };
});

/** The output the project's own sound opens, in place of the computer's. */
const computer = vi.hoisted(() => ({ open: (_changed: () => void): unknown => undefined }));
vi.mock("../../src/ui/preview/sound/output.js", async (load) => ({
  ...(await load<typeof import("../../src/ui/preview/sound/output.js")>()),
  openSoundOutput: (_silent: boolean, changed: () => void) => computer.open(changed),
}));

const RATE = 48_000;

describe("the clock", () => {
  it("is the computer's to the bit without sound", () => {
    const clock = new PlayClock();
    clock.start(1000.1, false);
    expect(clock.read(2033.4, null)).toBe(2033.4 - 1000.1);
  });
  it("waits for the sound for 250 ms at most, then goes on without it", () => {
    const clock = new PlayClock();
    clock.start(1000, true);
    expect(clock.read(1249, null)).toBe(0);
    expect(clock.read(1250, null)).toBe(0);
    expect(clock.read(1290, null)).toBe(40);
  });
  it("follows what is heard, never goes back, and goes on where a lost output left it", () => {
    const clock = new PlayClock();
    clock.start(1000, true);
    clock.followSound(500);
    expect(clock.read(1010, 480)).toBe(0); // on its way to the ear
    expect(clock.read(1100, 600)).toBe(100);
    expect(clock.read(1110, 590)).toBe(100);
    // hours asleep: no jump
    expect(clock.read(9_000_000, null)).toBe(100);
    expect(clock.read(9_000_016, null)).toBe(116);
    clock.followSound(5000);
    expect(clock.read(9_000_020, 5100)).toBe(116);
    expect(clock.read(9_000_040, 5140)).toBe(140);
  });
  it("tells an output that stands still from a page that was held up", () => {
    const heard = new HeardTime();
    expect(heard.read(0, { at: 70, when: 0 })).toBeNull(); // may stand still
    expect(heard.read(20, { at: 90, when: 15 })).toBe(95);
    expect(heard.read(900, { at: 960, when: 890 })).toBe(970);
    expect(heard.read(1100, { at: 960, when: 890 })).toBe(1170);
    expect(heard.read(1150, { at: 960, when: 890 })).toBeNull();
    expect(heard.read(1160, null)).toBeNull();
  });
});

describe("muting the output", () => {
  const ones = (n: number) => new Float32Array(n).fill(1);
  const make = () => {
    const context = new FakeWebAudio(RATE);
    const out = blocksTo(context as unknown as BaseAudioContext);
    out.play(0, ones(RATE), ones(RATE));
    const line = () => context.line()[0];
    return { context, out, line };
  };
  const steepest = (line: Float32Array) =>
    line.reduce((most, x, i) => Math.max(most, i ? Math.abs(x - (line[i - 1] ?? 0)) : 0), 0);

  it("falls to nothing and comes back without a click, exactly", () => {
    const { context, out, line } = make();
    context.advance(4800);
    out.mute(true, 9600);
    expect(
      line()
        .subarray(0, 9600)
        .every((x) => x === 1),
    ).toBe(true);
    // in time for the first block after it (30 ms)
    expect(
      line()
        .subarray(9600 + 1440)
        .every((x) => x === 0),
    ).toBe(true);
    context.advance(19_200);
    out.mute(false, 24_000);
    expect(
      line()
        .subarray(24_000 + 1440)
        .every((x) => x === 1),
    ).toBe(true);
    expect(steepest(line())).toBeLessThan(0.01);
  });

  it("pressed again before it is done, it turns back without a click", () => {
    const { out, line } = make();
    out.mute(true, 4800);
    out.mute(false, 4900);
    out.mute(true, 5300);
    out.mute(false, 5300);
    expect(steepest(line())).toBeLessThan(0.01);
    expect(line().at(-1)).toBe(1);
  });
});

describe("what is played", () => {
  it("a loop's rounds begin where the unwrapped frame says, after 1,000 of them too", () => {
    const p: Played = { frame: 25, lo: 21, hi: 30, loop: true, fps: 7 };
    const origin = sampleAtFrame(25, 7);
    const [first, end] = [sampleAtFrame(21, 7), sampleAtFrame(31, 7)];
    for (const round of [1, 2, 3, 500, 999, 1000]) {
      const begin = sampleAtFrame(21 + round * 10, 7) - origin;
      const length = sampleAtFrame(31 + round * 10, 7) - origin - begin;
      const own = Math.min(length, end - first);
      expect(partsAt(p, begin - 1, length + 2)).toEqual(
        [
          { start: end - 1, length: 1 },
          { start: first, length: own },
          { start: end - 1, length: length - own },
          { start: first, length: 1 },
        ].filter((part) => part.length > 0),
      );
    }
  });
  it("without a loop it ends after the last frame", () => {
    const p: Played = { frame: 10, lo: 0, hi: 29, loop: false, fps: 30 };
    expect(playedLength(p)).toBe(32_000);
    expect(partsAt(p, -1, 5)).toEqual([{ start: 15_999, length: 5 }]);
  });
});

/** A loud sound with a different value at each sample and side. */
const LENGTH = RATE * 20;
const waves = new Map(
  [0.031, 0.0173].map((pitch, i) => [
    i === 0 ? "a" : "b",
    [0, 1].map((side) =>
      new Float32Array(LENGTH).map(
        (_, i) => (0.4 - side * 0.15) * Math.sin(i * pitch) + 0.1 * Math.sin(i * 0.7),
      ),
    ),
  ]),
);

/** The first sample of `side` that is neither `one`'s nor `other`'s, or -1. A plain loop: a test
    compares millions, and a callback for each took a third of its time. */
const firstOff = (side: Float32Array, one: Float32Array, other = one) => {
  for (let i = 0; i < side.length; i++) if (side[i] !== one[i] && side[i] !== other[i]) return i;
  return -1;
};

/** All that waits for a promise goes on, as far as it comes without a timer. */
const settled = () => new Promise<void>((go) => process.nextTick(go));
/**
 * The timers go on by `ms`. Not `advanceTimersByTimeAsync`: that waits for the event loop several
 * times, thousands of times a test, and a busy computer makes each wait long. As this never lets
 * the event loop turn, a test that takes too long also ends before the next one starts.
 */
const passTime = async (ms: number) => {
  await settled();
  vi.advanceTimersByTime(ms);
  await settled();
};

type Clip = { asset: string; from: number; duration: number; volume?: number };
type Track = { muted?: boolean; clips: Clip[] };
const soundingOf = (tracks: Track[], fps = 30, length = 300) => ({
  items: resolveSound({
    settings: { fps, durationFrames: length } as { fps: number },
    tracks: tracks.map((t) => ({
      ...t,
      kind: "audio",
      clips: t.clips.map((c, i) => ({ id: `c${i}`, ...c })),
    })),
  }),
  sources: { a: "file-a", b: "file-b" },
});
const ONE = [{ clips: [{ asset: "a", from: 0, duration: 300 }] }];
const TWO = [...ONE, { clips: [{ asset: "b", from: 30, duration: 200 }] }];
const from = (frame: number, more: Partial<Played> = {}): Played => ({
  frame,
  lo: 0,
  hi: 299,
  loop: false,
  fps: 30,
  ...more,
});

describe("the player", () => {
  let now = 0;
  interface Out {
    moves: boolean;
    /** Its time against the computer's: under 1 it renders too slowly. */
    speed: number;
    /** The clock's time that its sample 0 belongs to. */
    began: number;
    resting: boolean;
    /** Each `mute` it was asked for, and the blocks it had then. */
    muted: [on: boolean, blocks: number][];
    /** The sample being heard at each of them. */
    mutedAt: number[];
    /** The first sample that isn't rendered yet. */
    time: () => number;
    /** What a loudspeaker plays of it in all, if nothing more happens. */
    line: () => [left: Float32Array, right: Float32Array];
    /** The same, had `cut` and `play` done exactly what they say. */
    meant: [left: Float32Array, right: Float32Array];
  }
  let outputs: Out[] = [];
  /** Those not closed yet, and the most there were at any time. */
  const unclosed = new Set<Out>();
  let mostOpen = 0;
  let sent: Sent[] = [];
  let reports: Map<string, SoundFailure>[] = [];
  let missing: boolean[] = [];
  let device = true;
  /** Stands in for the browser's `devicechange`. */
  let plugged = () => {};
  let ask: (name: string) => Promise<unknown> | undefined = () => undefined;
  let player: SoundPlayer;
  let slowMix = false;
  /** How long the output's time goes on by at each look at it. */
  let looking = 0;
  /** What is played later than it is rendered. */
  const LATENCY = 40;

  const open = (changed: () => void): SoundOutput => {
    plugged = changed;
    const context = new FakeWebAudio(LENGTH);
    const blocks = blocksTo(context as unknown as BaseAudioContext);
    const o: Out = {
      moves: true,
      speed: 1,
      began: now,
      resting: true,
      muted: [],
      mutedAt: [],
      time: () => Math.ceil(time() * 48),
      line: () => context.line(),
      meant: [new Float32Array(LENGTH), new Float32Array(LENGTH)],
    };
    outputs.push(o);
    unclosed.add(o);
    mostOpen = Math.max(mostOpen, unclosed.size);
    let [last, played] = [now, 0];
    const time = () => {
      if (o.moves && !o.resting) played += (now - last) * o.speed;
      o.began = now - played;
      last = now;
      context.advance(Math.ceil(played * 48));
      return played;
    };
    return {
      device: async () => device,
      time: () => {
        now += looking;
        return Math.ceil(time() * 48);
      },
      heard: () => (o.resting ? null : { at: Math.max(0, time() - LATENCY), when: now }),
      play(at, left, right) {
        // too late to be heard at its sample would be wrong, and 30 ms are kept for the output,
        // less only when the mix itself took long
        expect(at).toBeGreaterThanOrEqual(time() * 48 + (slowMix ? 0 : 30 * 48));
        o.meant[0].set(left, at);
        o.meant[1].set(right, at);
        blocks.play(at, left, right);
      },
      cut(at) {
        time();
        for (const side of o.meant) side.fill(0, at);
        blocks.cut(at);
      },
      mute: (on, at) => {
        expect(at).toBe(Math.ceil(time() * 48));
        o.muted.push([on, sent.length]);
        o.mutedAt.push((time() - LATENCY) * 48);
      },
      rest: () => {
        time();
        o.resting = true;
      },
      wake: () => {
        time();
        o.resting = false;
      },
      close: () => {
        unclosed.delete(o);
        time();
        o.moves = false;
      },
    };
  };
  /** Time goes on by `ms`, `every` ms at a time; gives the elapsed times. */
  const run = async (ms: number, every = 5) => {
    const seen: number[] = [];
    for (let t = 0; t < ms; t += every) {
      now += every;
      await passTime(every);
      seen.push(player.elapsed());
    }
    return seen;
  };
  const reader = (name: string): SoundReader => ({
    rate: RATE,
    read: (a, b) => (waves.get(name) ?? []).map((side) => side.subarray(a, Math.max(a, b))),
  });
  const READERS = new Map([
    ["a", reader("a")],
    ["b", reader("b")],
  ]);
  const mixOf = (items: ReturnType<typeof soundingOf>["items"], start: number, length: number) => {
    const { left, right } = mixSound(items, READERS, start, length);
    return { left, right };
  };
  /** What an output plays is what was meant, sample for sample on both sides. */
  const expectAsMeant = () => {
    for (const o of outputs) {
      const line = o.line();
      for (const c of [0, 1] as const) expect(firstOff(line[c], o.meant[c])).toBe(-1);
    }
  };
  /** The blocks follow each other without a gap or a step. */
  const expectSeamless = (blocks: Sent[]) => {
    for (const [i, b] of blocks.entries()) {
      if (i === 0) continue;
      const before = blocks[i - 1];
      expect(b.at).toBe((before?.at ?? 0) + (before?.left.length ?? 0));
      expect(b.step).toEqual([0, 0]);
      expect(b.late).toBe(false);
    }
  };

  const FILES = {
    facts: async (name: string) => {
      await ask(name);
      return { rate: RATE, channels: 2 };
    },
    samples: async (name: string, a: number, b: number) => {
      await ask(name);
      const channels = reader(name === "file-a" ? "a" : "b").read(a, b) ?? [];
      return channels.map((c) => new Float32Array(c));
    },
    close: () => {},
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    now = 5000;
    outputs = [];
    unclosed.clear();
    mostOpen = 0;
    sent = [];
    reports = [];
    missing = [];
    device = true;
    mixing.took = () => {};
    slowMix = false;
    looking = 0;
    ask = () => undefined;
    player = new SoundPlayer(
      open,
      () => now,
      (f, noOutput) => {
        if (noOutput !== (missing.at(-1) ?? false)) missing.push(noOutput);
        else reports.push(new Map(f));
      },
    );
    player.watch = (b) => sent.push(b);
    player.setFiles(FILES);
  });
  afterEach(() => {
    expectAsMeant();
    player.close();
    vi.useRealTimers();
    // here, as the player catches what `open` throws
    expect(mostOpen).toBeLessThanOrEqual(1);
    expect(unclosed.size).toBe(0);
  });

  it("plays the mix from the anchor's frame on, and the picture follows what is heard", async () => {
    const { items, sources } = soundingOf(TWO);
    player.setSound({ items, sources }, null);
    player.anchor(from(20));
    const seen = await run(3000);
    expectSeamless(sent);
    const start = sampleAtFrame(20, 30);
    for (const b of sent) expect(b.mix).toEqual(mixOf(items, start + b.pos, b.mix.left.length));
    // the step from silence into a loud place fades out, and nothing else is changed
    const [first] = sent;
    expect(first?.pos).toBe(0);
    expect(first?.step[0]).toBe(-(mixOf(items, start - 1, 1).left[0] ?? 0));
    expect(first?.left.subarray(240)).toEqual(first?.mix.left.subarray(240));
    // sample n of the project is heard when the picture is at it
    const heard = (now - (outputs[0]?.began ?? 0) - LATENCY) * 48;
    expect(seen.at(-1)).toBeCloseTo((heard - (first?.at ?? 0)) / 48, 3);
    expect(seen).toEqual([...seen].sort((x, y) => x - y));
    // and it comes out so, on both sides
    const at = (first?.at ?? 0) + 240;
    const [left, right] = outputs[0]?.line() ?? [];
    const heardMix = mixOf(items, start + 240, RATE);
    expect(left?.slice(at, at + RATE)).toEqual(heardMix.left);
    expect(right?.slice(at, at + RATE)).toEqual(heardMix.right);
  });

  it("muted, it plays the same blocks by the same clock, on a new output too", async () => {
    const play = async (press: () => void) => {
      player.setSound(soundingOf(TWO), null);
      player.anchor(from(20));
      const first = await run(1000);
      press();
      const seen = [...first, ...(await run(1000))];
      const blocks = sent.map((b) => ({ pos: b.pos, left: b.left, right: b.right }));
      player.stop();
      await run(1500);
      sent = [];
      return { seen, blocks };
    };
    // the first one also opens the output
    await play(() => {});
    const plain = await play(() => {});
    const muted = await play(() => player.setMuted(true));
    expect(muted.blocks).toEqual(plain.blocks);
    for (const [i, t] of muted.seen.entries()) expect(t).toBeCloseTo(plain.seen[i] ?? -1, 6);
    expect(outputs[0]?.muted.map(([on]) => on)).toEqual([true]);
    // the same again asks nothing of it
    player.setMuted(true);
    expect(outputs[0]?.muted).toHaveLength(1);
    // lost while muted: the next output is muted before it is given anything
    player.anchor(from(0));
    await run(500);
    if (outputs[0]) outputs[0].moves = false;
    sent = [];
    await run(1000);
    expect(outputs[1]?.muted).toEqual([[true, 0]]);
    expect(sent.length).toBeGreaterThan(0);
    player.setMuted(false);
    expect(outputs[1]?.muted.map(([on]) => on)).toEqual([true, false]);
  });

  it("muted before a project opens, nothing is heard once it plays", async () => {
    const kept = { user: {}, machine: { [PREVIEW_MUTED_ID]: true } as Record<string, unknown> };
    const settings = { all: async () => structuredClone(kept), onChanged: () => () => {} };
    vi.stubGlobal("window", {
      kinetic: { app: {}, project: {}, settings, window: { setZoom: async () => {} } },
    });
    vi.spyOn(performance, "now").mockImplementation(() => now);
    computer.open = open;
    try {
      await loadSettings();
      const preview = createPreviewSound();
      const show = (project: unknown, doc: unknown) =>
        preview.sync({ opens: 1, project, playingAsset: null } as StoreState, doc, null);
      show(null, undefined);
      const project = { load: {}, fps: 30, length: 300, waveSources: { a: "file-a" } };
      show(project, {});
      player = preview.player;
      player.watch = (b) => sent.push(b);
      player.setFiles(FILES);
      const clips = [{ id: "c", asset: "a", from: 0, duration: 300, volume: 1 }];
      show(project, {
        settings: { fps: 30, durationFrames: 300 },
        tracks: [{ id: "t", name: "t", kind: "audio", clips }],
      });
      player.anchor(from(0));
      await run(500);
      expect(sent.length).toBeGreaterThan(0);
      // silenced before it was given anything
      expect(outputs.map((o) => o.muted)).toEqual([[[true, 0]]]);
    } finally {
      kept.machine = {};
      await loadSettings();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  describe("an asset's own sound", () => {
    const kept = { user: {}, machine: {} as Record<string, unknown> };
    const SECONDS = 1.5;
    /** Its samples as the file's facts have them. */
    const own = {
      clipId: "b",
      asset: "b",
      start: 0,
      end: RATE * SECONDS,
      contentStart: 0,
      volume: 1,
    };
    const doc = {
      settings: { fps: 30, durationFrames: 300 },
      assets: ["a", "b"].map((id) => ({ id, path: `${id}.wav`, type: "audio" })),
      tracks: [
        {
          id: "t",
          name: "t",
          kind: "audio",
          clips: [{ id: "c", asset: "a", from: 0, duration: 300, volume: 1 }],
        },
      ],
    };
    const project = (more: object = {}, load: object = {}) =>
      ({
        load: { project: doc, ...load },
        fps: 30,
        length: 300,
        sessionId: 1,
        waveSources: { a: "file-a", b: "file-b" },
        ...more,
      }) as never;
    let off = () => {};
    /** What main answers when it is asked for the file's length. */
    let piece: () => unknown = () => undefined;
    /** The store's project with its sound, muted or not, as the Preview's engine keeps it. */
    const start = async (muted = false, load: object = {}) => {
      kept.machine = muted ? { [PREVIEW_MUTED_ID]: true } : {};
      const settings = { all: async () => structuredClone(kept), onChanged: () => () => {} };
      piece = () => ({ seconds: SECONDS });
      const soundPiece = async () => piece();
      vi.stubGlobal("window", {
        kinetic: {
          app: {},
          project: { soundPiece },
          settings,
          window: { setZoom: async () => {} },
        },
      });
      vi.spyOn(performance, "now").mockImplementation(() => now);
      computer.open = open;
      await loadSettings();
      const preview = createPreviewSound();
      off = useStore.subscribe((s) => preview.sync(s, s.project?.load.project, null));
      useStore.setState((s) => ({ opens: s.opens + 1, project: project({}, { project: {} }) }));
      player = preview.player;
      player.watch = (b) => sent.push(b);
      player.setFiles(FILES);
      useStore.setState({ project: project({}, load) });
    };
    const st = () => useStore.getState();
    afterEach(async () => {
      off();
      st().closeProject();
      useStore.setState({ toasts: [] });
      kept.machine = {};
      await loadSettings();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });
    /** Play in the Preview: what goes out is the project's, from its first sample. */
    const expectProject = async () => {
      sent = [];
      st().play();
      player.anchor(from(0));
      await run(1200);
      expect(sent[0]?.pos).toBe(0);
      const { items } = soundingOf(ONE);
      for (const b of sent) expect(b.mix).toEqual(mixOf(items, b.pos, b.mix.left.length));
    };
    const problems = () => st().soundProblems.map((p) => [p.asset, p.code]);
    const samplesOf = (blocks: Sent[]) => blocks.reduce((n, b) => n + b.mix.left.length, 0);

    it("is heard while the Preview is muted, whole, once, with nothing of the project", async () => {
      await start(true);
      player.anchor(from(0));
      await run(500);
      const before = sent.length;
      expect(before).toBeGreaterThan(0);
      st().playAsset("b");
      const [out] = outputs;
      const opened = out?.time() ?? 0;
      expect(out?.muted).toEqual([
        [true, 0],
        [false, before],
      ]);
      // what was given of the project ends before the output is heard again
      expect(out?.meant[0].subarray(opened).every((x) => x === 0)).toBe(true);
      await run(700);
      // an edit meanwhile changes nothing of it
      st().showDocument({ ...doc, tracks: [] });
      st().showDocument(doc);
      expect(st().playingAsset).toBe("b");
      await run(1500);
      const played = sent.slice(before);
      expectSeamless(played);
      for (const b of played) expect(b.mix).toEqual(mixOf([own], b.pos, b.mix.left.length));
      expect(samplesOf(played)).toBe(own.end);
      expect(st().playingAsset).toBeNull();
      // muted again once its last sample was heard
      const end = (played[0]?.at ?? 0) + own.end;
      expect(out?.muted.slice(2)).toEqual([[true, sent.length]]);
      const back = out?.mutedAt[2] ?? 0;
      expect(back).toBeGreaterThanOrEqual(end);
      expect(back).toBeLessThan(end + RATE / 10);
      await run(500);
      expect(sent).toHaveLength(before + played.length);
      // then the project plays as before, muted
      player.anchor(from(0));
      await run(300);
      const items = soundingOf(ONE).items;
      expect(sent.at(-1)?.mix).toEqual(mixOf(items, sent.at(-1)?.pos ?? 0, 4800));
      expect(out?.muted).toHaveLength(3);
    });

    it("begins at its first sample however long its file takes, and the next one takes its place", async () => {
      await start();
      ask = (name) => (name === "file-b" ? new Promise((go) => setTimeout(go, 900)) : undefined);
      st().playAsset("b");
      await run(1000);
      expect(sent).toEqual([]);
      expect(st().playingAsset).toBe("b");
      await run(2000);
      expect(sent[0]).toMatchObject({ pos: 0, late: false });
      expect(sent.some((b) => b.late)).toBe(false);
      const until = sent.length;
      st().playAsset("a");
      await run(500);
      const [first] = sent.slice(until);
      expect(first?.pos).toBe(0);
      expect(first?.mix).toEqual(mixOf([{ ...own, asset: "a" }], 0, 4800));
      st().playAsset(null);
      const stopped = sent.length;
      await run(500);
      expect(sent).toHaveLength(stopped);
    });

    it("gives the Preview its sound back: played twice, still loading, or with no file to play", async () => {
      await start();
      for (const _ of [1, 2]) {
        st().playAsset("b");
        await run(300);
        expect(sent.at(-1)?.mix).toEqual(mixOf([own], sent.at(-1)?.pos ?? 0, 4800));
        st().playAsset(null);
        await run(100);
      }
      await expectProject();
      // its file answers only after Play in the Preview
      ask = (name) => (name === "file-b" ? new Promise((go) => setTimeout(go, 400)) : undefined);
      useStore.setState({ project: project({ waveSources: { a: "file-a", b: "file-b" } }) });
      player.setFiles(FILES);
      st().playAsset("b");
      await run(100);
      await expectProject();
      ask = () => undefined;
      st().playAsset("b");
      await run(600);
      st().playAsset("just added");
      expect(st().playingAsset).toBeNull();
      await expectProject();
    });

    it("that main refuses though it was read before is told as unreadable", async () => {
      await start();
      st().playAsset("b");
      await run(300);
      st().playAsset(null);
      expect(problems()).toEqual([]);
      piece = () => ({ reason: "read" });
      st().playAsset("b");
      await run(50);
      expect(st().playingAsset).toBeNull();
      expect(problems()).toEqual([["b", "unreadable-asset-file"]]);
      expect(st().toasts).toEqual([]);
    });

    it("on no clip, refused once, is tried again once the project was read again", async () => {
      await start();
      const readAgain = () => useStore.setState({ project: project() });
      // refused by main, though read before; and by the reader, the first time
      for (const refuse of [
        () => {
          piece = () => ({ reason: "read" });
        },
        () => {
          ask = (name) => Promise.reject(new SoundError("unreadable", name));
        },
      ]) {
        player.setFiles({ ...FILES });
        refuse();
        st().playAsset("b");
        await run(50);
        // the one a clip uses is asked for again at the next Play, so what is wrong with it stays
        const lost = problems();
        expect(lost).toContainEqual(["b", "unreadable-asset-file"]);
        // an edit alone reads no file
        st().showDocument({ ...doc });
        expect(problems()).toEqual(lost);
        // still so: that stays told, also while it is asked for again
        const told: unknown[] = [];
        const off = useStore.subscribe(() => told.push(problems()));
        readAgain();
        await run(50);
        off();
        expect(told.length).toBeGreaterThan(0);
        for (const now of told) expect(now).toEqual(lost);
        piece = () => ({ seconds: SECONDS });
        ask = () => undefined;
        readAgain();
        await run(50);
        expect(problems()).toEqual(lost.filter(([asset]) => asset !== "b"));
        st().playAsset("b");
        // read again while it plays: it goes on
        await run(200);
        readAgain();
        await run(200);
        expect(st().playingAsset).toBe("b");
        expect(problems().filter(([asset]) => asset === "b")).toEqual([]);
        st().playAsset(null);
      }
    });

    it("without an output is told so after its end too, in a project without sound", async () => {
      device = false;
      await start(false, { project: { ...doc, tracks: [] } });
      st().playAsset("b");
      await run(200);
      expect(problems()).toEqual([[undefined, "no-sound-output"]]);
      st().playAsset(null);
      expect(problems()).toEqual([[undefined, "no-sound-output"]]);
    });

    it("that can't be read stops at once and is told, on no clip too; one that breaks ends there", async () => {
      await start();
      ask = (name) => Promise.reject(new SoundError("unreadable", name));
      st().playAsset("b");
      await run(200);
      expect(st().playingAsset).toBeNull();
      expect(
        st()
          .soundProblems.filter((p) => p.asset === "b")
          .map((p) => p.code),
      ).toEqual(["unreadable-asset-file"]);
      expect(st().toasts).toEqual([]);
      // the file is another one: nothing is wrong with it yet
      ask = () => undefined;
      useStore.setState({ project: project({ waveSources: { a: "file-a", b: "file-b2" } }) });
      expect(st().soundProblems.filter((p) => p.asset === "b")).toEqual([]);
      player.setFiles({
        ...FILES,
        samples: async (name: string, a: number, b: number) => {
          if (b > RATE / 2) throw new SoundError("broken", name, RATE / 2);
          return FILES.samples("file-b", a, b);
        },
      });
      st().playAsset("b");
      await run(400);
      expect(st().playingAsset).toBe("b");
      expect(st().toasts).toEqual([]);
      // the project is read again meanwhile: it is as broken as before, so it ends there all the same
      expect(problems()).toContainEqual(["b", "unreadable-asset-file"]);
      useStore.setState({ project: project({ waveSources: { a: "file-a", b: "file-b2" } }) });
      await run(500);
      expect(problems()).toContainEqual(["b", "unreadable-asset-file"]);
      expect(st().playingAsset).toBeNull();
      // its row has no badge for that, and looks as after a sound that ended
      expect(st().toasts.map((x) => x.text)).toEqual([
        "Couldn't play b.wav to the end. Replace it with a copy that plays in full.",
      ]);
      // one that goes meanwhile gets the badge, and no second notice
      useStore.setState({ toasts: [] });
      let gone = false;
      // too long to be read whole before that
      piece = () => ({ seconds: 4 });
      player.setFiles({
        ...FILES,
        samples: async (name: string, a: number, b: number) => {
          if (gone) throw new SoundError("missing", name);
          return FILES.samples("file-b", a, b);
        },
      });
      st().playAsset("b");
      await run(300);
      expect(st().playingAsset).toBe("b");
      gone = true;
      await run(400);
      expect(st().playingAsset).toBeNull();
      expect(problems()).toEqual([["b", "missing-asset-file"]]);
      expect(st().toasts).toEqual([]);
    });

    it("ends when its file changes or goes, and plays in a newer Kinetic's project too", async () => {
      await start(false, { readOnly: "newer-version" });
      st().playAsset("b");
      await run(300);
      expect(sent.length).toBeGreaterThan(0);
      useStore.setState({ project: project({ waveSources: { a: "file-a", b: "file-b2" } }) });
      expect(st().playingAsset).toBeNull();
      useStore.setState({ project: project({ waveSources: { a: "file-a" } }) });
      st().playAsset("b");
      expect(st().playingAsset).toBeNull();
    });
  });

  it.each([
    [0, 119],
    [47, 111],
  ])("an export sounds like the Preview, frames %i to %i", async (first, last) => {
    const { items, sources } = soundingOf(TWO);
    player.setSound({ items, sources }, null);
    player.anchor(from(first, { hi: last }));
    await run(5000);
    expectSeamless(sent);
    const project = {
      settings: { fps: 30, durationFrames: 300 },
      tracks: TWO.map((t) => ({
        kind: "audio",
        clips: t.clips.map((c, i) => ({ id: `c${i}`, ...c })),
      })),
    };
    const sound = soundOf(project, { first, last });
    expect.assert(sound);
    const name = (asset: string) => sources[asset as "a" | "b"];
    const mix = new ExportMix(sound, {
      facts: (asset) => FILES.facts(name(asset)),
      samples: (asset, a, b) => FILES.samples(name(asset), a, b),
      close: () => {},
    });
    await mix.open();
    const encoded: number[][] = [[], []];
    for (let b = await mix.next(sound.length); b; b = await mix.next(sound.length)) {
      encoded[0]?.push(...b.left);
      encoded[1]?.push(...b.right);
    }
    const played = (["left", "right"] as const).map((side) =>
      sent.flatMap((b) => [...b.mix[side]]),
    );
    expect(played[0]).toHaveLength(sound.length);
    for (const c of [0, 1]) expect(played[c]?.findIndex((x, i) => x !== encoded[c]?.[i])).toBe(-1);
  });

  it("a jump starts at its frame's sample, and nothing old is heard after it", async () => {
    const sounding = soundingOf(ONE);
    player.setSound(sounding, null);
    player.anchor(from(0));
    await run(1000);
    sent = [];
    const jumped = Math.ceil((now - (outputs[0]?.began ?? 0)) * 48);
    player.anchor(from(200));
    expect(player.elapsed()).toBe(0);
    // 30 ms on its way, 5 ms of fade
    const line = outputs[0]?.line()[0] ?? new Float32Array();
    expect(line.subarray(jumped + 1440 + 240, jumped + RATE).every((x) => x === 0)).toBe(true);
    for (let i = jumped; i < jumped + 1800; i++)
      expect(Math.abs((line[i + 1] ?? 0) - (line[i] ?? 0))).toBeLessThan(0.2);
    await run(500);
    expect(sent[0]?.pos).toBe(0);
    expect(sent[0]?.mix).toEqual(mixOf(sounding.items, sampleAtFrame(200, 30), 4800));
    expectSeamless(sent);
  });

  it("a loop goes on without a gap, each round from its exact sample", async () => {
    const { items, sources } = soundingOf(ONE, 7, 60);
    const played = from(10, { lo: 10, hi: 12, loop: true, fps: 7 });
    player.setSound({ items, sources }, null);
    player.anchor(played);
    await run(5000);
    expectSeamless(sent);
    const line = sent.flatMap((b) => [...b.mix.left]);
    const round = (k: number) => sampleAtFrame(10 + 3 * k, 7) - sampleAtFrame(10, 7);
    for (let k = 0; round(k + 1) < line.length; k++) {
      const length = Math.min(round(k + 1) - round(k), round(1));
      expect(Float32Array.from(line.slice(round(k), round(k) + length))).toEqual(
        mixOf(items, sampleAtFrame(10, 7), length).left,
      );
    }
  });

  it("the last frame's sound is heard to its end, then nothing", async () => {
    const { items, sources } = soundingOf(ONE);
    player.setSound({ items, sources }, null);
    player.anchor(from(290));
    let time = 0;
    while (time < 300) time = (await run(5))[0] ?? 0;
    player.letOut();
    await run(2000);
    const total = sent.reduce((n, b) => n + b.left.length, 0);
    expect(total).toBe(sampleAtFrame(300, 30) - sampleAtFrame(290, 30));
    const end = (sent[0]?.at ?? 0) + total;
    const line = outputs[0]?.line()[0] ?? new Float32Array();
    expect(line[end - 1]).toBe(sent.at(-1)?.left.at(-1));
    expect(line.subarray(end + 240).every((x) => x === 0)).toBe(true);
    expect(outputs[0]?.resting).toBe(true);
  });

  it("an edit is heard within half a second, without a click; the clock doesn't notice", async () => {
    player.setSound(soundingOf(TWO), null);
    player.anchor(from(60));
    await run(1000);
    const at = sent.length;
    const before = player.elapsed();
    const muted = soundingOf([ONE[0] as Track, { ...(TWO[1] as Track), muted: true }]);
    player.setSound(muted, from(60));
    const seen = await run(500);
    expect(seen[0]).toBeCloseTo(before + 5, 3);
    const after = sent.slice(at);
    expect((after[0]?.at ?? 0) - (now - 500 - (outputs[0]?.began ?? 0)) * 48).toBeLessThan(9600);
    expectSeamless(after);
    for (const b of after)
      expect(b.mix).toEqual(mixOf(muted.items, sampleAtFrame(60, 30) + b.pos, b.mix.left.length));
    const line = outputs[0]?.line()[0] ?? new Float32Array();
    const cut = after[0]?.at ?? 0;
    for (let i = cut - 10; i < cut + 300; i++)
      expect(Math.abs((line[i + 1] ?? 0) - (line[i] ?? 0))).toBeLessThan(0.2);
  });

  it("all muted, then not: the clock goes on, and the sound joins in step", async () => {
    const sounding = soundingOf(ONE);
    player.setSound(sounding, null);
    player.anchor(from(0));
    await run(600);
    const before = player.elapsed();
    player.setSound({ items: [], sources: sounding.sources }, from(0));
    expect((await run(2000)).at(-1)).toBeCloseTo(before + 2000, 3);
    expect(outputs[0]?.resting).toBe(true);
    sent = [];
    player.setSound(sounding, from(0));
    const seen = await run(1000);
    expect(seen.at(-1)).toBeCloseTo(before + 3000, 0);
    expectSeamless(sent);
    // heard at the moment the picture is there
    const [first] = sent;
    const heardAt = (first?.at ?? 0) / 48 + (outputs[0]?.began ?? 0) + LATENCY;
    expect((first?.pos ?? 0) / 48).toBeCloseTo(before + 2000 + heardAt - (now - 1000), 0);
  });

  it("a lost output: the picture goes on, and the sound returns on a new one in step", async () => {
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    const start = await run(1000);
    if (outputs[0]) outputs[0].moves = false;
    const seen = [...start, ...(await run(2000))];
    expect(outputs).toHaveLength(2);
    for (const [i, t] of seen.entries()) {
      const step = t - (seen[i - 1] ?? 0);
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(6);
    }
    expect(seen.at(-1)).toBeGreaterThan((start.at(-1) ?? 0) + 1980);
    const last = sent.at(-1);
    const position = (now - (outputs[1]?.began ?? 0) - LATENCY) * 48 - (last?.at ?? 0);
    expect(((last?.pos ?? 0) + position) / 48).toBeCloseTo(player.elapsed(), 0);
  });

  it("an output at half its speed: the picture goes with it, and no sample is lost", async () => {
    const { items, sources } = soundingOf(TWO);
    player.setSound({ items, sources }, null);
    player.anchor(from(0));
    const start = (await run(1000)).at(-1) ?? 0;
    const [output] = outputs;
    if (output) output.speed = 0.5;
    const seen = await run(4000);
    expect((seen.at(-1) ?? 0) - start).toBeCloseTo(2000, 0);
    expect(outputs).toHaveLength(1);
    const first = sent[0]?.at ?? 0;
    const heard = output?.line()[0].slice(first, first + 2 * RATE);
    expect(heard).toEqual(mixOf(items, 0, 2 * RATE).left);
  });

  it("no output at all, or none that opens: the picture plays", async () => {
    const none = new SoundPlayer(
      () => {
        throw new Error("no device");
      },
      () => now,
      () => {},
    );
    none.setFiles({
      facts: async () => ({ rate: RATE, channels: 2 }),
      samples: async () => [],
      close() {},
    });
    none.setSound(soundingOf(ONE), null);
    none.anchor(from(0));
    for (let t = 0; t < 5000; t += 5) {
      now += 5;
      await passTime(5);
      none.elapsed();
    }
    expect(none.elapsed()).toBe(4750);
    none.close();
  });

  it("a sound that never comes is silent and reported; the others and the picture go on", async () => {
    ask = (name) => (name === "file-b" ? new Promise(() => {}) : undefined);
    const { items, sources } = soundingOf(TWO);
    player.setSound({ items, sources }, null);
    player.anchor(from(40));
    const seen = await run(6000);
    expect(seen.at(-1)).toBeGreaterThan(5500);
    const alone = items.filter((i) => i.asset === "a");
    for (const b of sent)
      expect(b.mix).toEqual(mixOf(alone, sampleAtFrame(40, 30) + b.pos, b.mix.left.length));
    expect(reports.at(-1)).toEqual(new Map([["file-b", { problem: "slow" }]]));
  });

  it("a sound that comes late joins in step without a click, and isn't reported", async () => {
    let come = () => {};
    const there = new Promise<void>((go) => {
      come = go;
    });
    ask = (name) => (name === "file-b" ? there : undefined);
    const { items, sources } = soundingOf(TWO);
    player.setSound({ items, sources }, null);
    player.anchor(from(40));
    await run(1500);
    come();
    await run(1500);
    const last = sent.at(-1);
    expect(last?.late).toBe(false);
    expect(last?.mix).toEqual(
      mixOf(items, sampleAtFrame(40, 30) + (last?.pos ?? 0), last?.mix.left.length ?? 0),
    );
    const joined = sent.find((b) => b.pos > 0 && b.step[0] !== 0);
    expect(joined).toBeDefined();
    const line = outputs[0]?.line()[0] ?? new Float32Array();
    const at = joined?.at ?? 0;
    expect(Math.abs((line[at] ?? 0) - (line[at - 1] ?? 0))).toBeLessThan(0.2);
    expect(reports).toEqual([]);
  });

  it("a broken sound plays up to where it breaks, and an unreadable one is asked for once", async () => {
    let asked = 0;
    player.setFiles({
      facts: async (name) => {
        if (name === "file-a") return { rate: RATE, channels: 2 };
        asked++;
        throw new SoundError("unreadable", name);
      },
      samples: async (name, a, b) => {
        if (b > 30_000) throw new SoundError("broken", name, 30_000);
        return (reader("a").read(a, b) ?? []).map((c) => new Float32Array(c));
      },
      close: () => {},
    });
    player.setSound(soundingOf(TWO), null);
    player.anchor(from(0));
    await run(3000);
    const line = sent.flatMap((b) => [...b.mix.left]);
    expect(Float32Array.from(line.slice(0, 30_000))).toEqual(reader("a").read(0, 30_000)?.[0]);
    expect(line.slice(30_000).every((x) => x === 0)).toBe(true);
    expect(reports.at(-1)).toEqual(
      new Map([
        ["file-b", { problem: "unreadable" }],
        ["file-a", { problem: "broken", at: 30_000, rate: RATE }],
      ]),
    );
    expect(asked).toBeLessThanOrEqual(3);
  });

  it("one that is gone stays told, though an answer from before comes after that", async () => {
    player.setFiles({
      ...FILES,
      samples: async (name, a, b) => {
        // the second block's answer is that the file is gone, and comes before the first one's
        await new Promise((go) => setTimeout(go, a < 4000 ? 60 : 20));
        if (a >= 4000) throw new SoundError("missing", name);
        return FILES.samples(name, a, b);
      },
    });
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    await run(500);
    expect(reports.at(-1)).toEqual(new Map([["file-a", { problem: "missing" }]]));
  });

  it("a page held up for 2 seconds: silence, then in step again", async () => {
    const { items, sources } = soundingOf(ONE);
    player.setSound({ items, sources }, null);
    player.anchor(from(0));
    await run(1000);
    const before = player.elapsed();
    const began = (sent[0]?.at ?? 0) - (sent[0]?.pos ?? 0);
    now += 2000;
    sent = [];
    const back = outputs[0]?.time() ?? 0;
    await run(500);
    expect((sent[0]?.at ?? 0) - back).toBeLessThan(400 * 48);
    expect(player.elapsed()).toBeCloseTo(before + 2500, 0);
    expect(sent[0]?.at).toBe((sent[0]?.pos ?? 0) + began);
    for (const b of sent) expect(b.mix).toEqual(mixOf(items, b.pos, b.mix.left.length));
  });

  it("an output that stood still for a moment is joined again, in step with the picture", async () => {
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    await run(1000);
    const [output] = outputs;
    if (output) output.moves = false;
    // the picture notices, the player's timer doesn't
    now += 255;
    player.elapsed();
    if (output) output.moves = true;
    await run(1000);
    expect(outputs).toHaveLength(1);
    const last = sent.at(-1);
    const heard = (now - (output?.began ?? 0) - LATENCY) * 48;
    expect(((last?.pos ?? 0) + heard - (last?.at ?? 0)) / 48).toBeCloseTo(player.elapsed(), 0);
    expect(sent.filter((b) => b.held)).toHaveLength(1);
  });

  it("a file that never answers leaves no gap in the others, however late the timer", async () => {
    ask = (name) => (name === "file-b" ? new Promise(() => {}) : undefined);
    player.setSound(soundingOf(TWO), null);
    player.anchor(from(40));
    await run(1000);
    sent = [];
    for (let i = 0; i < 200; i++) {
      now += (i * 7) % 20;
      await run(25, 25);
    }
    expect(sent.length).toBeGreaterThan(40);
    for (const [i, b] of sent.entries())
      if (i > 0) expect(b.at).toBe((sent[i - 1]?.at ?? 0) + (sent[i - 1]?.left.length ?? 0));
  });

  it("a volume dragged while it plays: heard as set, and little is mixed at a time", async () => {
    const volume = (v: number) =>
      soundingOf([{ clips: [{ asset: "a", from: 0, duration: 300, volume: v }] }]);
    player.setSound(volume(1), null);
    player.anchor(from(0));
    await run(1000);
    sent = [];
    let most = 0;
    for (let i = 1; i <= 60; i++) {
      player.setSound(volume(1 - i / 100), from(0));
      const before = sent.length;
      await run(16, 4);
      most = Math.max(most, sent.length - before);
    }
    expect(most).toBe(1);
    expect(sent.length).toBeGreaterThan(20);
    await run(200);
    // at the end all of what is ahead has the last volume
    const last = sent.at(-1);
    expect(last?.mix).toEqual(mixOf(volume(0.4).items, last?.pos ?? 0, last?.mix.left.length ?? 0));
    expect((last?.at ?? 0) - (now - (outputs[0]?.began ?? 0)) * 48).toBeGreaterThan(RATE * 0.3);
    expect(sent.some((b) => b.held)).toBe(false);
  });

  it("a volume dragged while a file never answers leaves no gap in the others", async () => {
    ask = (name) => (name === "file-b" ? new Promise(() => {}) : undefined);
    const volume = (v: number) =>
      soundingOf([{ clips: [{ asset: "a", from: 0, duration: 300, volume: v }] }, TWO[1] as Track]);
    player.setSound(volume(1), null);
    player.anchor(from(40));
    await run(1000);
    for (const every of [5, 15, 45, 60]) {
      sent = [];
      for (let i = 1; i <= 2000 / every; i++) {
        player.setSound(volume(1 - (i % 50) / 100), from(40));
        await run(every);
      }
      expect(sent.length).toBeGreaterThan(10);
      for (const [i, b] of sent.entries()) {
        const before = sent[i - 1];
        if (before) expect(b.at).toBeLessThanOrEqual(before.at + before.left.length);
      }
    }
  });

  /**
   * What must hold, whatever comes and however often, once the sound is heard:
   * - each block is the mix of the project as it was when it went out, without a sound that hadn't
   *   answered, and only one block is heard at a time (`expectAsMeant`), in step with the picture;
   * - with the timer up to 60 ms late, the sounds that are there have no gap at all;
   * - an edit, or a newer one, is what the output plays 175 ms after it;
   * - an output that stood still sounds again within 0.4 s of going on.
   */
  it("edits, late files, late timers, loops and stalls together: no gap, and each edit in time", async () => {
    let seed = 47_517;
    const random = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let round = 0; round < 12; round++) {
      const stalls = round % 4 === 3;
      let come = () => {};
      const there = new Promise<void>((go) => {
        come = go;
      });
      const slow = round % 3 === 2;
      ask = (name) => {
        if (name !== "file-b") return undefined;
        return slow ? new Promise((go) => setTimeout(go, 20 + random(200))) : there;
      };
      let played = from(20, { lo: 20, hi: 60, loop: true });
      const edit = () => {
        const clips = [
          { asset: "a", from: 0, duration: 300, volume: 0.2 + random(80) / 100 },
          { asset: "b", from: random(30), duration: 250, volume: random(100) / 100 },
        ];
        if (random(8) === 0) played = { ...played, hi: 25 + random(200) };
        return soundingOf(clips.map((c, i) => ({ clips: [c], muted: i === 1 && random(4) === 0 })));
      };
      let sounding = edit();
      const edits = [now];
      const wrong: number[] = [];
      const given: { b: Sent; edition: number; output: Out | undefined }[] = [];
      player.watch = (b) => {
        given.push({ b, edition: edits.length - 1, output: outputs.at(-1) });
        const parts = partsAt(played, b.pos, b.mix.left.length);
        const mixed = (items: typeof sounding.items) => {
          const left = new Float32Array(b.mix.left.length).fill(Number.NaN);
          let done = 0;
          for (const p of parts) {
            left.set(mixOf(items, p.start, p.length).left, done);
            done += p.length;
          }
          return left;
        };
        const all = mixed(sounding.items);
        // where a loop begins anew, the sound may have answered for one of the two places only
        const alone = b.late ? mixed(sounding.items.filter((i) => i.asset === "a")) : all;
        const at = firstOff(b.mix.left, all, alone);
        if (at >= 0) wrong.push(b.pos + at);
      };
      player.setSound(sounding, null);
      player.anchor(played);
      let [next, late, ticks, still, went] = [now + 300, 0, 0, 0, now];
      let began = false;
      for (let t = 0; t < 4000; t += 5) {
        now += 5;
        if (late > 0) late -= 5;
        await passTime(late > 0 ? 0 : 5);
        if (late <= 0 && ++ticks % 5 === 0 && random(3) === 0) late = 5 + random(13) * 5;
        if (t === 2500 && round % 3 === 1) come();
        const elapsed = player.elapsed();
        const output = outputs.at(-1);
        if (!output) continue;
        const time = output.time();
        // what is rendered now; a block ends where the next begins
        const last = given.findLast((g) => g.output === output && g.b.at <= time);
        const heard = last && time < last.b.at + last.b.left.length ? last : undefined;
        began ||= heard !== undefined;
        if (!output.moves) went = now;
        if (began && !heard) expect(now - went, `round ${round}, ${t} ms`).toBeLessThan(400);
        if (began && !stalls) {
          expect(heard, `round ${round}, a gap at ${t} ms`).toBeDefined();
          if (!heard) continue;
          const { b, edition } = heard;
          const missed = edits[edition + 1];
          if (missed !== undefined) expect(now - missed).toBeLessThanOrEqual(180);
          if (elapsed > 0)
            expect(Math.abs((b.pos + time - b.at) / 48 - LATENCY - elapsed)).toBeLessThan(1);
        }
        if (stalls && still <= 0 && random(150) === 0) still = 5 + random(120) * 5;
        output.moves = still <= 0;
        still -= 5;
        if (now >= next) {
          next = now + 5 + random(20) * 5;
          sounding = edit();
          edits.push(now);
          player.setSound(sounding, played);
        }
      }
      expect(began).toBe(true);
      expect(wrong).toEqual([]);
      expectAsMeant();
      player.close();
      outputs = [];
      player.setFiles(FILES);
    }
  });

  it("made shorter while it plays, nothing is heard past the new end", async () => {
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    await run(1000);
    const base = (sent[0]?.at ?? 0) - (sent[0]?.pos ?? 0);
    // to 0.15 s from now: three times that was given
    const played = from(0, { hi: 31 });
    player.setSound(soundingOf(ONE, 30, 32), played);
    const end = base + playedLength(played);
    expect(outputs[0]?.time()).toBeLessThan(end - 1440);
    const [left, right] = outputs[0]?.line() ?? [];
    for (const side of [left, right])
      expect(side?.subarray(end + 240).every((x) => x === 0)).toBe(true);
    // and longer again at once: no gap
    player.setSound(soundingOf(ONE), from(0));
    sent = [];
    await run(500);
    expect(sent[0]?.at).toBeLessThanOrEqual(end + 240);
  });

  it("a mix that takes long begins later in step, never on top of the next block", async () => {
    const { items, sources } = soundingOf(ONE);
    slowMix = true;
    mixing.took = () => {
      now += 40;
    };
    player.setSound({ items, sources }, null);
    player.anchor(from(0));
    await run(2000);
    mixing.took = () => {};
    const base = (sent[0]?.at ?? 0) - (sent[0]?.pos ?? 0);
    for (const b of sent) {
      expect(b.at - b.pos).toBe(base);
      expect(b.mix).toEqual(mixOf(items, b.pos, b.mix.left.length));
    }
  });

  it.each([
    ["Play", 60, 0],
    ["Play whose first mix takes as long as a block", 150, 0],
    // one buffer of 512 samples goes by between two looks at the output's time
    ["Play as the output goes on by a buffer", 0, 512 / 48],
  ])("%s begins with its first sample, and so does a jump, muted too", async (_, mix, look) => {
    const { items, sources } = soundingOf(ONE);
    player.setSound({ items, sources }, null);
    for (const [frame, muted] of [
      [0, false],
      [100, false],
      [50, true],
    ] as const) {
      player.setMuted(muted);
      sent = [];
      looking = look;
      // the first mix alone
      mixing.took = () => {
        now += mix;
        mixing.took = () => {};
      };
      player.anchor(from(frame));
      while (sent.length === 0 && player.elapsed() === 0) await run(5);
      looking = 0;
      await run(1000);
      expect(sent[0]?.pos).toBe(0);
      expectSeamless(sent);
      const start = sampleAtFrame(frame, 30);
      for (const b of sent) expect(b.mix).toEqual(mixOf(items, start + b.pos, b.mix.left.length));
      // the picture moved with it
      const heard = (now - (outputs[0]?.began ?? 0) - LATENCY) * 48;
      expect(player.elapsed()).toBeCloseTo((heard - (sent[0]?.at ?? 0)) / 48, 1);
    }
    // later there is something to be in step with: a block whose mix takes long is skipped into
    const base = (sent[0]?.at ?? 0) - (sent[0]?.pos ?? 0);
    sent = [];
    slowMix = true;
    mixing.took = () => {
      now += 550;
      mixing.took = () => {};
    };
    await run(1000);
    expect(sent.some((b) => b.pos % 4800 !== 0)).toBe(true);
    for (const b of sent) expect(b.at - b.pos).toBe(base);
  });

  it("whatever comes in whatever order, what is heard is what was meant", async () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let round = 0; round < 6; round++) {
      let played = null as Played | null;
      let sounding = soundingOf(TWO);
      player.setSound(sounding, null);
      for (let i = 0; i < 25; i++) {
        const output = outputs.at(-1);
        const act = random(8);
        if (act <= 1) {
          played = from(random(250), random(2) ? { lo: 20, hi: 25 + random(200), loop: true } : {});
          player.anchor(played);
        } else if (act <= 4) {
          const cut: Track[] = random(5) === 0 ? [] : TWO;
          sounding = soundingOf(cut.map((t) => ({ ...t, muted: random(3) === 0 })));
          if (played && random(4) === 0) played = { ...played, hi: played.lo + 5 + random(290) };
          player.setSound(sounding, played);
        } else if (act === 5) {
          played = null;
          if (random(2)) player.stop();
          else player.letOut();
        } else if (act === 6) now += random(700);
        else if (output) {
          output.moves = false;
          await run(random(60) * 5);
          output.moves = true;
        }
        await run(random(12) ** 2);
      }
      // left alone it is the mix, in step with the picture
      sounding = soundingOf(TWO);
      player.setSound(sounding, played);
      player.anchor(from(0));
      await run(1000);
      sent = [];
      await run(500);
      expectSeamless(sent);
      for (const b of sent) expect(b.mix).toEqual(mixOf(sounding.items, b.pos, b.mix.left.length));
      expectAsMeant();
      player.stop();
      player.close();
      outputs = [];
      player.setFiles(FILES);
    }
  });

  it("a sound nobody hears now is checked too, once: an export may need it", async () => {
    const asked: string[] = [];
    player.setFiles({
      ...FILES,
      facts: async (name) => {
        asked.push(name);
        throw new SoundError("unreadable", name);
      },
    });
    const quiet = soundingOf([ONE[0] as Track, { ...(TWO[1] as Track), muted: true }]);
    player.setSound(quiet, null);
    player.setSound(quiet, null);
    await run(50);
    expect(asked).toEqual(["file-a", "file-b"]);
    expect([...(reports.at(-1)?.keys() ?? [])]).toEqual(["file-a", "file-b"]);
  });

  it("another project, or none: the files of the last one are let go", () => {
    const close = [vi.fn(), vi.fn()];
    const files = (n: 0 | 1) => ({ ...FILES, close: close[n] as () => void });
    player.setFiles(files(0));
    player.setFiles(files(1));
    expect(close.map((c) => c.mock.calls.length)).toEqual([1, 0]);
    player.close();
    expect(close.map((c) => c.mock.calls.length)).toEqual([1, 1]);
  });

  it("no output to hear it on is told, and taken back once there is one", async () => {
    device = false;
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    await run(1500);
    expect(missing).toEqual([true]);
    player.stop();
    await run(1500);
    device = true;
    player.anchor(from(0));
    await run(100);
    expect(missing).toEqual([true, false]);
    // one that stands still is lost, and told when the next one does too
    player.watch = null;
    for (let i = 0; i < 6000; i += 5) {
      for (const o of outputs) o.moves = false;
      await run(5);
    }
    expect(missing).toEqual([true, false, true]);
    await run(200);
    expect(missing).toEqual([true, false, true]);
    await run(5500);
    expect(missing).toEqual([true, false, true, false]);
  });

  it("plugged in or out while it plays, or just after: told and taken back at once", async () => {
    device = false;
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    await run(500);
    expect(missing).toEqual([true]);
    device = true;
    plugged();
    await run(500);
    expect(missing).toEqual([true, false]);
    // on an output opened anew, in step
    expect(outputs).toHaveLength(2);
    const last = sent.at(-1);
    const heard = (now - (outputs[1]?.began ?? 0) - LATENCY) * 48;
    expect(((last?.pos ?? 0) + heard - (last?.at ?? 0)) / 48).toBeCloseTo(player.elapsed(), 0);
    device = false;
    plugged();
    await run(100);
    expect(missing).toEqual([true, false, true]);
    // paused, and Play within the second before the output rests
    player.stop();
    device = true;
    plugged();
    await run(100);
    expect(missing).toEqual([true, false, true, false]);
    player.anchor(from(0));
    await run(500);
    expect(player.elapsed()).toBeGreaterThan(200);
    // while nothing plays, a missing output is nobody's problem
    player.stop();
    await run(1500);
    device = false;
    plugged();
    await run(100);
    expect(missing).toEqual([true, false, true, false]);
  });

  it("plugged in while the output rests, after nothing was heard for long: taken back", async () => {
    device = false;
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    for (let i = 0; i < 6000; i += 5) {
      for (const o of outputs) o.moves = false;
      await run(5);
    }
    player.stop();
    await run(1500);
    expect(missing).toEqual([true]);
    device = true;
    plugged();
    await run(100);
    expect(missing).toEqual([true, false]);
    // on an output opened anew
    const before = outputs.length;
    player.anchor(from(0));
    await run(500);
    expect(outputs).toHaveLength(before + 1);
    expect(missing).toEqual([true, false]);
  });

  it("an output that takes 4 seconds to wake is waited for, without a warning", async () => {
    player.setSound(soundingOf(ONE), null);
    player.anchor(from(0));
    if (outputs[0]) outputs[0].moves = false;
    await run(4000);
    if (outputs[0]) outputs[0].moves = true;
    await run(1000);
    expect(outputs).toHaveLength(1);
    expect(sent.length).toBeGreaterThan(5);
    expect(missing).toEqual([]);
  });

  it("paused, or at another speed, nothing sounds", async () => {
    player.setSound(soundingOf(ONE), null);
    player.anchor(null);
    expect((await run(500)).at(-1)).toBe(500);
    expect(outputs).toEqual([]);
    player.anchor(from(0));
    await run(500);
    player.stop();
    const stopped = Math.ceil((now - (outputs[0]?.began ?? 0)) * 48);
    sent = [];
    await run(2000);
    expect(sent).toEqual([]);
    expect(
      outputs[0]
        ?.line()[0]
        .subarray(stopped + 1680)
        .every((x) => x === 0),
    ).toBe(true);
    expect(outputs[0]?.resting).toBe(true);
  });
});

it("tells whether an export of some frames has sound, also of a project with a broken track", () => {
  const clips = [{ id: "a", asset: "x", from: 0, duration: 5 }];
  const track = { id: "t", kind: "audio", name: "Sound", clips };
  const heard = (tracks: unknown[], first: number, last: number) =>
    hasSound({ settings: { fps: 30, durationFrames: 30 }, tracks }, 30, { first, last });
  expect([heard([track], 0, 29), heard([track], 4, 9), heard([track], 5, 29)]).toEqual([
    true,
    true,
    false,
  ]);
  expect(heard([{ ...track, muted: true }], 0, 29)).toBe(false);
  expect(heard([null, { kind: "audio", clips: 3 }], 0, 29)).toBe(false);
  expect(heard([null, track], 0, 29)).toBe(true);
  expect(hasSound(undefined, 30, { first: 0, last: 29 })).toBe(false);
});

describe("sounds in Live Checks", () => {
  const assets = ["a", "b", "c"].map((id) => ({ id, path: `assets/${id}.mp3` }));
  const sources = { a: "file-a", b: "file-b", c: "file-c" };
  it("names each file and what is wrong, and leaves out what main said", () => {
    const failures = new Map<string, SoundFailure>([
      ["file-a", { problem: "missing" }],
      ["file-b", { problem: "unreadable" }],
      ["file-c", { problem: "broken", at: 72_000, rate: RATE }],
    ]);
    const all = soundProblems(assets, sources, failures, []);
    expect(all.map((p) => [p.code, p.severity, p.path, p.asset])).toEqual([
      ["missing-asset-file", "error", ["assets", 0, "path"], "a"],
      ["unreadable-asset-file", "error", ["assets", 1, "path"], "b"],
      ["unreadable-asset-file", "warning", ["assets", 2, "path"], "c"],
    ]);
    expect(all[2]?.message).toContain("nothing can be read from second 1.5 on");
    const [said] = all;
    expect(soundProblems(assets, sources, failures, said ? [said] : [])).toHaveLength(2);
  });
});
