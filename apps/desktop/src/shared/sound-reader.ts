/**
 * Reads short stretches of sound files, for the Preview's page and the export's. Each page makes
 * one with its own way to ask main for pieces (`SoundPiece`); no path ever reaches it.
 *
 * A sound is decoded in stretches of one second that always begin at the same places, each with the
 * packets before it that its decoder needs. So a sample is the same whoever asks for it, in blocks
 * of any size and from the middle as from the start.
 *
 * Each open file is decoded in a worker of its own (`worker/sound-decoder.ts`), because a file can
 * be made to keep the library that opens it busy. One that takes too long loses its worker, gets one
 * more, and is `unreadable` or `broken` after that; the page and the other files never wait for it.
 */
import type { FromSoundWorker, SoundPiece, Stretch, ToSoundWorker } from "./sound-piece.js";
import { takeTurns } from "./take-turns.js";

/** Decoded sound kept, over all files: about 170 stretches of 48 kHz stereo. */
const MAX_DECODED = 64 * 1_048_576;
/** Files kept open unless who makes a `SoundFiles` says otherwise, each with a worker (a few MB) and
    1 MB undecoded. Asks for more wait their turn. */
export const MAX_OPEN = 16;
/** Bytes of all open files together, from which on no more than `MAX_OPEN` stay open: a long MP3 takes
    memory by its size. 40 of 17 MB took 2.5 GB at the peak, measured in Node. */
const MAX_OPEN_BYTES = 700_000_000;
/** Asks to main at a time for one file. */
const MAX_ASKS = 2;
/** The worker's own computing for one answer, in ticks of 0.1 s: 5 s, and one more for each MB of
    the file, as an MP3 is gone through from its start. Far more than any honest file needs. */
const TICK_MS = 100;
const MOST_TICKS = 50;
/** Ticks (10 s) that a file may wait for one piece while others need its place: its disk may be gone. */
const STUCK_TICKS = 100;

/**
 * `missing`: no file there. `changed`: not the file the project was read with. `unreadable`: it
 * can't be opened as a sound. `broken`: it opened, but can't be read from sample `at` on. `slow`: its
 * disk gives nothing any more (main says so to an export only).
 */
export type SoundProblem = "missing" | "changed" | "unreadable" | "broken" | "slow";

export class SoundError extends Error {
  constructor(
    readonly problem: SoundProblem,
    readonly sound: string,
    /** For `broken`: the first sample, at the sound's own rate, that can't be had. */
    readonly at?: number,
    cause?: unknown,
  ) {
    super(`The sound is ${problem}`, { cause });
    this.name = "SoundError";
  }
}

export interface SoundFacts {
  /** Samples a second: a whole number from 8,000 to 192,000. */
  rate: number;
  channels: number;
}

const { port1: nobody, port2: gone } = new MessageChannel();
gone.close();
/**
 * Gives the memory of arrays back at once, by sending them to nobody: they are empty from then on.
 * An export makes hundreds of MB of them within seconds, and the collector comes late. Their own
 * `transfer(0)` isn't enough: the browser keeps what came in a message until it collects.
 *
 * Never listen on `nobody` or close it: Chromium then sends nothing and empties nothing, without an
 * error. Each array needs a buffer of its own and is released once.
 */
export function release(arrays: readonly Float32Array[]): void {
  nobody.postMessage(
    null,
    arrays.map(({ buffer }) => buffer as ArrayBuffer),
  );
}

export type AskSound = (sound: string, position: number, length: number) => Promise<SoundPiece>;

