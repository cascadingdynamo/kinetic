/**
 * Diagnostics: the ONE module for logs and crash reports (spec 7.8).
 *
 * - Everything is written to ONE folder: `diagnosticsDir()` with `logs/` and `crashes/`.
 *   Other processes only send events to main over IPC (`DIAGNOSTICS_CHANNEL`); they never write files.
 * - Local-first: nothing leaves the machine. Extra destinations are `DiagnosticsSink`s, and any
 *   sink that sends data off-machine must pass text through `redactPaths`.
 * - PRIVACY: never log or store project CONTENT (prop values, file contents, text). Log ids,
 *   frame numbers and operation names only. Reports are meant to be safe to share. The one
 *   exception is the Output log (`output/`, and `outputTail` in reports): it holds the user's
 *   own error messages, with only the home folder hidden. "Copy as text" includes it unless unticked.
 * - To change where reports go or what they hold, edit this folder only.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { OutputEntry } from "../shared/output-entry.js";
import { installCapture } from "./capture.js";
import {
  type CrashEnv,
  type CrashInput,
  type CrashReport,
  type CrashSummary,
  collectEnv,
  fileStamp,
  listReports as listReportsIn,
  newReportId,
  readReport as readReportIn,
  writeReportSync,
} from "./crash-report.js";
import { type LogEvent, type LogLevel, SessionLogger } from "./logger.js";
import { diagnosticsDir, loadElectron } from "./paths.js";
import { KEPT_REPORTS, MAX_REPORT_BYTES, pruneReports, pruneSessions } from "./prune.js";
import { sanitizeRecord } from "./sanitize.js";
import { type DiagnosticsSink, dispatchToSinks } from "./sinks.js";

// Its own file so the sandboxed preload can import it without pulling in Node modules.
export { DIAGNOSTICS_CHANNEL, DIAGNOSTICS_WORKER_CHANNEL } from "./channel.js";
export type { CrashInput, CrashKind, CrashReport, CrashSummary } from "./crash-report.js";
export { fileStamp, resolveAppVersion } from "./crash-report.js";
export type { LogEvent, LogLevel, ProcName } from "./logger.js";
export { WINDOW_PROCS } from "./logger.js";
export { diagnosticsDir } from "./paths.js";
export {
  checkCopyOptions,
  formatReportForCopy,
  formatReportText,
  graphicsSummary,
  redactReport,
} from "./report-text.js";
export type { DiagnosticsSink } from "./sinks.js";
export { redactPaths } from "./sinks.js";

export interface Diagnostics {
  /** Why the session log can't be written (a full disk, a profile folder Kinetic can't write
      to): it is then kept in memory only, for crash context. Undefined while it can. */
  readonly problem?: unknown;
  log(level: LogLevel, msg: string, data?: Record<string, unknown>): void;
  /** Events forwarded from other processes. */
  ingest(e: LogEvent): void;
  /** Ring buffer of the last 50 operations, kept for crash context. */
  recordOperation(op: { op: string; [k: string]: unknown }): void;
  /** Writes the report folder and returns its path. */
  reportCrash(c: CrashInput): Promise<string>;
  addSink(s: DiagnosticsSink): void;
  listReports(): Promise<CrashSummary[]>;
  readReport(id: string): Promise<CrashReport>;
  flush(): Promise<void>;
  /** Writes buffered log lines now, synchronously (the process is about to be ended). */
  flushSync(): void;
  /** Where crash reports get the last Output entries of this run (throws if unreadable). */
  setOutputTail(read: () => OutputEntry[]): void;
}

export interface InitOptions {
  proc: "main" | "cli" | "app";
  appVersion: string;
  /** Session logs to keep (default 20). */
  keepSessions?: number;
  /** Install process-level crash capture (default true). Unit tests turn it off. */
  capture?: boolean;
  /** Test seams: override how the GPU info and the whole env section are collected. */
  gpuProvider?: () => unknown;
  envProvider?: () => CrashEnv;
  /** Test seam: report id generator. */
  newId?: () => string;
}

