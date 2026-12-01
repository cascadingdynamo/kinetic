/**
 * Liveness of the render host page, kept free of Electron so it can be unit-tested.
 *
 * - `HeartbeatMonitor` judges silence on a monotonic clock. If the checker itself ran late (the
 *   whole process was suspended or stalled, e.g. the device slept), it starts counting afresh
 *   instead of blaming the page.
 * - `RestartPolicy` limits restarts of a page that never became ready: exponential backoff, then
 *   give up so jobs fail with a clear error instead of a kill/reopen loop.
 */

export interface HeartbeatOptions {
  /** Silence longer than this means the page is frozen. */
  timeoutMs: number;
  /** How often `tick()` is called. */
  tickMs: number;
  /** Monotonic clock in ms. Default: performance.now. */
  now?: () => number;
}

export class HeartbeatMonitor {
  private readonly now: () => number;
  private lastBeat: number;
  private lastTick: number;

  constructor(private readonly o: HeartbeatOptions) {
    this.now = o.now ?? (() => performance.now());
    this.lastBeat = this.now();
    this.lastTick = this.lastBeat;
  }

  /** A heartbeat (or any sign of life) arrived. */
  beat(): void {
    this.lastBeat = this.now();
  }

  /** Start counting afresh (new window, system resume). */
  reset(): void {
    this.lastBeat = this.now();
    this.lastTick = this.lastBeat;
  }

  /** Returns the silence in ms if the page should be considered frozen, else undefined. */
  tick(): number | undefined {
    const t = this.now();
    const gap = t - this.lastTick;
    this.lastTick = t;
    // The checker itself was late: we were not running, so the page could not be heard either.
    if (gap > Math.max(2000, this.o.tickMs * 4)) {
      this.lastBeat = t;
      return undefined;
    }
    const silent = t - this.lastBeat;
    return silent >= this.o.timeoutMs ? silent : undefined;
  }
}

export type RestartDecision = { action: "reopen"; delayMs: number } | { action: "give-up" };

export class RestartPolicy {
  private failedStarts = 0;

  /** At most `maxFailedStarts` restarts of a page that never became ready; delays double from baseDelayMs. */
  constructor(
    private readonly maxFailedStarts = 3,
    private readonly baseDelayMs = 1000,
  ) {}

  /** The page became ready: later freezes start a fresh count. */
  ready(): void {
    this.failedStarts = 0;
  }

  /** The page was killed for being unresponsive. `wasReady`: it had become ready before. */
  killed(wasReady: boolean): RestartDecision {
    if (wasReady) {
      this.failedStarts = 0;
      return { action: "reopen", delayMs: 0 };
    }
    this.failedStarts++;
    if (this.failedStarts > this.maxFailedStarts) return { action: "give-up" };
    return { action: "reopen", delayMs: this.baseDelayMs * 2 ** (this.failedStarts - 1) };
  }
}
