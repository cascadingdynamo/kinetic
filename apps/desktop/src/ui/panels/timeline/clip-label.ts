/**
 * A Timeline clip's accessible name (review I5): its name, its track, where it starts and ends in
 * the user's time format, and Off and Locked when they apply. Two clips with the same name then
 * sound different, and a screen reader hears what a sighted user sees on the lane.
 */
import { t, type UiText } from "../../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../../shared/time-format.js";

export interface ClipFacts {
  name: string;
  /** Its track's name. */
  track: string;
  from: number;
  end: number;
  enabled: boolean;
  locked: boolean;
}

export function clipLabel(c: ClipFacts, fps: number, format: TimeFormat): UiText<"aria"> {
  const p = {
    name: c.name,
    track: c.track,
    start: formatTime(c.from, fps, format),
    end: formatTime(c.end, fps, format),
  };
  if (!c.enabled && c.locked) return t("timeline.clip.label.offLocked", p);
  if (!c.enabled) return t("timeline.clip.label.off", p);
  if (c.locked) return t("timeline.clip.label.locked", p);
  return t("timeline.clip.label", p);
}