export function initDiagnostics(o: InitOptions): Diagnostics {
  const root = diagnosticsDir();
  const logsDir = join(root, "logs");
  const crashesDir = join(root, "crashes");
  // best effort: a profile that can't be written stops the log and crash reports, never the start
  let folderProblem: unknown;
  for (const d of [logsDir, crashesDir]) {
    try {
      mkdirSync(d, { recursive: true });
    } catch (e) {
      folderProblem ??= e;
    }
  }
  pruneSessions(logsDir, o.keepSessions ?? 20);
  pruneReports(crashesDir, KEPT_REPORTS);

  const logger = new SessionLogger(join(logsDir, `${fileStamp()}-${process.pid}.jsonl`), o.proc);
  const problem = folderProblem ?? logger.problem;
  const sinks: DiagnosticsSink[] = [];
  let readOutputTail: (() => OutputEntry[]) | undefined;

  const diag: Diagnostics = {
    ...(problem !== undefined ? { problem } : {}),
    log: (level, msg, data) => logger.log(level, msg, data),
    ingest: (e) => logger.ingest(e),
    recordOperation: (op) => logger.recordOperation(op),
    addSink: (s) => void sinks.push(s),
    flush: () => logger.flush(),
    flushSync: () => logger.flushSync(),
    setOutputTail: (read) => {
      readOutputTail = read;
    },
    listReports: () => listReportsIn(crashesDir),
    readReport: (id) => readReportIn(crashesDir, id),
    async reportCrash(c) {
      const makeId = o.newId ?? newReportId;
      let id = makeId();
      // Core fields are always written. Every optional section is built defensively.
      const attempt = <T>(fn: () => T, fallback: T): T => {
        try {
          return fn();
        } catch {
          return fallback;
        }
      };
      attempt(
        () => logger.log("error", `crash: ${c.message}`, { kind: c.kind, report: id }),
        undefined,
      );
      let gpu: unknown;
      try {
        gpu = o.gpuProvider ? o.gpuProvider() : loadElectron()?.app.getGPUFeatureStatus?.();
      } catch (err) {
        gpu = `unavailable: ${err instanceof Error ? err.message : String(err)}`;
      }
      const env = attempt(() => (o.envProvider ? o.envProvider() : collectEnv(gpu)), {
        os: "unavailable",
        arch: "unavailable",
        node: process.versions.node,
      } as CrashEnv);
      const details = attempt(() => sanitizeRecord(c.details), { value: "[unserializable]" });
      const outputTail = attempt(() => readOutputTail?.(), undefined);
      const build = (): CrashReport => ({
        formatVersion: 1,
        id,
        time: new Date().toISOString(),
        appVersion: o.appVersion,
        kind: c.kind,
        proc: c.proc,
        message: String(c.message),
        ...(c.stack !== undefined ? { stack: String(c.stack) } : {}),
        ...(details !== undefined ? { details } : {}),
        env,
        recentOperations: attempt(() => logger.recentOperations(), []),
        logTail: attempt(() => logger.logTail(), []),
        ...(outputTail !== undefined ? { outputTail } : {}),
        ...(c.nativeDump !== undefined ? { nativeDump: String(c.nativeDump) } : {}),
      });
      /** Without the optional sections, message and stack cut: always small. */
      const slim = (r: CrashReport): CrashReport => {
        const { outputTail: _o, details: _d, ...core } = r;
        const cut = (s: string) => (s.length > 8000 ? `${s.slice(0, 8000)}…` : s);
        return {
          ...core,
          message: cut(r.message),
          ...(r.stack !== undefined ? { stack: cut(r.stack) } : {}),
          recentOperations: [],
          logTail: [],
        };
      };
      const bytes = (r: CrashReport) => Buffer.byteLength(JSON.stringify(r, null, 2)) + 1;
      let report = build();
      // a worker can fill the log tail and crash again and again (#78): the oldest lines go
      // until the report fits, then everything optional
      while (report.logTail.length > 0 && bytes(report) > MAX_REPORT_BYTES)
        report = { ...report, logTail: report.logTail.slice(Math.ceil(report.logTail.length / 2)) };
      if (bytes(report) > MAX_REPORT_BYTES) report = slim(report);
      // written folders count too, not only at the start: room for this one
      pruneReports(crashesDir, KEPT_REPORTS - 1);
      let dir: string;
      try {
        dir = writeReportSync(crashesDir, report);
      } catch (err) {
        // EEXIST: id collision, regenerate once and never overwrite. Anything else: retry slimmed down.
        id = makeId();
        report = { ...report, id };
        if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") report = slim(report);
        dir = writeReportSync(crashesDir, report);
      }
      logger.flushSync();
      await dispatchToSinks(sinks, report, dir, (sink, err) =>
        logger.log("warn", `diagnostics sink "${sink.name}" failed`, {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return dir;
    },
  };

  if (o.capture !== false) installCapture(diag, o.proc, crashesDir);
  return diag;
}
