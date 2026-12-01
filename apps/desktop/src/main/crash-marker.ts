/**
 * The "closed unexpectedly" marker. Only the window app uses it (the CLI never touches it).
 *
 * One small file in the user-data folder: `running` from the moment a window session starts,
 * `clean` once it quits normally. A file still saying `running` at the next launch means the
 * app was killed or died without saying goodbye. A report from the `app` or `ui` process written
 * during a session also counts, even if that session then quit cleanly. Reports from the CLI, the
 * render host and the worker never do: a CLI render that fails between sessions is not the
 * window app closing.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CrashSummary } from "../diagnostics/index.js";

const FILE = "session.marker";
/** Only these processes are the window app itself. */
const COUNTED = new Set<string>(["app", "ui"]);

interface Marker {
  state: "running" | "clean";
  startedAt: string;
}

function write(dir: string, m: Marker): void {
  const file = join(dir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(m));
  renameSync(tmp, file); // atomic: a kill never leaves half a marker
}

function read(dir: string): Marker | "unreadable" | undefined {
  let text: string;
  try {
    text = readFileSync(join(dir, FILE), "utf8");
  } catch {
    return undefined;
  }
  try {
    const m = JSON.parse(text) as Partial<Marker>;
    if ((m.state === "running" || m.state === "clean") && typeof m.startedAt === "string") {
      return { state: m.state, startedAt: m.startedAt };
    }
  } catch {
    // falls through
  }
  return "unreadable";
}

/** A window session starts. Synchronous, so it is on disk before anything can go wrong. */
export function markRunning(dir: string, now: Date = new Date()): void {
  write(dir, { state: "running", startedAt: now.toISOString() });
}

/** The window session is quitting normally. Safe to call more than once. */
export function markCleanExit(dir: string): void {
  const m = read(dir);
  if (m === undefined || m === "unreadable") return;
  if (m.state === "clean") return;
  write(dir, { state: "clean", startedAt: m.startedAt });
}

/** Did the previous window session end badly? Call before `markRunning` of this launch. */
export function lastSession(
  dir: string,
  reports: readonly CrashSummary[],
): { crashed: boolean; reportId?: string } {
  const m = read(dir);
  if (m === undefined) return { crashed: false };
  const newest =
    m === "unreadable"
      ? undefined
      : reports
          .filter((r) => COUNTED.has(r.proc) && Date.parse(r.time) >= Date.parse(m.startedAt))
          .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0];
  const crashed = m === "unreadable" || m.state === "running" || newest !== undefined;
  if (!crashed) return { crashed: false };
  return newest ? { crashed: true, reportId: newest.id } : { crashed: true };
}
