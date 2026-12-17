/**
 * Relays diagnostics events from the render host page and worker into Diagnostics.
 *
 * The sender is untrusted: component code runs in the worker and can post anything. So events are
 * shape-checked (malformed ones are ignored), strings are truncated, and per job:
 * - a crash event is reported once per (kind, message, first stack line); repeats are counted and
 *   summarized as one warning when the job ends; at most `maxReportsPerJob` reports are written,
 *   and once that cap is reached new errors are only counted (memory stays bounded);
 * - at most `maxLogsPerJob` log events are kept; the rest are counted and summarized.
 * Events not tagged with a running job share bucket 0, which applies the same caps per rolling
 * minute (`UNTAGGED_WINDOW_MS`): it is summarized and started afresh once a minute has passed.
 */
import type {
  CrashInput,
  Diagnostics,
  LogEvent,
  LogLevel,
  ProcName,
} from "../diagnostics/index.js";

const LEVELS = new Set<LogLevel>(["debug", "info", "warn", "error"]);
const KINDS = new Set(["exception", "rejection", "worker-error"]);
const HOST_PROCS = ["host", "worker"] as const;
const MAX_MESSAGE = 2000;
const MAX_STACK = 8000;
export const UNTAGGED_WINDOW_MS = 60000;

interface Bucket {
  crashes: Map<string, { kind: string; message: string; count: number }>;
  reports: number;
  /** Crash events after the report cap that were not seen before (counted, not remembered). */
  unreported: number;
  logs: number;
  droppedLogs: number;
  started: number;
}

export interface RelayLimits {
  maxReportsPerJob: number;
  maxLogsPerJob: number;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The first line of `stack` that names a place in the code; "" when none does. */
export const firstFrame = (stack: string | undefined): string =>
  stack
    ?.split("\n")
    .find((l) => /^\s+at /.test(l))
    ?.trim() ?? "";

/**
 * Labels an event from the preview worker as proc "worker", whatever it claims. Component code
 * runs in the worker and can post anything; it must never pass for the UI page (whose crashes
 * count as the app closing unexpectedly). Returns a copy; anything malformed is returned as it is
 * for `accept` to drop.
 */
export function asWorker(msg: unknown): unknown {
  if (!isRecord(msg) || !isRecord(msg.payload)) return msg;
  return { ...msg, payload: { ...msg.payload, proc: "worker" } };
}

export class HostDiagnosticsRelay {
  private readonly buckets = new Map<number, Bucket>();

  constructor(
    private readonly diag: Pick<Diagnostics, "log" | "ingest" | "reportCrash">,
    private readonly limits: RelayLimits = { maxReportsPerJob: 5, maxLogsPerJob: 200 },
    private readonly now: () => number = () => performance.now(),
    /** Which `proc` labels a sender may use: the host page and worker, or the UI page. */
    private readonly procs: readonly string[] = HOST_PROCS,
  ) {}

  private bucket(id: number): Bucket {
    let b = this.buckets.get(id);
    if (b && id === 0 && this.now() - b.started >= UNTAGGED_WINDOW_MS) {
      this.endJob(0);
      b = undefined;
    }
    if (!b) {
      b = {
        crashes: new Map(),
        reports: 0,
        unreported: 0,
        logs: 0,
        droppedLogs: 0,
        started: this.now(),
      };
      this.buckets.set(id, b);
    }
    return b;
  }

  /** Distinct crash errors remembered for a bucket (for tests: stays <= maxReportsPerJob). */
  rememberedErrors(jobId: number): number {
    return this.buckets.get(jobId)?.crashes.size ?? 0;
  }

  /** `isRunning(jobId)` says whether a tag names a job that is still running. */
  accept(msg: unknown, isRunning: (jobId: number) => boolean): void {
    if (!isRecord(msg) || !isRecord(msg.payload)) return;
    const pl = msg.payload;
    if (typeof pl.proc !== "string" || !this.procs.includes(pl.proc)) return;
    const proc = pl.proc as ProcName;
    const tag = msg.jobId;
    const id = typeof tag === "number" && Number.isInteger(tag) && isRunning(tag) ? tag : 0;

    if (msg.type === "log") {
      if (typeof pl.level !== "string" || !LEVELS.has(pl.level as LogLevel)) return;
      if (typeof pl.msg !== "string") return;
      const b = this.bucket(id);
      if (b.logs >= this.limits.maxLogsPerJob) {
        b.droppedLogs++;
        return;
      }
      b.logs++;
      const e: LogEvent = {
        t: typeof pl.t === "string" ? clip(pl.t, 40) : new Date().toISOString(),
        level: pl.level as LogLevel,
        proc,
        msg: clip(pl.msg, MAX_MESSAGE),
        ...(isRecord(pl.data) ? { data: pl.data } : {}),
      };
      this.diag.ingest(e);
      return;
    }

    if (msg.type === "crash") {
      if (typeof pl.kind !== "string" || !KINDS.has(pl.kind)) return;
      if (typeof pl.message !== "string") return;
      if (pl.stack !== undefined && typeof pl.stack !== "string") return;
      const message = clip(pl.message, MAX_MESSAGE);
      const stack = typeof pl.stack === "string" ? clip(pl.stack, MAX_STACK) : undefined;
      const key = `${proc}\u0000${pl.kind}\u0000${message}\u0000${firstFrame(stack)}`;
      const b = this.bucket(id);
      const seen = b.crashes.get(key);
      if (seen) {
        seen.count++;
        return;
      }
      if (b.reports >= this.limits.maxReportsPerJob) {
        b.unreported++;
        return;
      }
      b.crashes.set(key, { kind: pl.kind, message, count: 1 });
      b.reports++;
      const c: CrashInput = {
        kind: pl.kind as CrashInput["kind"],
        proc,
        message,
        ...(stack !== undefined ? { stack } : {}),
        ...(id !== 0 ? { details: { jobId: id } } : {}),
      };
      this.diag.reportCrash(c).catch(() => {});
    }
  }

  /** Summarizes and forgets a job's bucket. */
  endJob(jobId: number): void {
    const b = this.buckets.get(jobId);
    if (!b) return;
    this.buckets.delete(jobId);
    for (const c of b.crashes.values()) {
      if (c.count > 1) {
        this.diag.log("warn", "render host crash event repeated", {
          jobId,
          kind: c.kind,
          occurrences: c.count,
        });
      }
    }
    if (b.unreported > 0) {
      this.diag.log("warn", "render host crash reports capped", {
        jobId,
        unreported: b.unreported,
      });
    }
    if (b.droppedLogs > 0) {
      this.diag.log("warn", "render host log events dropped", { jobId, dropped: b.droppedLogs });
    }
  }

  endAll(): void {
    for (const id of [...this.buckets.keys()]) this.endJob(id);
  }
}
