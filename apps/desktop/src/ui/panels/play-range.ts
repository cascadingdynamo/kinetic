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
 * It is stored with the frame rate its frames count at. At another rate its ends land where the
 * edges of a clip there land, by the project's own rule (`rescaleFrame`), however the rate changed
 * (`rangeAtRate`); each change the project keeps is stored (`followFrameRate`), because clips are
 * rounded once per change too.
 *
 * Commands (Playback): Mark In (I) and Mark Out (O) at the playhead, Clear Play Range
 * (Alt+X, only while a range is set): the names video editors use.
 */

import { rescaleFrame } from "@kinetic/project";
import { useState } from "react";
import { PLAY_RANGE_ID } from "../../shared/settings/core.js";
import { t } from "../../shared/strings/index.js";
import type { Command } from "../commands/registry.js";
import { gestureInProgress, subscribeGesture } from "../history.js";
import type { ScrubberProps } from "../look/kit/Scrubber.js";
import { saveSetting } from "../settings/feedback.js";
import { getValue, listSettings, setValue } from "../settings/registry.js";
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

/** The setting's value: a range and the frame rate it counts at (none: set by an agent or an
    older Kinetic, on the project's rate then). */
interface StoredRange extends PlayRange {
  fps?: number;
}

const same = (a: StoredRange, b: StoredRange | null): boolean =>
  a.in === b?.in && a.out === b.out && a.fps === b.fps;

/** The rate the `opens`th project last kept (never a scrub's preview): what a range stored
    without a rate counts at. */
let kept = { opens: -1, fps: 0 };
/** The range at each rate the project went through, up to `last`, the one stored now: undoing a
    rate change gives the exact frames back, which rounding can't. Another range drops it. */
let trail: { last: StoredRange | null; at: Map<number, StoredRange> } = {
  last: null,
  at: new Map(),
};
/** A range stored without a rate, with the one it counted at, while its first save with one is
    under way or failed: it is the value again then, and still counts at that rate. */
let unsaved: Required<StoredRange> | null = null;

/** The rate `r` counts at. */
function rateOf(r: StoredRange, fps: number): number {
  if (r.fps) return r.fps;
  if (unsaved && same({ ...r, fps: unsaved.fps }, unsaved)) return unsaved.fps;
  return kept.opens === useStore.getState().opens ? kept.fps : fps;
}

/** The stored range at the frame rate `fps`. `out` is the last frame played, so the frame after
    it is the edge that lands on a clip's end. At least two frames, never past that end. */
function rangeAtRate(r: StoredRange, fps: number): StoredRange {
  const from = rateOf(r, fps);
  if (from === fps) return r;
  const been = same(r, trail.last) ? trail.at.get(fps) : undefined;
  if (been) return been;
  const out = Math.max(1, rescaleFrame(r.out + 1, from, fps) - 1);
  return { ...r, in: Math.min(rescaleFrame(r.in, from, fps), out - 1), out, fps };
}

/** The setting's value as a range of the open project at `fps`, `length` frames long, or null. */
function rangeIn(stored: unknown, fps: number, length: number): PlayRange | null {
  const last = Math.max(0, length - 1);
  return rangeOf(stored && rangeAtRate(stored as StoredRange, fps), last);
}

/** Stores the range at the rate the project now keeps, tried once per change: not while a scrub
    previews one. Nobody asked for this save, so it never replaces a range another program stored
    since (`over`), and a failed one says nothing: the range still reads right. */
function keepRate(): void {
  const { project, opens } = useStore.getState();
  if (!project || project.load.readOnly || gestureInProgress()) return;
  const { fps } = project;
  const opened = kept.opens !== opens;
  if (!opened && kept.fps === fps) return;
  if (opened) {
    trail = { last: null, at: new Map() };
    unsaved = null;
  }
  const stored = getValue(PLAY_RANGE_ID) as StoredRange | null;
  const from = stored ? rateOf(stored, fps) : fps;
  if (stored && from !== fps) {
    const next = rangeAtRate(stored, fps);
    if (!same(stored, trail.last)) trail = { last: null, at: new Map() };
    const was = { ...stored, fps: from };
    trail.at.set(from, was).set(fps, next);
    trail.last = next;
    if (!stored.fps) unsaved = was;
    setValue(PLAY_RANGE_ID, next, "you", stored).then(
      () => {
        if (unsaved === was) unsaved = null;
      },
      () => {},
    );
  }
  kept = { opens, fps };
}

/** Keeps the stored range on the project's frame rate; returns the stop. */
export function followFrameRate(): () => void {
  keepRate();
  const offStore = useStore.subscribe((s, prev) => {
    if (s.project !== prev.project) keepRate();
  });
  // a cancelled gesture shows the project's own rate again only after it has ended
  const offGesture = subscribeGesture(() => queueMicrotask(keepRate));
  return () => {
    offStore();
    offGesture();
  };
}

const lastFrame = (): number => Math.max(0, (useStore.getState().project?.length ?? 1) - 1);

/** The range in use now, or null (none set, or no project open); `project`: as it would be on it. */
export function activeRange(
  project: { fps: number; length: number } | null = useStore.getState().project,
): PlayRange | null {
  return project && rangeIn(getValue(PLAY_RANGE_ID), project.fps, project.length);
}

/** The range in use, for a view (follows the setting and the project's rate and length). */
export function usePlayRange(): PlayRange | null {
  const stored = useSetting<unknown>(PLAY_RANGE_ID);
  const fps = useStore((s) => s.project?.fps ?? 30);
  const length = useStore((s) => s.project?.length ?? 1);
  return rangeIn(stored, fps, length);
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
  const fps = useStore.getState().project?.fps;
  return saveSetting(def, r && fps ? { ...r, fps } : r).then(() => {});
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
