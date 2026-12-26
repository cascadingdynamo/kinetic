/**
 * What every job that mixes a project's sound shares, an export and a measurement: the limit on
 * how long it may make no progress, the way to its sounds, and the reply that names the bad ones.
 */

import { SoundFiles } from "../shared/sound-reader.js";
import { exportSoundProblems } from "../shared/sound-words.js";
import type { HostReply } from "../worker/protocol.js";
import { BadSoundsError, ExportMix, placesFor, secondsFor } from "./export-mix.js";
import type { HostApi } from "./host-api.js";

export class JobLimit {
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The job waits for a sound now. */
  private hearing = false;
  /** Pieces of sounds that main hasn't answered yet. */
  private asked = 0;

  constructor(
    private readonly job: { jobId: number; stallTimeoutMs: number },
    private readonly doing: "rendering" | "measuring",
    private readonly askMain: HostApi["sound"],
    private readonly fatal: (message: string) => void,
  ) {}

  arm(ms: number, fn: () => void): void {
    this.disarm();
    this.timer = setTimeout(fn, ms);
  }

  disarm(): void {
    this.hearing = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Fails the job if `phase` makes no progress within stallTimeoutMs. */
  stall(phase: string): void {
    const ms = this.job.stallTimeoutMs;
    this.arm(ms, () => this.fatal(`${this.doing} made no progress for ${ms} ms while ${phase}`));
  }

  /** The same for one sound, but not while main reads: it limits each read from the disk itself. */
  private sound(): void {
    if (this.asked > 0) this.disarm();
    else this.stall("reading a sound");
    this.hearing = true;
  }

  private async ask(asset: string, position: number, length: number) {
    // it can also be for a sound that nobody waits for any more: then other work has the timer
    const guard = () => this.hearing && this.sound();
    this.asked++;
    guard();
    try {
      return await this.askMain(this.job.jobId, asset, position, length);
    } finally {
      this.asked--;
      guard();
    }
  }

  /** The mix of `sound`, each of its reads under this limit. `uncut`: as `ExportMix` has it. */
  mixOf(
    sound: ConstructorParameters<typeof ExportMix>[0],
    uncut?: ConstructorParameters<typeof ExportMix>[3],
  ): ExportMix {
    const files = new SoundFiles(
      (asset, at, length) => this.ask(asset, at, length),
      undefined,
      placesFor(sound),
      secondsFor(sound),
    );
    return new ExportMix(sound, files, () => this.sound(), uncut);
  }
}

/** The reply that ends a job and names its bad sounds, if `error` is about them. */
export function badSounds(
  error: unknown,
  { jobId, stallTimeoutMs }: { jobId: number; stallTimeoutMs: number },
  assets: readonly { id: string; path: string }[],
  job: "export" | "measure",
): Extract<HostReply, { type: "fatal" }> | undefined {
  if (!(error instanceof BadSoundsError)) return undefined;
  const problems = exportSoundProblems(assets, error.sounds, stallTimeoutMs / 1000, job);
  return { type: "fatal", jobId, message: error.message, blocked: true, problems, sounds: true };
}
