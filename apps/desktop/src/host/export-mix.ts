/**
 * The sound of one export, mixed by the engine's one mix (`mixSound`, as the Preview's) a second at
 * a time. The mix is the same whatever the blocks, and longer ones open many sounds less often.
 * Unlike the Preview it always waits for a sound, and it reads one at a time: on a slow disk, many
 * at once would take each other's places in `SoundFiles`, which then gives healthy files up. How
 * long one may take is main's to say, which sees each read from the disk.
 */
import {
  type MixedSound,
  mixSound,
  SOUND_RATE,
  type SoundReader,
  sampleAtFrame,
  soundNeeds,
} from "@kinetic/engine";
import { SoundPrinter } from "../shared/sound-prints.js";
import {
  MAX_OPEN,
  release,
  SoundError,
  type SoundFiles,
  type SoundProblem,
} from "../shared/sound-reader.js";
import type { BrokenSound, ExportSound } from "../worker/protocol.js";

const BLOCK = SOUND_RATE;
/** shortcut: with more sounds than this at once, files are opened anew every second again; raise it
    if projects need it, but each takes about 60 MB in the app (measured with up to 20). */
const MOST_PLACES = 64;

/** The most, by `count`, that two blocks in a row need of `sound`'s clips. */
function mostNeeded(
  { items, start }: ExportSound,
  count: (needed: ExportSound["items"]) => number,
): number {
  let most = 0;
  for (const first of items) {
    // the most are needed where a sound begins in the second of the two
    const block = Math.floor((first.start - start) / BLOCK) - 1;
    const from = start + Math.max(0, block) * BLOCK;
    most = Math.max(most, count(items.filter((i) => i.start < from + 2 * BLOCK && i.end > from)));
  }
  return most;
}

/** How many files to keep open for `sound`: all that two blocks in a row need. The one used longest
    ago closes first, so none that the next block needs does. `SoundFiles` keeps fewer of large ones. */
export const placesFor = (sound: ExportSound): number =>
  Math.min(
    MOST_PLACES,
    Math.max(
      MAX_OPEN,
      mostNeeded(sound, (needed) => new Set(needed.map((i) => i.asset)).size),
    ),
  );

/** How many decoded seconds to keep for `sound`, by the same rule: a block of a clip lies in at most
    3 of its file's, and the next block needs the last of them again. No limit but `SoundFiles`' own
    where clips play one file at once: one can need later what another had, and to decode it again
    took up to three times as long. */
export function secondsFor(sound: ExportSound): number {
  const { items } = sound;
  const shared = items.some((a) =>
    items.some((b) => b !== a && b.asset === a.asset && b.start < a.end && b.end > a.start),
  );
  return shared ? Number.POSITIVE_INFINITY : 3 * mostNeeded(sound, (needed) => needed.length);
}

/** Sounds that stop the export: they can't be opened, or aren't the project's any more. */
export class BadSoundsError extends Error {
  constructor(readonly sounds: ReadonlyMap<string, SoundProblem>) {
    super("The export's sounds can't be read");
    this.name = "BadSoundsError";
  }
}

export class ExportMix {
  /** Samples that were too loud, so far. */
  cut = 0;
  /** Of all that is mixed, to compare the file's sound with. */
  readonly print: SoundPrinter;
  private done = 0;
  private readonly rates = new Map<string, number>();
  /** The first sample, at the sound's own rate, that can't be had. */
  private readonly broken = new Map<string, number>();
  /** By clip: the project's first sample that is silent because its sound broke. */
  private readonly silent = new Map<string, number>();

  constructor(
    private readonly sound: ExportSound,
    private readonly files: Pick<SoundFiles, "facts" | "samples" | "close">,
    /** Told before each sound is read, so that a wait can be limited for it alone. */
    private readonly reading: () => void = () => {},
    /** Gets each stretch before it is cut off at full level, for a `SoundMeter`. */
    private readonly uncut?: (sides: MixedSound["uncut"]) => void,
  ) {
    this.print = new SoundPrinter(sound.length);
  }