/** The page's end of a file's worker. */
export interface SoundWorker {
  postMessage(m: ToSoundWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<FromSoundWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}
/** Relative to the page: both pages' schemes serve it. */
const startWorker = (): SoundWorker => new Worker("sound-worker.js", { type: "module" });

/** What main's `reason` for giving no bytes says of the sound. */
export const problemOf = (reason: "missing" | "changed" | "read" | "slow") =>
  reason === "read" ? "unreadable" : reason;

/** Why main gave no bytes. */
class NoPiece extends Error {
  constructor(readonly problem: Exclude<SoundProblem, "broken">) {
    super(`No piece: ${problem}`);
  }
}

class SoundFile {
  readonly opened: Promise<SoundFacts>;
  /** Set once main gives no bytes: the file is then opened anew for the next who asks. An
      `AbortError` when its project or export is over. */
  lost: NoPiece | DOMException | undefined;
  /** Asks that still wait for an answer: a file in use isn't closed to make room. */
  private users = 0;
  /** Pieces that wait for the next ask. */
  private readonly paused: (() => void)[] = [];
  private readonly opening = Promise.withResolvers<SoundFacts>();
  private readonly pending = new Map<number, PromiseWithResolvers<Stretch> & { second: number }>();
  private asked = 0;
  /** The worker is gone. The text: it was the file's fault, and what is asked from then on is broken. */
  private ended: true | string | undefined;
  private isOpen = false;
  private started = false;
  /** Pieces the worker waits for. */
  private wanted = 0;
  /** Its bytes, once main gave the first piece. */
  size = 0;
  private clock: ReturnType<typeof setInterval> | undefined;
  private ticks = 0;
  /** Ticks in which someone waited, since main last gave a piece. */
  private unanswered = 0;
  private worker: SoundWorker;
  private again = false;
  private readonly inTurn = takeTurns(MAX_ASKS);

  constructor(
    readonly name: string,
    private readonly ask: AskSound,
    private readonly start: () => SoundWorker,
    /** Its place may be free now. */
    private readonly freed: () => void,
  ) {
    this.opened = this.opening.promise;
    this.opened.catch(() => {});
    this.worker = this.work();
  }

  private work(): SoundWorker {
    const worker = this.start();
    worker.onmessage = ({ data }) => {
      if (worker === this.worker) this.hear(data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      if (worker === this.worker) this.giveUp(e.message || "Its worker stopped");
    };
    this.watch();
    return worker;
  }

  /** Whether it holds a place: its worker lives. */
  get open(): boolean {
    return !this.ended;
  }
  /** Whether it may lose its place to another file. */
  get idle(): boolean {
    return this.users === 0;
  }
  get stuck(): boolean {
    return this.unanswered > STUCK_TICKS;
  }

  private hear(m: FromSoundWorker): void {
    if (this.ended) return;
    this.started = true;
    if (m.type === "ask") {
      void this.give(m);
      return;
    }
    if (m.type === "stretch") {
      this.pending.get(m.id)?.resolve(m);
      this.pending.delete(m.id);
    } else {
      this.isOpen = true;
      if (m.type === "opened") this.opening.resolve({ rate: m.rate, channels: m.channels });
      else this.giveUp(m.why);
    }
    this.watch();
  }

  private async give({ id, position, length }: Extract<FromSoundWorker, { type: "ask" }>) {
    this.wanted++;
    // Whoever asked has gone (a jump far into an MP3 reads all before it). Failing here would make
    // Mediabunny lose its place, so it waits, and goes on from there with the next ask.
    while (this.users === 0) await new Promise<void>((go) => this.paused.push(go));
    const piece = await this.inTurn(async () =>
      this.ended ? null : this.ask(this.name, position, length),
    ).catch((): SoundPiece => ({ reason: "read" }));
    if (this.ended) return;
    if (piece && "bytes" in piece && piece.bytes.length === length) {
      this.size = piece.size;
      this.wanted--;
      this.unanswered = 0;
      // handed over, not copied: nobody here reads it again
      this.worker.postMessage({ type: "piece", id, piece }, [piece.bytes.buffer as ArrayBuffer]);
      return;
    }
    const reason = piece && "reason" in piece ? piece.reason : "changed";
    this.lose(
      piece
        ? new NoPiece(problemOf(reason))
        : new DOMException("The project or export is over", "AbortError"),
    );
  }

  /** Starts or stops the clock that limits the worker's computing for the answer it owes. */
  private watch(): void {
    this.ticks = 0;
    const owes = !this.ended && (!this.isOpen || this.pending.size > 0);
    if (owes) this.clock ??= setInterval(() => this.tick(), TICK_MS);
    else {
      clearInterval(this.clock);
      this.clock = undefined;
    }
  }

  /** Counts only while the worker computes: not while it loads or waits for a piece, so a slow disk
      costs a file nothing. Nor does a page that is held up: that is one late tick, not many. */
  private tick(): void {
    if (this.wanted > 0) {
      if (!this.idle) this.unanswered++;
      if (this.stuck) this.freed();
    } else if (this.started && ++this.ticks > MOST_TICKS + this.size / 1_048_576)
      this.tookTooLong();
  }

  /** The system can be what is slow, once. So the file gets one more worker, which owes what the
      first did, and no third. The first waited for no piece, or its time would have stood still. */
  private tookTooLong(): void {
    if (this.again) {
      this.giveUp("It took too long");
      return;
    }
    this.again = true;
    this.worker.terminate();
    this.isOpen = false;
    this.started = false;
    this.worker = this.work();
    for (const [id, { second }] of this.pending)
      this.worker.postMessage({ type: "decode", id, second });
  }

  async decode(second: number): Promise<Stretch> {
    await this.opened;
    if (this.lost) throw this.lost;
    if (this.ended) return { channels: [], length: 0, broken: String(this.ended) };
    const answer = Promise.withResolvers<Stretch>();
    this.pending.set(++this.asked, { ...answer, second });
    this.worker.postMessage({ type: "decode", id: this.asked, second });
    if (this.pending.size === 1) this.watch();
    return answer.promise;
  }

  /** The file's own fault. It isn't opened again for it. */
  private giveUp(why: string): void {
    if (this.ended) return;
    const waiting = [...this.pending.values()];
    this.end(why);
    this.opening.reject(new Error(why));
    for (const { resolve } of waiting) resolve({ channels: [], length: 0, broken: why });
  }

  private lose(why: NoPiece | DOMException): void {
    if (this.ended) return;
    this.lost = why;
    const waiting = [...this.pending.values()];
    this.end(true);
    this.opening.reject(why);
    for (const { reject } of waiting) reject(why);
  }

  private end(how: true | string): void {
    this.ended = how;
    this.pending.clear();
    this.worker.terminate();
    this.watch();
    this.freed();
  }

  /** Someone asks: reading goes on. */
  join(): void {
    this.users++;
    for (const go of this.paused.splice(0)) go();
  }
  leave(): void {
    if (--this.users === 0) this.freed();
  }

  /** Its place goes to another file, though someone waits for it. */
  giveWay(): void {
    this.lose(new NoPiece("unreadable"));
  }

  close(): void {
    this.lose(new DOMException("The file was closed", "AbortError"));
  }
}

export class SoundFiles {
  // both in the order they were last used
  private readonly files = new Map<string, SoundFile>();
  private readonly stretches = new Map<string, { promise: Promise<Stretch>; bytes: number }>();
  private decoded = 0;
  /** Asks for files that found no place. */
  private waiting: (() => void)[] = [];
  private closed = false;

