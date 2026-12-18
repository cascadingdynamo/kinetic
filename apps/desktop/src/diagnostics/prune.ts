import { lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type CrashReport, REPORT_ID } from "./crash-report.js";
import { WINDOW_PROCS } from "./logger.js";

/** Deletes all but the newest `keep` session logs. Names start with an ISO time, so name order is time order. */
export function pruneSessions(logsDir: string, keep: number): void {
  let files: string[];
  try {
    files = readdirSync(logsDir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort();
  } catch {
    return;
  }
  for (const f of files.slice(0, Math.max(0, files.length - keep))) {
    try {
      rmSync(join(logsDir, f), { force: true });
    } catch {
      // best effort
    }
  }
}

/** Crash reports kept: when a program starts, and again before each report is written. */
export const KEPT_REPORTS = 100;
/** The most one report.json takes (bytes). With `KEPT_REPORTS`, the most the crashes folder holds,
    native dumps aside, however often a worker crashes (#78). */
export const MAX_REPORT_BYTES = 1024 * 1024;

/**
 * Deletes all but the newest `keep` crash reports. The window app's newest one also stays,
 * however old: its next launch may show it (`lastSession`), and any program may start before that.
 */
export function pruneReports(crashesDir: string, keep: number): void {
  const file = (id: string) => join(crashesDir, id, "report.json");
  let ids: string[];
  try {
    ids = readdirSync(crashesDir, { withFileTypes: true })
      // a link is not a directory here
      .filter((d) => d.isDirectory() && REPORT_ID.test(d.name))
      .map((d) => d.name)
      .filter((id) => {
        try {
          return lstatSync(file(id)).isFile();
        } catch {
          return false;
        }
      })
      .sort()
      .reverse();
  } catch {
    return;
  }
  if (ids.length <= keep) return;
  const shown = ids.find((id) => {
    try {
      return WINDOW_PROCS.has((JSON.parse(readFileSync(file(id), "utf8")) as CrashReport).proc);
    } catch {
      return false;
    }
  });
  for (const id of ids.slice(keep)) {
    if (id === shown) continue;
    try {
      rmSync(join(crashesDir, id), { recursive: true, force: true });
    } catch {
      // in use: the next start tries again
    }
  }
}
