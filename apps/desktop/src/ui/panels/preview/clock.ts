/**
 * The playback clock: pure maths, no timers. Playback anchors at a frame and a time when it
 * starts (or changes speed, or is moved while playing); every animation frame asks which frame
 * the clock is on now. Time is integer frames throughout (CLAUDE.md rule 1).
 */

export interface ClockInput {
  /** The frame playback was anchored at. */
  startFrame: number;
  /** When it was anchored, in ms of the same clock as `nowMs`. */
  startMs: number;
  nowMs: number;
  fps: number;
  /** Frames per frame of real time: 1, 2, 4 forward or -1, -2, -4 backward. */
  speed: number;
  /** The project's length in frames; the last frame is duration - 1. */
  duration: number;
  loop: boolean;
  /** The play range (Task 38): playback stays inside `from..to` (both played), wrapping when
      looping, ending at `to` (backwards: `from`) when not. None: the whole project. */
  range?: { from: number; to: number } | undefined;
}

/** The first and last frame that playback keeps to: the range's, else the project's. */
export function playedFrames(
  duration: number,
  range?: { from: number; to: number } | undefined,
): { lo: number; hi: number } {
  const last = Math.max(0, duration - 1);
  const lo = range ? Math.min(Math.max(0, range.from), last) : 0;
  return { lo, hi: range ? Math.min(Math.max(lo, range.to), last) : last };
}

/**
 * The frame to show at `nowMs`. A frame is shown once its time has fully arrived (never early).
 * Without loop, playback ends on the last frame (forward) or frame 0 (backward); with loop it
 * wraps around in either direction. With a play range, its ends stand for the project's.
 */
export function nextFrame(o: ClockInput): { frame: number; ended: boolean } {
  const { lo, hi } = playedFrames(o.duration, o.range);
  const raw = rawFrame(o);
  if (o.loop) {
    const d = Math.max(1, hi - lo + 1);
    return { frame: lo + ((((raw - lo) % d) + d) % d), ended: false };
  }
  if (o.speed > 0 && raw >= hi) return { frame: hi, ended: true };
  if (o.speed < 0 && raw <= lo) return { frame: lo, ended: true };
  return { frame: Math.min(hi, Math.max(lo, raw)), ended: false };
}

/** The clock's position before any wrap or stop: it keeps counting past either end. */
export function rawFrame(
  o: Pick<ClockInput, "startFrame" | "startMs" | "nowMs" | "fps" | "speed">,
): number {
  const elapsed = Math.max(0, o.nowMs - o.startMs);
  // A tiny nudge so 1000 ms at 30 fps is exactly 30 frames despite floating point.
  const moved = Math.trunc((elapsed * o.fps * o.speed) / 1000 + Math.sign(o.speed) * 1e-9);
  return o.startFrame + moved;
}

/** True when the frame on screen is more than one frame away from the one the clock wants. */
export function isDropping(requested: number, presented: number): boolean {
  return Math.abs(requested - presented) > 1;
}
