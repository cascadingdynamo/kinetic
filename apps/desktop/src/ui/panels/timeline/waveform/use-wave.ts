/**
 * The heights a drawn audio clip shows (plan Task 39): its asset's waveform (`waveformOf`) over
 * the content frames its drawn box covers, one height every `WAVE_COLUMN_PX` pixels. Undefined
 * while the waveform is being made (nothing drawn; nothing moves when it arrives); all zero for a
 * file with no sound to show (a flat line).
 */
import { useMemo, useRef, useSyncExternalStore } from "react";
import { useStore } from "../../../store.js";
import { columnPeaks, WAVE_COLUMN_PX } from "./peaks.js";
import { beginWaveSession, subscribeWaveforms, type Waveform, waveformOf } from "./waveforms.js";

const FLAT: Waveform = { kind: "flat" };

// Discard work even if closing the project also unmounts every audio clip.
function syncSources() {
  const project = useStore.getState().project;
  beginWaveSession(project?.sessionId, project?.waveSources ?? {});
}
syncSources();
useStore.subscribe((state, previous) => {
  if (
    state.project?.sessionId !== previous.project?.sessionId ||
    state.project?.waveSources !== previous.project?.waveSources
  )
    syncSources();
});

export function useWave(
  sound: { asset: string; from: number; to: number } | undefined,
  width: number,
  fps: number,
): { heights: number[]; span: number } | undefined {
  const source = useStore((s) => sound && s.project?.waveSources?.[sound.asset]);
  const session = useStore((s) => s.project?.sessionId);
  const id = sound?.asset;
  const now = useSyncExternalStore(subscribeWaveforms, () =>
    typeof source === "string" && id !== undefined && session !== undefined
      ? waveformOf(source, id, session)
      : FLAT,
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
    const span = width / WAVE_COLUMN_PX;
    const heights =
      wave.kind === "flat"
        ? new Array<number>(Math.ceil(span)).fill(0)
        : columnPeaks(wave.peaks, from, to, fps, width);
    return { heights, span };
  }, [wave, from, to, width, fps]);
}
