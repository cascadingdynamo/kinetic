/**
 * Liveness of the render host page, kept free of Electron so it can be unit-tested.
 *
 * - `HeartbeatMonitor` judges silence on a monotonic clock. If the checker itself ran late (the
 *   whole process was suspended or stalled, e.g. the device slept), it starts counting afresh
 *   instead of blaming the page.
 * - `RestartPolicy` limits restarts of a page that never became ready (frozen and killed, or
 *   crashed): exponential backoff, then give up so jobs fail with a clear error instead of a loop.
 * - `ReopenTimer` holds the one delayed reopen; a newer one or a direct open replaces it, so a
 *   backoff never opens a second window.
 */

export interface HeartbeatOptions {
  /** Silence longer than this means the page is frozen (once warm, see `warm()`). */
  timeoutMs: number;
  /**
   * The cold budget, until `warm()`: while the host has not drawn a frame yet, Chromium may hold
   * the page's main thread until the GPU process has started, which from a cold disk takes
   * seconds. It is a deadline counted from the first page's open: a page opened before it (a start
   * retry after a fast first-page death) gets `max(timeoutMs, firstOpen + coldTimeoutMs -
   * pageOpen)`, later pages `timeoutMs`. So a page that never becomes ready still gives up in
   * under a minute. Default: `timeoutMs`.
   */
  coldTimeoutMs?: number;
  /** How often `tick()` is called. */
  tickMs: number;
  /** Monotonic clock in ms. Default: performance.now. */
  now?: () => number;
}

export class HeartbeatMonitor {
  private readonly now: () => number;
  private lastBeat: number;
  private lastTick: number;
  private warmed = false;
  /** When the first page opened (undefined until `newPage()`; then the monitor's start). */
  private firstOpen: number | undefined;
  /** The current page's silence limit while cold (see `coldTimeoutMs`). */
  private coldLimit: number;

  constructor(private readonly o: HeartbeatOptions) {
    this.now = o.now ?? (() => performance.now());
    this.lastBeat = this.now();
    this.lastTick = this.lastBeat;
    this.coldLimit = Math.max(o.timeoutMs, o.coldTimeoutMs ?? o.timeoutMs);
  }

  /** The latest a tick ran since the last beat, past `tickMs`: main's own event-loop lag, so a
      stall report tells a blocked main from a blocked page (#570). */
  lagMs = 0;

  /** A heartbeat (or any sign of life) arrived. */
  beat(): void {
    this.lastBeat = this.now();
    this.lagMs = 0;
  }

  /**
   * Every frame is a sign of life. The first shows the GPU process is up, so the normal silence
   * limit applies from then on, even across page restarts (the GPU process outlives the page).
   */
  warm(): void {
    this.warmed = true;
    this.beat();
  }

  /**
   * A new page (window) opens: count afresh. The cold budget is a deadline from the first page's
   * open, so a retry after a fast first-page death gets what is left of it (at least `timeoutMs`).
   */
  newPage(): void {
    const t = this.now();
    this.firstOpen ??= t;
    const cold = this.o.coldTimeoutMs ?? this.o.timeoutMs;
    this.coldLimit = Math.max(this.o.timeoutMs, this.firstOpen + cold - t);
    this.reset();
  }

  /** Start counting afresh (system resume; `newPage()` for a new window). */
  reset(): void {
    this.lastBeat = this.now();
    this.lastTick = this.lastBeat;
    this.lagMs = 0;
  }

  /** Returns the silence in ms if the page should be considered frozen, else undefined. */
  tick(): number | undefined {
    const t = this.now();
    const gap = t - this.lastTick;
    this.lastTick = t;
    this.lagMs = Math.max(this.lagMs, gap - this.o.tickMs);
    // The checker itself was late: we were not running, so the page could not be heard either.
    if (gap > Math.max(2000, this.o.tickMs * 4)) {
      this.lastBeat = t;
      this.lagMs = 0;
      return undefined;
    }
    const silent = t - this.lastBeat;
    const limit = this.warmed ? this.o.timeoutMs : this.coldLimit;
    return silent >= limit ? silent : undefined;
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

  /** The page was lost: killed for being unresponsive, or its process died. `wasReady`: it had become ready before. */
  lost(wasReady: boolean): RestartDecision {
    if (wasReady) {
      this.failedStarts = 0;
      return { action: "reopen", delayMs: 0 };
    }
    this.failedStarts++;
    if (this.failedStarts > this.maxFailedStarts) return { action: "give-up" };
    return { action: "reopen", delayMs: this.baseDelayMs * 2 ** (this.failedStarts - 1) };
  }
}

/** At most one pending delayed reopen. */
export class ReopenTimer {
  private timer: ReturnType<typeof setTimeout> | undefined;

  get pending(): boolean {
    return this.timer !== undefined;
  }

  /** Calls `open` after `delayMs`, replacing any reopen still pending. */
  schedule(delayMs: number, open: () => void): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      open();
    }, delayMs);
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
