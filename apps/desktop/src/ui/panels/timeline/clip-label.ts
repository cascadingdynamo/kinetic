/**
 * A Timeline clip's accessible name (review I5): its name, its track, where it starts and ends in
 * the user's time format, then what else a sighted user sees on it: its colour label's name,
 * Grouped (Task 37), Off and Locked, each when it applies. Two clips with the same name then
 * sound different, and a screen reader hears what a sighted user sees on the lane.
 */
import type { ClipLabel } from "@kinetic/project";
import { listText, t, type UiText } from "../../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../../shared/time-format.js";
import { labelName } from "../../editing/label-names.js";

export interface ClipFacts {
  name: string;
  /** Its track's name. */
  track: string;
  from: number;
  end: number;
  enabled: boolean;
  locked: boolean;
  label?: ClipLabel | undefined;
  grouped?: boolean;
}

export function clipLabel(c: ClipFacts, fps: number, format: TimeFormat): UiText<"aria"> {
  const more: UiText<"aria" | "label">[] = [];
  if (c.label) more.push(labelName(c.label));
  if (c.grouped) more.push(t("timeline.clip.grouped"));
  if (!c.enabled) more.push(t("timeline.clip.off"));
  if (c.locked) more.push(t("timeline.clip.locked"));
  const p = {
    name: c.name,
    track: c.track,
    start: formatTime(c.from, fps, format),
    end: formatTime(c.end, fps, format),
  };
  if (more.length === 0) return t("timeline.clip.label", p);
  return t("timeline.clip.label.states", { ...p, states: listText(more) });
}
