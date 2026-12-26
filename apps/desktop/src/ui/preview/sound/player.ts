/**
 * Plays the project's sound at 1×: reads what the engine's mix needs, mixes blocks ahead of time
 * and gives them to the output, each at its sample. `elapsed()` is the time the picture goes by.
 *
 * Positions count samples played since the anchor (`partsAt`); `base` is the output's sample at
 * which position 0 is heard. Everything given to the output is kept until it was heard, so where
 * the sound breaks off (a jump, an edit, a sound that comes late) the step to what follows is known
 * and fades out over 5 ms. Blocks that follow each other differ by no step, so nothing is added.
 *
 * What holds, whatever comes and however often, since the last Play or seek:
 * - The next block never leaves a hole after what was given, and an edit never moves it later.
 * - Each turn of the timer gives all that is due before `LATEST`, with the sounds that are there.
 * So the sounds that are there have no gap while the timer comes within `LATEST` - `SOONEST`
 * (95 ms) less the output's own buffer, as its time goes on by a whole buffer at once: with
 * timers about 90 ms apart, 2048 samples gave gaps of 11 ms and 4096 gave 30 ms. An edit, or a
 * newer one, is heard `JOIN` after it at the latest.
 */
import {
  mixSound,
  SOUND_RATE,
  type SoundItem,
  type SoundReader,
  soundNeeds,
} from "@kinetic/engine";
import { SoundError, type SoundFacts, type SoundFiles } from "../../../shared/sound-reader.js";
import type { SoundFailure } from "../../../shared/sound-words.js";
import { takeTurns } from "../../../shared/take-turns.js";
import type { SoundOutput } from "./output.js";
import { HeardTime, PlayClock } from "./play-clock.js";
import { type Part, type Played, partsAt, playedLength } from "./played.js";

const samples = (ms: number) => (SOUND_RATE * ms) / 1000;
const BLOCK = samples(100);
/** Mixed and given to the output ahead of time. */
const AHEAD = samples(500);
/** Blocks read ahead of time, those given to the output left out. */
const PLANNED = 10;
/** The output needs a block this long before it is heard. */
const SOONEST = samples(30);
/** A block due before this goes out with the sounds that are there. A `PUMP_MS` and 70 ms more
    before `SOONEST`, for a timer that comes late. */
const LATEST = samples(125);
/** Where an edit replaces what was given: 50 ms before it is due, to read what it needs. */
const JOIN = samples(175);
/** With this much given ahead, one more block is mixed at each turn of the timer, not all that are
    due: an edit mixes everything ahead anew, and a drag does so many times a second. */
const ENOUGH = samples(150);
const FADE = samples(5);
const PUMP_MS = 25;
/** A new output that nothing is heard from after this long is reported and opened again: a
    Bluetooth one may take seconds to wake. */
const REOPEN_MS = 5000;
/** The output rests this long after the last sound. */
const REST_MS = 1000;
/** A sound that has given nothing for this long is reported; reading goes on. */
const SLOW_MS = 5000;

/** What there is to hear: `resolveSound`'s items, and each asset's name for the reader. */
export interface Sounding {
  items: readonly SoundItem[];
  sources: Readonly<Record<string, string>>;
}

type Files = Pick<SoundFiles, "facts" | "samples" | "close">;
type Sides = [left: number, right: number];

/** A block that will be or was given to the output. */
interface Planned {
  pos: number;
  length: number;
  /** What it plays, from one sample before it on. */
  parts: Part[];
  got: Map<string, readonly Float32Array[]>;
  ready: boolean;
}

/** What went to the output: the mix from position `pos` on, `step` fading out over it. */
export interface Sent {
  at: number;
  pos: number;
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
  /** The mix alone. */
  mix: { left: Float32Array; right: Float32Array };
  step: Sides;
  /** A sound wasn't there in time. */
  late: boolean;
  /** The page or the output stood still for longer than what was given, so there is a gap before. */
  held: boolean;
}

const keyOf = (token: string, from: number, to: number) => `${from} ${to} ${token}`;

export class SoundPlayer {
  /** Tests: sees each block that goes to the output. */
  watch: ((block: Sent) => void) | null = null;
  private files: Files | null = null;
  private sounding: Sounding = { items: [], sources: {} };
  private readonly facts = new Map<string, SoundFacts>();
  private readonly failures = new Map<string, SoundFailure>();
  /** Sounds not asked for again before the next anchor. */
  private readonly given = new Set<string>();
  /** Sounds looked at once already, whether or not they are heard now. */
  private readonly checked = new Set<string>();
  private inTurn = takeTurns(2);

