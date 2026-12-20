/**
 * The "closed unexpectedly" marker. Only the window app uses it (the CLI never touches it).
 *
 * One small file in the user-data folder: `running` from the moment a window session starts,
 * `clean` once it quits normally. A file still saying `running` at the next launch means the
 * app was killed or died without saying goodbye. A report from the `app` or `ui` process written
 * after the last clean quit also counts. Reports from the CLI, the render host and the worker
 * never do: a CLI render that fails between sessions is not the window app closing.
 *
 * A fatal window crash (the UI renderer died; the app reloaded the page and kept going) is kept
 * in a second file, `unseen-crash.json`, until the user dismisses the dialog about it. So the
 * next launch tells them even if they then quit normally, and keeps telling them until seen.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type CrashSummary, WINDOW_PROCS } from "../diagnostics/index.js";
import { writeJsonSync } from "./atomic-file.js";

const FILE = "session.marker";
const UNSEEN = "unseen-crash.json";

interface Marker {
  state: "running" | "clean";
  startedAt: string;
  /** When the session quit normally (only for `clean`). */
  cleanAt?: string;
}

interface Unseen {
  /** When the session that crashed started: its reports count from here. */
  since: string;
  at: string;
}

/** Atomic (a kill never leaves half a marker), a busy file tried again, the temp file removed on
    failure (`writeJsonSync`). Never throws: false when it couldn't be written (a full disk, a
    read-only profile, a folder in its place). */
function write(dir: string, m: Marker | Unseen, name = FILE): boolean {
  return writeJsonSync(dir, name, m);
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
      return {
        state: m.state,
        startedAt: m.startedAt,
        ...(typeof m.cleanAt === "string" ? { cleanAt: m.cleanAt } : {}),
      };
    }
  } catch {
    // falls through
  }
  return "unreadable";
}

function readUnseen(dir: string): Unseen | undefined {
  try {
    const u = JSON.parse(readFileSync(join(dir, UNSEEN), "utf8")) as Partial<Unseen>;
    if (typeof u.since === "string" && typeof u.at === "string")
      return { since: u.since, at: u.at };
    return { since: new Date(0).toISOString(), at: new Date(0).toISOString() };
  } catch (e) {
    // missing: nothing recorded; unreadable: still a crash the user hasn't seen. A folder in its
    // place was never written by Kinetic (and no dismissal could remove it): nothing recorded.
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR") return undefined;
    return { since: new Date(0).toISOString(), at: new Date(0).toISOString() };
  }
}

/**
 * The window crashed this session (fatal, though the app carried on). Kept until
 * `clearFatalCrash`; a second crash before then keeps the first record. Never throws.
 */
export function markFatalCrash(dir: string, now: Date = new Date()): void {
  try {
    if (readUnseen(dir)) return;
    const m = read(dir);
    const since = m && m !== "unreadable" ? m.startedAt : now.toISOString();
    write(dir, { since, at: now.toISOString() }, UNSEEN);
  } catch {
    // the crash report itself is already written; losing this note must not hurt more
  }
}

/** The user dismissed the dialog: a recorded fatal crash is no longer news. Never throws. */
export function clearFatalCrash(dir: string): void {
  try {
    rmSync(join(dir, UNSEEN), { force: true });
  } catch {
    // nothing more to do
  }
}

/**
 * A window session starts. Synchronous, so it is on disk before anything can go wrong. Never
 * throws: false when the marker couldn't be written, so this session can't be told apart from a
 * crash at the next start (the caller says so instead of the next start's crash dialog).
 */
export function markRunning(dir: string, now: Date = new Date()): boolean {
  return write(dir, { state: "running", startedAt: now.toISOString() });
}

/** The window session is quitting normally. Safe to call more than once. Never throws. */
export function markCleanExit(dir: string, now: Date = new Date()): void {
  const m = read(dir);
  if (m === undefined || m === "unreadable") return;
  if (m.state === "clean") return;
  write(dir, { state: "clean", startedAt: m.startedAt, cleanAt: now.toISOString() });
}

/**
 * Is this report the last session's trouble? A session that quit cleanly already said goodbye,
 * so only reports after that quit count; a session still marked running counts from its start.
 */
function counts(m: Marker, time: string): boolean {
  const t = Date.parse(time);
  return m.state === "clean" && m.cleanAt
    ? t > Date.parse(m.cleanAt)
    : t >= Date.parse(m.startedAt);
}

/** Did the previous window session end badly? Call before `markRunning` of this launch. */
export function lastSession(
  dir: string,
  reports: readonly CrashSummary[],
): { crashed: boolean; reportId?: string } {
  const m = read(dir);
  const unseen = readUnseen(dir);
  if (m === undefined && !unseen) return { crashed: false };
  const newest = reports
    .filter(
      (r) =>
        WINDOW_PROCS.has(r.proc) &&
        ((m !== undefined && m !== "unreadable" && counts(m, r.time)) ||
          (unseen !== undefined && Date.parse(r.time) >= Date.parse(unseen.since))),
    )
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0];
  const crashed =
    unseen !== undefined || m === "unreadable" || m?.state === "running" || newest !== undefined;
  if (!crashed) return { crashed: false };
  return newest ? { crashed: true, reportId: newest.id } : { crashed: true };
}
