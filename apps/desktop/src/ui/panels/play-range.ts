/**
 * The play range (plan Task 38, #46): an in point and an out point the Preview plays or loops
 * inside, as After Effects' work area does. While it is set, Play and the shuttle keys start
 * inside it (the store's one rule, `playStartFrame`: from outside it, at the end playback heads
 * away from), playback stops at its out point, and Loop wraps inside it (`nextFrame`'s `range`).
 * The Timeline's ruler and the Preview's scrub bar show it as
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

import { useState } from "react";
import { PLAY_RANGE_ID } from "../../shared/settings/core.js";
import { t } from "../../shared/strings/index.js";
import type { Command } from "../commands/registry.js";
import type { ScrubberProps } from "../look/kit/Scrubber.js";
import { saveSetting } from "../settings/feedback.js";
import { getValue, listSettings } from "../settings/registry.js";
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
    none or it isn't after `frame`. Null when the project has fewer than two frames. A range is
    at least two frames, so I on the last frame puts the in point one frame before it (M4: kept,
    said in the string's note; the ruler's bracket shows where it went). */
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

/**
 * A bracket drag as one gesture (M1: one write per gesture, as the clip drags): each step shows
 * the range live (`show`), the release writes it once (`write`); Esc (the kit gives the start
 * value back, then ends uncommitted) writes nothing. A change outside a drag (a key on a focused
 * bracket) writes at once. The Scrubber's gesture is shared with the playhead's drag, so a
 * gesture that moved no bracket writes nothing.
 */
export function rangeGesture(
  show: (r: PlayRange | null) => void,
  write: (r: PlayRange) => void,
): { start: () => void; change: (a: number, b: number) => void; end: (ok: boolean) => void } {
  let dragging = false;
  let live: PlayRange | null = null;
  return {
    start: () => {
      dragging = true;
      live = null;
    },
    change: (a, b) => {
      if (!dragging) return write({ in: a, out: b });
      live = { in: a, out: b };
      show(live);
    },
    end: (ok) => {
      const r = live;
      dragging = false;
      live = null;
      if (r && ok) write(r);
      if (r) show(null);
    },
  };
}

/** The range as a time ruler's brackets (the kit Scrubber's in and out), a bracket's drag
    setting it (`rangeGesture`); nothing while no range is set (no brackets). `scrub`: the
    playhead's own gesture handlers, which share the Scrubber's gesture. */
export function useRangeBrackets(
  scrub: Pick<ScrubberProps, "onGestureStart" | "onGestureEnd">,
): Pick<
  ScrubberProps,
  "inPoint" | "outPoint" | "onRangeChange" | "onGestureStart" | "onGestureEnd"
> {
  const stored = usePlayRange();
  const [live, setLive] = useState<PlayRange | null>(null);
  const [g] = useState(() => rangeGesture(setLive, (r) => void setPlayRange(r)));
  const r = live ?? stored;
  return {
    onGestureStart: () => {
      g.start();
      scrub.onGestureStart?.();
    },
    onGestureEnd: (ok) => {
      g.end(ok);
      scrub.onGestureEnd?.(ok);
    },
    ...(r ? { inPoint: r.in, outPoint: r.out, onRangeChange: g.change } : {}),
  };
}

/** Sets (or clears, null) the range; a failed save is said by the settings' one route
    (`saveSetting`, docs/guide/settings.md). */
export function setPlayRange(r: PlayRange | null): Promise<void> {
  const def = listSettings().find((d) => d.id === PLAY_RANGE_ID);
  if (!def) return Promise.resolve();
  return saveSetting(def, r).then(() => {});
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