  private run: Played | null = null;
  /** The frames have ended; what was to be heard still is. */
  private ending = false;
  private stale = false;
  /** The timer has come round since a block was mixed. */
  private turn = false;
  /** The page must be back before this sample of the output, or there is a gap. */
  private safe = Number.POSITIVE_INFINITY;
  private held = false;
  private base: number | undefined;
  private plans: Planned[] = [];
  private planned = 0;
  private reading = new AbortController();
  private sent: Pick<Sent, "at" | "left" | "right">[] = [];

  private output: SoundOutput | undefined;
  private opened = Number.NEGATIVE_INFINITY;
  private resting = true;
  private muted = false;
  private quiet = 0;
  /** Why nobody hears it: there is no device, or no output moves. */
  private noDevice = false;
  private unheard = false;
  private toldMissing = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly clock = new PlayClock();
  private readonly heardTime = new HeardTime();

  constructor(
    /** The output calls `changed` when a device came or went. */
    private readonly open: (changed: () => void) => SoundOutput,
    private readonly now: () => number,
    /** Called when the failures, by source name, or whether there is no output have changed. */
    private readonly tell: (failures: ReadonlyMap<string, SoundFailure>, noOutput: boolean) => void,
  ) {}

  /** Another project, or none: nothing of the last one sounds or stays open. */
  setFiles(files: Files | null): void {
    this.stop();
    this.files?.close();
    this.files = files;
    this.sounding = { items: [], sources: {} };
    this.facts.clear();
    this.failures.clear();
    this.given.clear();
    this.checked.clear();
    this.inTurn = takeTurns(2);
  }

  /** What there is to hear from now on; `played` while it plays, as the length can have changed. */
  setSound(sounding: Sounding, played: Played | null): void {
    this.sounding = sounding;
    // the ones not heard now too (muted, or by solo): an export may need them
    for (const name of new Set(Object.values(sounding.sources)))
      if (!this.checked.has(name)) {
        this.checked.add(name);
        void this.inTurn(() => this.factsOf(name));
      }
    if (!this.run || this.ending) {
      this.stop();
      return;
    }
    if (played) this.run = played;
    this.stale = true;
    if (sounding.items.length > 0) this.start();
    else {
      this.breakOff();
      this.clock.followComputer(this.now());
    }
  }

