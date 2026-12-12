/**
 * The heights a drawn audio clip shows (plan Task 39): its asset's waveform (`waveformOf`) over
 * the content frames its drawn box covers, one height every `WAVE_COLUMN_PX` pixels. Undefined
 * while the waveform is being made (nothing drawn; nothing moves when it arrives); all zero for a
 * file with no sound to show (a flat line).
 */
import { useMemo, useRef, useSyncExternalStore } from "react";
import { useStore } from "../../../store.js";
import { clipBuckets, wavePoints } from "./peaks.js";
import { subscribeWaveforms, type Waveform, waveformOf } from "./waveforms.js";

/** One height every this many pixels of the clip. */
export const WAVE_COLUMN_PX = 2;

const FLAT: Waveform = { kind: "flat" };

export function useWave(
  sound: { asset: string; from: number; to: number } | undefined,
  width: number,
  fps: number,
): number[] | undefined {
  // the load's asset list: the same array through edits, a new one when main reloads the files
  const load = useStore((s) => s.project?.load.assets);
  const session = useStore((s) => s.project?.sessionId);
  const id = sound?.asset;
  const now = useSyncExternalStore(subscribeWaveforms, () =>
    load && id !== undefined && session !== undefined ? waveformOf(load, id, session) : FLAT,
  );
  // while a reload's job runs, keep drawing what this clip drew (nothing blinks)
  const last = useRef<{
    id: string | undefined;
    session: number | undefined;
    wave: Waveform;
  } | null>(null);
  if (now.kind !== "loading") last.current = { id, session, wave: now };
  const kept = last.current;
  const wave =
    now.kind === "loading" && kept !== null && kept.id === id && kept.session === session
      ? kept.wave
      : now;
  const from = sound?.from;
  const to = sound?.to;
  return useMemo(() => {
    if (from === undefined || to === undefined || wave.kind === "loading") return undefined;
    const columns = Math.max(1, Math.round(width / WAVE_COLUMN_PX));
    if (wave.kind === "flat") return new Array<number>(columns).fill(0);
    const range = clipBuckets({ offset: from, duration: to - from }, fps, wave.peaks.perSecond);
    return wavePoints(wave.peaks, range, columns);
  }, [wave, from, to, width, fps]);
}