  /** Opens every sound, so that one that can't be stops the export before its first frame. */
  async open(): Promise<void> {
    const bad = new Map<string, SoundProblem>();
    for (const asset of new Set(this.sound.items.map((item) => item.asset))) {
      this.reading();
      try {
        this.rates.set(asset, (await this.files.facts(asset)).rate);
      } catch (e) {
        if (!(e instanceof SoundError)) throw e;
        bad.set(asset, e.problem);
      }
    }
    if (bad.size > 0) throw new BadSoundsError(bad);
  }

  /** The next stretch, while the video's first `until` samples aren't all mixed; else null. Who gets
      it can `release` it. */
  async next(until: number): Promise<{ left: Float32Array; right: Float32Array } | null> {
    const { items, length: total } = this.sound;
    if (this.done >= Math.min(until, total)) return null;
    const start = this.sound.start + this.done;
    const length = Math.min(BLOCK, total - this.done);
    const got = new Map<string, readonly Float32Array[]>();
    const keyOf = (asset: string, from: number, to: number) => `${from} ${to} ${asset}`;
    const readers = new Map<string, SoundReader>();
    for (const [asset, rate] of this.rates)
      readers.set(asset, {
        rate,
        read: (from, to) => got.get(keyOf(asset, from, to)) ?? null,
      });
    for (const { item, from, to } of soundNeeds(items, readers, start, length)) {
      const { asset, clipId } = item;
      const key = keyOf(asset, from, to);
      const samples = got.get(key) ?? (await this.read(asset, from, to));
      got.set(key, samples);
      const end = from + (samples[0]?.length ?? 0);
      if (end >= to || !this.broken.has(asset) || this.silent.has(clipId)) continue;
      const at = item.contentStart + Math.ceil((end * SOUND_RATE) / (this.rates.get(asset) ?? 1));
      const silent = Math.max(start, item.start, at);
      if (silent < Math.min(start + length, item.end)) this.silent.set(clipId, silent);
    }
    const { left, right, cut, uncut } = mixSound(items, readers, start, length);
    this.uncut?.(uncut);
    this.cut += cut;
    this.print.add(left, right);
    this.done += length;
    for (const samples of got.values()) release(samples);
    return { left, right };
  }

  /** The samples there are of [from, to): fewer where the sound ends or breaks. */
  private async read(asset: string, from: number, to: number): Promise<Float32Array[]> {
    const good = () => this.broken.get(asset) ?? Number.POSITIVE_INFINITY;
    // each round that fails ends earlier than the one before
    for (let end = Math.min(to, good()); from < end; end = Math.min(to, good())) {
      this.reading();
      try {
        return await this.files.samples(asset, from, end);
      } catch (e) {
        if (!(e instanceof SoundError)) throw e;
        // Only the decoder can confirm a damaged tail. A later disk failure loses the mix.
        if (e.problem !== "broken") {
          let problem: SoundProblem = e.problem;
          if (problem === "missing") problem = "changed";
          if (problem === "unreadable") problem = "unavailable";
          throw new BadSoundsError(new Map([[asset, problem]]));
        }
        this.broken.set(asset, Math.min(end - 1, e.at ?? from));
      }
    }
    return [];
  }

  /** The clips that are silent from some place in the video on, because their sound broke there. */
  brokenOff(fps: number): BrokenSound[] {
    return this.sound.items.flatMap(({ clipId, asset }) => {
      const silent = this.silent.get(clipId);
      if (silent === undefined) return [];
      let frame = Math.ceil((silent * fps) / SOUND_RATE);
      while (sampleAtFrame(frame, fps) > silent) frame--;
      return [{ clipId, asset, frame }];
    });
  }

  close(): void {
    this.files.close();
  }
}
