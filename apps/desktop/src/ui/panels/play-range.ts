/**
 * The play range (plan Task 38, #46): an in point and an out point the Preview plays or loops
 * inside, as After Effects' work area does. While it is set, Play starts at its in point from
 * outside it (or from its out point, not looping), playback stops at its out point, and Loop wraps
 * inside it (`nextFrame`'s `range`). The Timeline's ruler and the Preview's scrub bar show it as
 * brackets with the outside dimmed (the kit Scrubber), and a bracket's drag sets it.
 *
 * It is view state, project-local (`kinetic.preview.playRange`, `.kinetic/prefs.json`): this
 * project on this computer, never in project.json, the history or an export. Frames are whole,
 * the in point before the out point (at least two frames), both on the project's frames: a
 * stored range the project has since outgrown reads within it, or as none.
 *
 * Commands (Playback): Mark In (I) and Mark Out (O) at the playhead, Clear Play Range
 * (Alt+X, only while a range is set): the names video editors use.
 */
import { PLAY_RANGE_ID } from "../../shared/settings/core.js";
import { t } from "../../shared/strings/index.js";
import type { Command } from "../commands/registry.js";
import type { ScrubberProps } from "../look/kit/Scrubber.js";
import { getValue, setValue } from "../settings/registry.js";
import { useSetting } from "../settings/use-setting.js";
import { useStore } from "../store.js";

export interface PlayRange {
  /** The first frame it plays. */
  in: number;
  /** The last frame it plays. */
  out: number;
}

const whole = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** The stored value as a range on frames 0..`last`, or null. */
export function rangeOf(v: unknown, last: number): PlayRange | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as { in?: unknown; out?: unknown };
  if (!whole(r.in) || !whole(r.out)) return null;
  const out = Math.min(r.out, last);
  return r.in < out ? { in: r.in, out } : null;
}

/** The range with its in point at `frame`: the out point kept, or the last frame when there is
    none or it isn't after `frame`. Null when the project has fewer than two frames. */
export function withIn(r: PlayRange | null, frame: number, last: number): PlayRange | null {
  if (last < 1) return null;
  const at = Math.min(Math.max(0, Math.round(frame)), last - 1);
  return { in: at, out: r && r.out > at ? r.out : last };
}

/** The range with its out point at `frame`: the in point kept, or frame 0 when there is none or
    it isn't before `frame`. */
export function withOut(r: PlayRange | null, frame: number, last: number): PlayRange | null {
  if (last < 1) return null;
  const at = Math.min(Math.max(1, Math.round(frame)), last);
  return { in: r && r.in < at ? r.in : 0, out: at };
}

const lastFrame = (): number => Math.max(0, (useStore.getState().project?.length ?? 1) - 1);

/** The range in use now, or null (none set, or no project open). */
export function activeRange(): PlayRange | null {
  if (!useStore.getState().project) return null;
  return rangeOf(getValue(PLAY_RANGE_ID), lastFrame());
}

/** The range in use, for a view (follows the setting and the project's length). */
export function usePlayRange(): PlayRange | null {
  const stored = useSetting<unknown>(PLAY_RANGE_ID);
  const length = useStore((s) => s.project?.length ?? 1);
  return rangeOf(stored, Math.max(0, length - 1));
}

/** The range as a time ruler's brackets (the kit Scrubber's in and out), a bracket's drag
    setting it; nothing while no range is set (no brackets). */
export function useRangeBrackets(): Pick<ScrubberProps, "inPoint" | "outPoint" | "onRangeChange"> {
  const r = usePlayRange();
  return r
    ? {
        inPoint: r.in,
        outPoint: r.out,
        onRangeChange: (a, b) => void setPlayRange({ in: a, out: b }),
      }
    : {};
}

/** Sets (or clears, null) the range. Remembering it is view state: a failed write only logs. */
export function setPlayRange(r: PlayRange | null): Promise<void> {
  return setValue(PLAY_RANGE_ID, r).catch(() => {});
}

export function playRangeCommands(): Command[] {
  const s = () => useStore.getState();
  return [
    {
      id: "playback.setIn",
      get title() {
        return t("command.playback.setIn");
      },
      get does() {
        return t("command.playback.setIn.does");
      },
      category: "Playback",
      shortcut: "I",
      run: () => setPlayRange(withIn(activeRange(), s().playback.frame, lastFrame())),
    },
    {
      id: "playback.setOut",
      get title() {
        return t("command.playback.setOut");
      },
      get does() {
        return t("command.playback.setOut.does");
      },
      category: "Playback",
      shortcut: "O",
      run: () => setPlayRange(withOut(activeRange(), s().playback.frame, lastFrame())),
    },
    {
      id: "playback.clearRange",
      get title() {
        return t("command.playback.clearRange");
      },
      get does() {
        return t("command.playback.clearRange.does");
      },
      category: "Playback",
      shortcut: "Alt+X",
      when: () => activeRange() !== null,
      run: () => setPlayRange(null),
    },
  ];
}