  constructor(
    private readonly ask: AskSound,
    private readonly start: () => SoundWorker = startWorker,
    private readonly places = MAX_OPEN,
    /** Decoded seconds kept, over all files, where `MAX_DECODED` allows more. */
    private readonly seconds = Number.POSITIVE_INFINITY,
  ) {}

  /** Opens a sound and decodes its first packet: `missing`, `changed` or `unreadable` otherwise. */
  facts(sound: string, signal?: AbortSignal): Promise<SoundFacts> {
    return this.use(sound, signal, async (file) => {
      const { rate, channels } = await file.opened;
      return { rate, channels };
    });
  }

  /**
   * The samples [from, to) of every channel, at the sound's own rate. Shorter where the sound ends,
   * empty after it. Rejects with a `SoundError`, or as `signal` says once it is aborted.
   *
   * The arrays are the caller's own: it may keep and change them, so the mix (`mixSound`) can hold
   * them. Ask well before they are to be heard: an MP3 has no index, so the first jump far into a
   * long one reads everything before that place, about a second for an hour of sound. An aborted
   * ask stops that reading; the next one for the same sound goes on from there.
   */
  async samples(
    sound: string,
    from: number,
    to: number,
    signal?: AbortSignal,
  ): Promise<Float32Array[]> {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
      throw new RangeError(`Not a stretch of sound: ${from} to ${to}`);
    return this.use(sound, signal, async (file) => {
      const { rate, channels } = await file.opened;
      const out = Array.from({ length: channels }, () => new Float32Array(to - from));
      let length = 0;
      for (let second = Math.floor(from / rate); second * rate < to; second++) {
        const stretch = await this.stretch(file, second, rate * channels * 4);
        signal?.throwIfAborted();
        const start = second * rate;
        const [first, end] = [Math.max(from, start), Math.min(to, start + stretch.length)];
        if (first < end) {
          for (const [c, channel] of stretch.channels.entries())
            out[c]?.set(channel.subarray(first - start, end - start), first - from);
          length = end - from;
        }
        if (stretch.broken && to > start + stretch.length)
          throw new SoundError("broken", sound, start + stretch.length, stretch.broken);
      }
      return length === to - from ? out : out.map((channel) => channel.subarray(0, length));
    });
  }

