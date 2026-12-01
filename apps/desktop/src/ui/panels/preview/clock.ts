/**
 * The playback clock: pure maths, no timers. Playback anchors at a frame and a time when it
 * starts (or changes speed, or is moved while playing); every animation frame asks which frame
 * the clock is on now. Time is integer frames throughout (CLAUDE.md rule 1).
 */

export interface ClockInput {
  /** The frame playback was anchored at. */
  startFrame: number;
  /** When it was anchored (performance.now() ms). */
  startMs: number;
  nowMs: number;
  fps: number;
  /** Frames per frame of real time: 1, 2, 4 forward or -1, -2, -4 backward. */
  speed: number;
  /** The project's length in frames; the last frame is duration - 1. */
  duration: number;
  loop: boolean;
}

/**
 * The frame to show at `nowMs`. A frame is shown once its time has fully arrived (never early).
 * Without loop, playback ends on the last frame (forward) or frame 0 (backward); with loop it
 * wraps around in either direction.
 */
export function nextFrame(o: ClockInput): { frame: number; ended: boolean } {
  const last = Math.max(0, o.duration - 1);
  const raw = rawFrame(o);
  if (o.loop) {
    const d = Math.max(1, o.duration);
    return { frame: ((raw % d) + d) % d, ended: false };
  }
  if (o.speed > 0 && raw >= last) return { frame: last, ended: true };
  if (o.speed < 0 && raw <= 0) return { frame: 0, ended: true };
  return { frame: Math.min(last, Math.max(0, raw)), ended: false };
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

/** A frame as time, "m:ss.ff" (ff = frames into the second). */
export function formatTime(frame: number, fps: number): string {
  const f = Math.max(0, Math.round(frame));
  const perSecond = Math.max(1, Math.round(fps));
  const seconds = Math.floor(f / perSecond);
  const ff = f % perSecond;
  const m = Math.floor(seconds / 60);
  const ss = seconds % 60;
  return `${m}:${String(ss).padStart(2, "0")}.${String(ff).padStart(2, "0")}`;
}
