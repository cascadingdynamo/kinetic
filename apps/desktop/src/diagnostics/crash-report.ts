import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { arch, release, type, version } from "node:os";
import { join } from "node:path";
import { MAX_JSON_DEPTH, tooDeepAt } from "@kinetic/engine";
import type { OutputEntry } from "../shared/output-entry.js";
import type { LogEvent, ProcName } from "./logger.js";

export type CrashKind =
  | "exception"
  | "rejection"
  | "renderer-gone"
  | "worker-error"
  | "child-process-gone"
  | "native";

export interface CrashInput {
  kind: CrashKind;
  proc: ProcName;
  message: string;
  stack?: string;
  /** Ids and op names only. Never project content. */
  details?: Record<string, unknown>;
  /** Path of a native dump relative to `crashes/`. */
  nativeDump?: string;
}

export interface CrashEnv {
  os: string;
  /** A name a person recognises ("SteamOS", "Windows 11 Pro"). Absent in older reports. */
  osName?: string;
  arch: string;
  node: string;
  electron?: string;
  chrome?: string;
  gpu?: unknown;
}

/** Key order here is the key order of report.json. */
export interface CrashReport {
  formatVersion: 1;
  id: string;
  time: string;
  appVersion: string;
  kind: CrashKind;
  proc: ProcName;
  message: string;
  stack?: string;
  details?: Record<string, unknown>;
  env: CrashEnv;
  recentOperations: unknown[];
  logTail: LogEvent[];
  /** The last 50 Output entries of this run; left out when the run file can't be read. */
  outputTail?: OutputEntry[];
  nativeDump?: string;
}

export interface CrashSummary {
  id: string;
  time: string;
  kind: CrashKind;
  proc: ProcName;
  message: string;
}

/** ISO time made safe for file names (colons become dashes). */
export function fileStamp(d = new Date()): string {
  return d.toISOString().replace(/:/g, "-");
}

/** Starts with the time, so the order of ids is the order of time. */
export function newReportId(): string {
  return `${fileStamp()}-${randomBytes(3).toString("hex")}`;
}
export const REPORT_ID = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[0-9a-f]{6}$/;

/** Build-time injection (Task 9) replaces this. For dev and the CLI: latest git tag, else 0.0.0-dev. */
export function resolveAppVersion(): string {
  try {
    const tag = execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return tag.replace(/^v/, "") || "0.0.0-dev";
  } catch {
    return "0.0.0-dev";
  }
}

/** `/etc/os-release` as text, or undefined when there is none. Never throws. */
function readOsReleaseFile(): string | undefined {
  try {
    return readFileSync("/etc/os-release", "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The OS in words a person recognises: the distro's PRETTY_NAME on Linux ("SteamOS"), the product
 * name on Windows ("Windows 11 Pro"), else the platform and kernel/release number.
 */
export function osName(
  platform: NodeJS.Platform,
  rel: string,
  readOsRelease: () => string | undefined = readOsReleaseFile,
  winVersion?: string,
): string {
  if (platform === "linux") {
    try {
      const m = /^PRETTY_NAME=(?:"([^"\n]*)"|'([^'\n]*)'|(\S*))\s*$/m.exec(readOsRelease() ?? "");
      const pretty = (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
      if (pretty) return pretty;
    } catch {
      // fall through to the kernel release
    }
    return `Linux ${rel}`;
  }
  if (platform === "win32") return winVersion?.trim() ? winVersion.trim() : `Windows ${rel}`;
  if (platform === "darwin") return `macOS ${rel}`;
  return `${platform} ${rel}`;
}

export function collectEnv(gpu?: unknown): CrashEnv {
  return {
    os: `${type()} ${release()}`,
    osName: osName(process.platform, release(), undefined, version()),
    arch: arch(),
    node: process.versions.node,
    ...(process.versions.electron ? { electron: process.versions.electron } : {}),
    ...(process.versions.chrome ? { chrome: process.versions.chrome } : {}),
    ...(gpu !== undefined ? { gpu } : {}),
  };
}

/** Synchronous so it lands before a crashing process exits. */
export function writeReportSync(crashesDir: string, report: CrashReport): string {
  mkdirSync(crashesDir, { recursive: true });
  const dir = join(crashesDir, report.id);
  mkdirSync(dir); // exclusive: throws EEXIST rather than overwrite another report
  writeFileSync(join(dir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  return dir;
}

export async function listReports(crashesDir: string): Promise<CrashSummary[]> {
  let names: string[];
  try {
    names = await readdir(crashesDir);
  } catch {
    return [];
  }
  const out: CrashSummary[] = [];
  for (const id of names) {
    try {
      const r = JSON.parse(
        await readFile(join(crashesDir, id, "report.json"), "utf8"),
      ) as CrashReport;
      out.push({ id: r.id, time: r.time, kind: r.kind, proc: r.proc, message: r.message });
    } catch {
      // not a report folder (e.g. native/)
    }
  }
  return out.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

export async function readReport(crashesDir: string, id: string): Promise<CrashReport> {
  if (!/^[\w.-]+$/.test(id) || id.startsWith(".")) throw new Error(`Crash report not found: ${id}`);
  try {
    const r: unknown = JSON.parse(await readFile(join(crashesDir, id, "report.json"), "utf8"));
    // the viewer's walks (redactReport) recurse; a report Kinetic wrote nests a few levels (#263)
    if (tooDeepAt(r, MAX_JSON_DEPTH) === null) return r as CrashReport;
  } catch {
    // unreadable: not found, as below
  }
  throw new Error(`Crash report not found: ${id}`);
}

/** New `.dmp` files in `nativeDir` that are not in `known`, as paths relative to `crashes/`. */
export function newDumps(nativeDir: string, known: Set<string>): string[] {
  try {
    return readdirSync(nativeDir)
      .filter((f) => f.endsWith(".dmp") && !known.has(f))
      .map((f) => `native/${f}`);
  } catch {
    return [];
  }
}
