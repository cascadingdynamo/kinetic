/**
 * When Kinetic looks for a newer release (#27): once a day on its own, and whenever the user asks.
 * It only tells; `update-download.ts` downloads, and only when the user asks. `update-offer.ts` does
 * one check.
 */
import type { UpdateTiming } from "../shared/state-schema.js";
import type { CheckResult, UpdateNotice } from "../shared/update-notice.js";
import { type Installed, updateTarget } from "./update-candidate.js";
import { createUpdateCheck } from "./update-offer.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The longest wait after failed checks: 1, 2, 4, then 8 hours. */
const MAX_RETRY = 8 * HOUR;

export interface UpdateCheckOptions {
  /** The setting says Notify. */
  automatic: boolean;
  /** `LoadedStores.updateTiming`; undefined: no automatic checks this session. */
  timing: UpdateTiming | undefined;
  /** Rejects when the times weren't written. */
  save(timing: UpdateTiming): Promise<void>;
  /** The offer: a verified newer release, or undefined for none. Must not throw. */
  publish(notice: UpdateNotice | undefined): void;
  /** The setting was turned Off: ends a download too. */
  onOff(): void;
  /** Tests: answers in place of the check against GitHub. */
  look?: (signal: AbortSignal) => Promise<CheckResult>;
}

/** One per editor. */
export function createUpdateChecks(installed: Installed, options: UpdateCheckOptions) {
  const look = options.look ?? createUpdateCheck(installed);
  const { timing, publish } = options;
  const scheduled = timing !== undefined && updateTarget(installed) !== undefined;
  let { automatic } = options;
  let { nextAt, retryAt } = timing ?? { nextAt: 0, retryAt: 0 };
  let failures = 0;
  let reserving = false;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running:
    | { controller: AbortController; manual: boolean; result: Promise<CheckResult> }
    | undefined;

  /** No wait is longer than a day, so a time saved while the clock was ahead can't last. */
  function capTimes() {
    const latest = Date.now() + DAY;
    nextAt = Math.min(nextAt, latest);
    retryAt = Math.min(retryAt, latest);
  }

  function schedule() {
    clearTimeout(timer);
    if (stopped || !automatic || !scheduled || running || reserving) return;
    capTimes();
    const wait = Math.max(0, nextAt - Date.now());
    if (wait === 0) void checkWhenReserved();
    // a timer doesn't count sleep or follow a corrected clock: look at the time every hour
    else timer = setTimeout(schedule, Math.min(wait, HOUR)).unref();
  }

  /** Saves the time of the retry before asking, so a crash or a quit during the check, like a
      failed check, waits for it. Success moves it on to the next day. */
  async function checkWhenReserved() {
    const reserved = Date.now() + Math.min(HOUR * 2 ** failures, MAX_RETRY);
    failures++;
    nextAt = reserved;
    reserving = true;
    const saved = await save();
    reserving = false;
    // turned off or answered by a manual check meanwhile: nothing left to do
    if (saved && automatic && !stopped && nextAt === reserved) await request(false);
    schedule();
  }

  async function save(): Promise<boolean> {
    if (!scheduled) return false;
    try {
      await options.save({ nextAt, retryAt });
      return true;
    } catch {
      return false; // the times in memory still hold for this session
    }
  }

  async function run(signal: AbortSignal): Promise<CheckResult> {
    capTimes();
    if (Date.now() < retryAt) return { kind: "rate-limited", retryAt };
    const result = await look(signal);
    if (result.kind === "verified" || result.kind === "current") {
      failures = 0;
      nextAt = Date.now() + DAY;
      void save();
      publish(
        result.kind === "verified"
          ? { version: result.tag.slice(1), bytes: result.bytes }
          : undefined,
      );
    } else if (result.kind === "rate-limited") {
      retryAt = result.retryAt;
      nextAt = Math.max(nextAt, retryAt);
      void save();
    }
    // a failed check says nothing about an offer verified earlier: the badge stays
    return result;
  }

  /** Joins the check that is running, unless that one was cancelled: then it runs after it. */
  function request(manual: boolean): Promise<CheckResult> {
    if (stopped) return Promise.resolve({ kind: "cancelled" });
    if (running && !running.controller.signal.aborted) {
      running.manual ||= manual;
      return running.result;
    }
    const controller = new AbortController();
    const result = Promise.resolve(running?.result)
      .then(() => run(controller.signal))
      .finally(() => {
        if (running?.controller !== controller) return;
        running = undefined;
        schedule();
      });
    running = { controller, manual, result };
    return result;
  }

  schedule();
  return {
    /** The user asked: runs whatever the setting says. */
    check: () => request(true),
    /** The setting changed. Off ends an automatic check and any download, never a check the user
        waits for. */
    setAutomatic(on: boolean) {
      if (stopped || automatic === on) return;
      automatic = on;
      if (!on) {
        if (running && !running.manual) running.controller.abort();
        options.onOff();
        publish(undefined);
      }
      schedule();
    },
    /** The app quits. */
    stop() {
      stopped = true;
      clearTimeout(timer);
      running?.controller.abort();
    },
  };
}