  /** Stops all reading and forgets everything. Whoever still waits gets an `AbortError`. */
  close(): void {
    this.closed = true;
    for (const file of [...this.files.values()]) this.drop(file);
    this.stretches.clear();
    this.freed();
  }

  private async use<T>(
    sound: string,
    signal: AbortSignal | undefined,
    work: (file: SoundFile) => Promise<T>,
  ): Promise<T> {
    signal?.throwIfAborted();
    this.throwIfClosed();
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    const stop = () => reject(signal?.reason);
    signal?.addEventListener("abort", stop, { once: true });
    const run = async () => {
      let file = this.fileOf(sound);
      while (!file) {
        await new Promise<void>((go) => this.waiting.push(go));
        signal?.throwIfAborted();
        this.throwIfClosed();
        file = this.fileOf(sound);
      }
      file.join();
      try {
        return await Promise.race([work(file), aborted]);
      } catch (cause) {
        this.throwIfClosed();
        if (cause instanceof SoundError) throw cause;
        signal?.throwIfAborted();
        if (file.lost) this.drop(file);
        if (file.lost instanceof DOMException) throw file.lost;
        throw new SoundError(file.lost?.problem ?? "unreadable", sound, undefined, cause);
      } finally {
        file.leave();
      }
    };
    try {
      return await Promise.race([run(), aborted]);
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }

  private throwIfClosed(): void {
    if (this.closed) throw new DOMException("The sounds were closed", "AbortError");
  }

  /** The file, opened if it isn't, or undefined while there is no place for it. */
  private fileOf(sound: string): SoundFile | undefined {
    let file = this.files.get(sound);
    if (!file) {
      for (let open = this.opened(); !this.hasPlace(open); open = this.opened()) {
        const [idle, stuck] = [open.find((other) => other.idle), open.find((other) => other.stuck)];
        if (idle) this.drop(idle);
        else if (stuck) stuck.giveWay();
        else return undefined;
      }
      file = new SoundFile(sound, this.ask, this.start, () => this.freed());
    }
    this.files.delete(sound);
    this.files.set(sound, file);
    return file;
  }

  private opened(): SoundFile[] {
    return [...this.files.values()].filter((file) => file.open);
  }

  /** Whether one more may be opened beside these. */
  private hasPlace(open: readonly SoundFile[]): boolean {
    if (open.length >= this.places) return false;
    return open.length < MAX_OPEN || open.reduce((n, { size }) => n + size, 0) < MAX_OPEN_BYTES;
  }

  /** A place may be free: those who wait look again, first come, first served. */
  private freed(): void {
    for (const go of this.waiting.splice(0)) go();
  }

  private drop(file: SoundFile): void {
    file.close();
    if (this.files.get(file.name) === file) this.files.delete(file.name);
  }

  private stretch(file: SoundFile, second: number, bytes: number): Promise<Stretch> {
    const key = `${second} ${file.name}`;
    let kept = this.stretches.get(key);
    if (kept) this.stretches.delete(key);
    else {
      const made = { promise: file.decode(second), bytes };
      kept = made;
      this.decoded += bytes;
      made.promise.catch(() => {
        if (this.stretches.get(key) !== made) return;
        this.stretches.delete(key);
        this.decoded -= bytes;
      });
    }
    this.stretches.set(key, kept);
    for (const [old, { promise, bytes: size }] of this.stretches) {
      const fits = this.decoded <= MAX_DECODED && this.stretches.size <= this.seconds;
      if (fits || old === key) break;
      this.stretches.delete(old);
      this.decoded -= size;
      // `samples` copies as soon as it is there: whoever waits for it already comes before this
      promise.then(
        ({ channels }) => release(channels),
        () => {},
      );
    }
    return kept.promise;
  }
}