  /** Silences the output alone: the mix, the blocks and the clock go on as before. */
  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    this.output?.mute(muted, this.output.time());
  }

  /** A new anchor: time is 0 again. Null: played without sound. `hold`: how long it may wait for
      its sounds and the output (`PlayClock.start`). */
  anchor(played: Played | null, hold?: number): void {
    this.breakOff();
    this.run = played;
    this.ending = false;
    this.given.clear();
    const sounds = played !== null && this.sounding.items.length > 0;
    this.clock.start(this.now(), sounds, hold);
    if (sounds) this.start();
  }

  /** Time played since the anchor, in ms. */
  elapsed(): number {
    return this.clock.read(this.now(), this.heard());
  }

  /** The frames have ended: the last one's sound is still heard. */
  letOut(): void {
    if (this.run && this.base !== undefined) this.ending = true;
    else this.stop();
  }

  stop(): void {
    this.breakOff();
    this.run = null;
    this.ending = false;
  }

  close(): void {
    this.setFiles(null);
    clearInterval(this.timer);
    this.timer = undefined;
    this.output?.close();
    this.output = undefined;
    this.resting = true;
  }

  private heard(): number | null {
    return this.output && !this.resting
      ? this.heardTime.read(this.now(), this.output.heard())
      : null;
  }

  private start(): void {
    if (!this.output) this.reopen();
    else if (this.resting) {
      this.heardTime.reset(this.output.heard());
      this.opened = this.now();
      this.output.wake();
      void this.lookFor(this.output);
    }
    this.resting = false;
    this.quiet = 0;
    this.timer ??= setInterval(() => {
      this.turn = true;
      this.pump(true);
    }, PUMP_MS);
    this.pump();
  }

  private reopen(): void {
    this.output?.close();
    this.output = undefined;
    this.heardTime.reset();
    this.opened = this.now();
    this.base = undefined;
    this.safe = Number.POSITIVE_INFINITY;
    this.sent = [];
    try {
      this.output = this.open(() => {
        if (this.output) void this.lookFor(this.output);
      });
      // silent before the first block, which is given at least `SOONEST` ahead
      if (this.muted) this.output.mute(true, this.output.time());
      this.output.wake();
      void this.lookFor(this.output);
    } catch {
      // as an output that nothing is heard from: the picture goes on, and it is tried again
    }
  }

  private async lookFor(output: SoundOutput): Promise<void> {
    const there = await output.device();
    // one that goes while nothing plays is looked for again at the next Play
    if (output !== this.output || (!there && this.resting)) return;
    const back = there && this.noDevice;
    this.noDevice = !there;
    // what nothing was heard from had no device: the new one gets its own 5 seconds
    if (back) this.unheard = false;
    this.tellMissing();
    if (!back) return;
    // what was opened without a device may never find one
    if (this.resting) {
      output.close();
      this.output = undefined;
    } else {
      this.held = true;
      this.stale = true;
      this.reopen();
    }
  }

  private tellMissing(): void {
    const missing = this.noDevice || this.unheard;
    if (missing === this.toldMissing) return;
    this.toldMissing = missing;
    this.report();
  }

  private report(): void {
    this.tell(this.failures, this.toldMissing);
  }

  /** What isn't heard yet is dropped, with a short fade; at once while muted, as what comes next
      may be heard. */
  private breakOff(): void {
    this.reading.abort();
    this.reading = new AbortController();
    this.plans = [];
    this.planned = 0;
    this.stale = false;
    if (this.output && this.base !== undefined) {
      if (this.muted) this.cut(this.output.time());
      else this.fadeOut(this.output.time() + SOONEST);
    }
    this.base = undefined;
    this.safe = Number.POSITIVE_INFINITY;
    this.held = false;
  }

  /** Ends what was given to the output at sample `at`, without a click. */
  private fadeOut(at: number): void {
    const silence = new Float32Array(FADE);
    const step = this.valueAt(at - 1);
    this.cut(at);
    if (step[0] !== 0 || step[1] !== 0) this.give(at, silence, silence, step);
  }

  private cut(at: number): void {
    if (this.end() <= at) return;
    this.output?.cut(at);
    this.sent = this.sent
      .filter((b) => b.at < at)
      .map((b) => ({
        at: b.at,
        left: b.left.subarray(0, at - b.at),
        right: b.right.subarray(0, at - b.at),
      }));
  }

  private end(): number {
    const last = this.sent.at(-1);
    return last ? last.at + last.left.length : Number.NEGATIVE_INFINITY;
  }

  /** What the output was given for sample `at`. */
  private valueAt(at: number): Sides {
    const block = this.sent.find((b) => b.at <= at && at < b.at + b.left.length);
    return [block?.left[at - block.at] ?? 0, block?.right[at - block.at] ?? 0];
  }

  /** Gives `left` and `right` to the output, with `step` fading out over them. */
  private give(at: number, left: Float32Array, right: Float32Array, step: Sides) {
    const faded = [left, right].map((side, c) => {
      const out = new Float32Array(side);
      const by = step[c] ?? 0;
      if (by !== 0)
        for (let i = 0; i < FADE && i < out.length; i++)
          (out[i] as number) += by * (1 - (i + 1) / FADE);
      return out;
    }) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
    this.output?.play(at, ...faded);
    this.sent.push({ at, left: faded[0], right: faded[1] });
    return faded;
  }

  private pump(onTimer = false): void {
    const { run } = this;
    const now = this.now();
    if (!run || this.sounding.items.length === 0) {
      if (!this.quiet) this.quiet = now;
      if (now - this.quiet < REST_MS) return;
      this.output?.rest();
      this.resting = true;
      this.sent = [];
      clearInterval(this.timer);
      this.timer = undefined;
      return;
    }
    const heard = this.heard();
    const elapsed = this.clock.read(now, heard);
    if (heard === null) {
      if (this.ending) {
        this.stop();
        return;
      }
      const lost = this.base !== undefined;
      if (lost || now - this.opened >= REOPEN_MS) {
        this.held = true;
        this.unheard ||= !lost;
        this.dropPlans();
        this.reopen();
      }
    } else this.unheard = false;
    this.tellMissing();
    const { output } = this;
    if (!output) return;
    const time = output.time();
    // it stood still for a moment and the picture went on without it: it joins again
    const stood = heard !== null && this.base !== undefined && !this.clock.followsSound;
    // the output's sample for the next block: after what was given, or where an edit waits to go
    const waits = this.plans[0]?.pos ?? this.planned;
    const follows = Math.min(this.end(), (this.base ?? Number.POSITIVE_INFINITY) + waits);
    const from = Math.min(Math.max(follows, time + SOONEST), time + JOIN);
    if (stood) this.base = undefined;
    if (stood || time > this.safe) this.held = true;
    // an edit, or the page was held up for longer than what was planned
    const [next] = this.plans;
    const behind = this.base !== undefined && next && this.base + next.pos + BLOCK < time;
    let anew = this.stale || behind || stood;
    if (anew) {
      this.dropPlans();
      this.planned = this.base === undefined ? 0 : Math.max(0, from - this.base);
    }
    if (heard !== null && this.base === undefined) {
      if (this.clock.waits) {
        this.plan(run);
        // a second block too, so the next can take its time
        if (!this.plans.slice(0, 2).every((p) => p.ready)) return;
        // `hand` gives the first at once, and says where it begins
        this.base = time + SOONEST;
      } else {
        this.base = Math.round(samples(heard - elapsed));
        this.dropPlans();
        this.planned = Math.max(0, from - this.base);
        anew = true;
        this.clock.followSound((this.base * 1000) / SOUND_RATE);
      }
    }
    this.plan(run);
    if (this.base === undefined) return;
    // it may end sooner now
    const end = this.base + playedLength(run);
    if (anew && this.end() > end) this.fadeOut(Math.max(time + SOONEST, end));
    // not at once: even what was read before takes a moment
    if (!anew) this.hand(output, run, this.base, onTimer);
    this.safe = Math.max(this.end(), time + LATEST) - SOONEST;
    this.sent = this.sent.filter((b) => b.at + b.left.length > time - SOUND_RATE);
    if (this.ending && this.base + playedLength(run) + FADE < time) this.stop();
  }

  private dropPlans(): void {
    this.reading.abort();
    this.reading = new AbortController();
    this.plans = [];
    this.stale = false;
  }

  /** Gives the output the blocks that are ready, and at a turn of the timer those that are due: when
      one sound has just been read, the others may be halfway. */
  private hand(output: SoundOutput, run: Played, base: number, onTimer: boolean): void {
    for (let block = this.plans[0]; block; block = this.plans[0]) {
      const time = output.time();
      if (base + block.pos > time + AHEAD) return;
      if (!block.ready && !(onTimer && base + block.pos <= time + LATEST)) return;
      const first = this.clock.waits;
      // the page was held up, or an edit's block took its time: it begins later, in step
      let skip = first ? 0 : Math.max(0, time + SOONEST - (base + block.pos));
      if (skip < block.length) {
        if (this.end() >= time + ENOUGH && !this.turn) return;
        this.turn = false;
      }
      this.plans.shift();
      this.plan(run);
      if (skip >= block.length) continue;
      const mix = this.mix(block);
      const mixed = output.time();
      // nothing plays yet that the first block must be in step with: it begins later, whole
      if (first) {
        this.base = base = mixed + SOONEST;
        this.clock.followSound((base * 1000) / SOUND_RATE);
      }
      // the same for a mix that took long: a block given too late would play over the next
      skip = Math.max(skip, mixed + FADE - (base + block.pos));
      if (skip >= block.length) continue;
      const at = base + block.pos + skip;
      const before = this.valueAt(at - 1);
      const step: Sides = [before[0] - (mix.left[skip] ?? 0), before[1] - (mix.right[skip] ?? 0)];
      const own = { left: mix.left.subarray(skip + 1), right: mix.right.subarray(skip + 1) };
      this.cut(at);
      const [left, right] = this.give(at, own.left, own.right, step);
      const { held } = this;
      this.held = false;
      const pos = block.pos + skip;
      this.watch?.({ at, pos, left, right, mix: own, step, late: !block.ready, held });
      if (block.pos + block.length >= playedLength(run)) this.fadeOut(this.end());
    }
  }

  private mix(block: Planned): { left: Float32Array; right: Float32Array } {
    const left = new Float32Array(block.length + 1);
    const right = new Float32Array(block.length + 1);
    const readers = new Map<string, SoundReader>();
    for (const [asset, name] of Object.entries(this.sounding.sources)) {
      const rate = this.facts.get(name)?.rate;
      if (rate !== undefined)
        readers.set(asset, {
          rate,
          read: (from, to) => block.got.get(keyOf(name, from, to)) ?? null,
        });
    }
    let done = 0;
    for (const { start, length } of block.parts) {
      const part = mixSound(this.sounding.items, readers, start, length);
      left.set(part.left, done);
      right.set(part.right, done);
      done += length;
    }
    return { left, right };
  }

  /** Reads ahead, from position `planned` on. */
  private plan(run: Played): void {
    const total = playedLength(run);
    while (this.plans.length < PLANNED && this.planned < total) {
      const pos = this.planned;
      const length = Math.min(BLOCK, total - pos);
      const parts = partsAt(run, pos - 1, length + 1);
      const block: Planned = { pos, length, parts, got: new Map(), ready: false };
      this.plans.push(block);
      this.planned += length;
      const reading = this.reading.signal;
      void this.read(block, reading).then(() => {
        block.ready = true;
        if (!reading.aborted && this.plans[0] === block) this.pump();
      });
    }
  }

  /** Reads what the mix needs for `block`; never fails: what can't be had is silent. */
  private async read(block: Planned, signal: AbortSignal): Promise<void> {
    const { items, sources } = this.sounding;
    const [from, to] = [
      Math.min(...block.parts.map((p) => p.start)),
      Math.max(...block.parts.map((p) => p.start + p.length)),
    ];
    const heard = items.filter((i) => i.start < to && i.end > from);
    await Promise.all(
      [...new Set(heard.map((i) => i.asset))].map(async (asset) => {
        const name = sources[asset];
        if (name === undefined) return;
        const rate = (this.facts.get(name) ?? (await this.factsOf(name, signal)))?.rate;
        if (rate === undefined || signal.aborted) return;
        const own = heard.filter((i) => i.asset === asset);
        const readers = new Map([[asset, { rate, read: () => null }]]);
        for (const { start, length } of block.parts)
          for (const need of soundNeeds(own, readers, start, length)) {
            const got = await this.samplesOf(name, need.from, need.to, signal);
            if (got) block.got.set(keyOf(name, need.from, need.to), got);
          }
      }),
    );
  }

  /** Opens a sound. Undefined when it can't be had, which `tell` hears. */
  async factsOf(name: string, signal?: AbortSignal): Promise<SoundFacts | undefined> {
    const { files } = this;
    if (!files || this.given.has(name)) return undefined;
    const known = this.facts.get(name);
    if (known) return known;
    const facts = await this.within(name, files.facts(name, signal), signal);
    if (facts && files === this.files) this.facts.set(name, facts);
    return facts;
  }

  /** The samples there are of [from, to): fewer where the sound ends or is broken. */
  private async samplesOf(name: string, from: number, to: number, signal: AbortSignal) {
    const { files } = this;
    const good = () => this.failures.get(name)?.at ?? Number.POSITIVE_INFINITY;
    const ask = () => {
      const end = Math.min(to, good());
      return files && from < end && !this.given.has(name)
        ? this.within(name, files.samples(name, from, end, signal), signal)
        : undefined;
    };
    const before = good();
    // it broke within what was asked: what comes before that is fine
    return (await ask()) ?? (good() < before ? ask() : undefined);
  }

  /** `work`, or undefined and a failure noted. One that takes long is noted meanwhile. */
  private async within<T>(name: string, work: Promise<T>, signal?: AbortSignal) {
    const { files } = this;
    const current = () => files === this.files && !signal?.aborted;
    const tell = () => {
      if (current() && !this.failures.has(name)) this.fail(name, { problem: "slow" });
    };
    const slow = setTimeout(tell, SLOW_MS);
    try {
      const got = await work;
      // it is there after all; a broken place stays, and what was given up since this was asked
      const over = !this.given.has(name) && this.failures.get(name)?.at === undefined;
      if (current() && over && this.failures.delete(name)) this.report();
      return got;
    } catch (e) {
      if (current() && e instanceof SoundError) {
        const rate = this.facts.get(name)?.rate;
        const broken = e.at !== undefined && rate !== undefined;
        if (!broken) this.given.add(name);
        this.fail(name, { problem: e.problem, ...(broken ? { at: e.at, rate } : {}) });
      }
      return undefined;
    } finally {
      clearTimeout(slow);
    }
  }

  /** Asks anew for a sound that couldn't be had. What was wrong with it stays told until it opens. */
  async retry(name: string): Promise<void> {
    const { files } = this;
    this.given.delete(name);
    const facts = await this.factsOf(name);
    if (facts && files === this.files && this.failures.delete(name)) this.report();
  }

  /** Notes what is wrong with a sound, which `tell` hears. */
  fail(name: string, failure: SoundFailure): void {
    this.failures.set(name, failure);
    this.report();
  }
}
