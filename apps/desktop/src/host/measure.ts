/** Measures a project's sound: the mix an export would make, fed to the engine's meter. */
import { SOUND_RATE, SoundMeter } from "@kinetic/engine";
import { packReading } from "../shared/sound-check.js";
import { release } from "../shared/sound-reader.js";
import type { HostJob, HostReply } from "../worker/protocol.js";
import { breather } from "./breathe.js";
import type { JobLimit } from "./job-limit.js";

type Measured = Extract<HostReply, { type: "measured" }>;

/** `onProgress` hears the seconds measured, at most ten times a second. Once `signal` stops it, it
    rejects, also while it waits for a sound. */
export async function measureSound(
  { sound, fps }: Pick<Extract<HostJob, { type: "measure" }>, "sound" | "fps">,
  limit: JobLimit,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<Pick<Measured, "reading" | "broken">> {
  const meter = new SoundMeter(fps);
  const mix = limit.mixOf(sound, ({ left, right }) => meter.add(left, right));
  // whoever waits for a sound then gets an error
  const stop = () => mix.close();
  signal.addEventListener("abort", stop, { once: true });
  // where no clip plays nothing is waited for: a plain loop would hold the page up
  const breathe = breather(signal);
  let done = 0;
  try {
    signal.throwIfAborted();
    await mix.open();
    for (;;) {
      limit.stall("mixing the sound");
      const block = await mix.next(sound.length);
      if (!block) break;
      done += block.left.length;
      release([block.left, block.right]);
      if (await breathe()) onProgress(done / SOUND_RATE, sound.length / SOUND_RATE);
    }
    signal.throwIfAborted();
    return { reading: packReading(meter.finish()), broken: mix.brokenOff(fps) };
  } finally {
    signal.removeEventListener("abort", stop);
    limit.disarm();
    mix.close();
  }
}
