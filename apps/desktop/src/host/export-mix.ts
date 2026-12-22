/**
 * The sound of one export, mixed by the engine's one mix (`mixSound`, as the Preview's) a second at
 * a time. The mix is the same whatever the blocks, and longer ones open many sounds less often.
 * Unlike the Preview it always waits for a sound.
 */
import { mixSound, SOUND_RATE, type SoundReader, sampleAtFrame, soundNeeds } from "@kinetic/engine";
import { SoundError, type SoundFiles, type SoundProblem } from "../shared/sound-reader.js";
import type { BrokenSound, ExportSound } from "../worker/protocol.js";

const BLOCK = SOUND_RATE;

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
  private done = 0;
  private readonly rates = new Map<string, number>();
  /** The first sample, at the sound's own rate, that can't be had. */
  private readonly broken = new Map<string, number>();

  constructor(
    private readonly sound: ExportSound,
    private readonly files: Pick<SoundFiles, "facts" | "samples" | "close">,
  ) {}

  /** Opens every sound, so that one that can't be stops the export before its first frame. */
  async open(): Promise<void> {
    const assets = [...new Set(this.sound.items.map((item) => item.asset))];
    const bad = await Promise.all(
      assets.map(async (asset): Promise<[string, SoundProblem][]> => {
        try {
          this.rates.set(asset, (await this.files.facts(asset)).rate);
          return [];
        } catch (e) {
          if (e instanceof SoundError) return [[asset, e.problem]];
          throw e;
        }
      }),
    );
    if (bad.some((b) => b.length > 0)) throw new BadSoundsError(new Map(bad.flat()));
  }

  /** The next stretch, while the video's first `until` samples aren't all mixed; else null. */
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
    await Promise.all(
      soundNeeds(items, readers, start, length).map(async ({ item: { asset }, from, to }) => {
        got.set(keyOf(asset, from, to), await this.read(asset, from, to));
      }),
    );
    const { left, right, cut } = mixSound(items, readers, start, length);
    this.cut += cut;
    this.done += length;
    return { left, right };
  }

  /** The samples there are of [from, to): fewer where the sound ends or breaks. */
  private async read(asset: string, from: number, to: number): Promise<Float32Array[]> {
    const good = () => this.broken.get(asset) ?? Number.POSITIVE_INFINITY;
    // each round that fails ends earlier than the one before
    for (let end = Math.min(to, good()); from < end; end = Math.min(to, good())) {
      try {
        return await this.files.samples(asset, from, end);
      } catch (e) {
        if (!(e instanceof SoundError)) throw e;
        if (e.problem === "missing" || e.problem === "changed")
          throw new BadSoundsError(new Map([[asset, "changed"]]));
        // another clip may have found an earlier place meanwhile
        this.broken.set(asset, Math.min(good(), end - 1, e.at ?? from));
      }
    }
    return [];
  }

  /** The clips that are silent from some place in the video on, because their sound broke there. */
  brokenOff(fps: number): BrokenSound[] {
    const { items, start, length } = this.sound;
    return items.flatMap(({ clipId, asset, start: from, end, contentStart }) => {
      const [at, rate] = [this.broken.get(asset), this.rates.get(asset)];
      if (at === undefined || rate === undefined) return [];
      const silent = Math.max(from, start, contentStart + Math.ceil((at * SOUND_RATE) / rate));
      if (silent >= Math.min(end, start + length)) return [];
      let frame = Math.ceil((silent * fps) / SOUND_RATE);
      while (sampleAtFrame(frame, fps) > silent) frame--;
      return [{ clipId, asset, frame }];
    });
  }

  close(): void {
    this.files.close();
  }
}
