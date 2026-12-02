/**
 * What the Preview's frame editor accepts (#29): a frame number ("120"), the readout's own
 * timecode ("1:23.10", m:ss.ff, ff = frames into the second) or seconds ("2s", "2.5s"). The result
 * is a whole frame, clamped to 0..last (hard rule 1: time is integer frames). Built on
 * NumberField's parsing and clamping; timecode counts whole frames per second, as `formatTime`.
 */
import { clampNumber, parseNumber } from "../../look/kit/NumberField.js";

const FRAMES = /^[+-]?\d+(?:[.,]\d+)?$/;
const TIMECODE = /^(\d+):(\d{1,2})(?:[.,](\d{1,2}))?$/;
const SECONDS = /^(\d+(?:[.,]\d+)?)\s*s$/i;

/** The frame `text` names, clamped to 0..last; undefined when it is not a frame or a time. */
export function parseFrameInput(
  text: string,
  { fps, last }: { fps: number; last: number },
): number | undefined {
  const t = text.trim();
  const perSecond = Math.max(1, Math.round(fps));
  const max = Math.max(0, last);
  if (FRAMES.test(t)) {
    const n = parseNumber(t, 0, max);
    return n === undefined ? undefined : Math.round(n);
  }
  const tc = TIMECODE.exec(t);
  if (tc) {
    const ss = Number(tc[2]);
    const ff = Number(tc[3] ?? 0);
    if (ss >= 60 || ff >= perSecond) return undefined;
    return clampNumber((Number(tc[1]) * 60 + ss) * perSecond + ff, 0, max);
  }
  const s = SECONDS.exec(t);
  if (s) {
    const seconds = parseNumber(s[1] as string);
    return seconds === undefined ? undefined : clampNumber(Math.round(seconds * perSecond), 0, max);
  }
  return undefined;
}
