/**
 * The Output log of one run (one app launch), kept on disk so agents can read it and crash
 * reports can include it. One JSON line per entry in `<diagnostics>/output/run-<time>-<pid>.jsonl`,
 * mirrored to `output/latest.jsonl` (emptied at launch, so an agent always knows where to look).
 * The home folder is hidden as `~`, like every other file that may be shared.
 */
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileStamp, redactPaths } from "../diagnostics/index.js";
import type { OutputEntry } from "../shared/output-entry.js";
import { coreSetting } from "../shared/settings/core.js";
import type { SettingsService } from "./settings.js";

/** How many of the run's last Output entries a crash report keeps. */
export const REPORT_OUTPUT_LINES = 50;

export interface OutputRun {
  path: string;
  append(e: OutputEntry): void;
  /** The last `n` entries of this run. Throws when the file can't be read. */
  tail(n: number): OutputEntry[];
}

/** How many run files are kept, and where one stops growing (so reading its tail stays quick). */
export interface OutputLimits {
  keepRuns: number;
  maxBytes: number;
}

const RUNS_KEPT = coreSetting("kinetic.output.runsKept", "number");
const RUN_SIZE_MB = coreSetting("kinetic.output.runSizeMb", "number");
const MB = 1024 * 1024;

/** The limits the user set (Settings, Output), read when a run starts. */
export function outputLimits(settings: Pick<SettingsService, "value">): OutputLimits {
  return {
    keepRuns: settings.value(RUNS_KEPT),
    maxBytes: settings.value(RUN_SIZE_MB) * MB,
  };
}

/** The settings' defaults: 10 runs of 2 MB. */
const DEFAULT_LIMITS: OutputLimits = {
  keepRuns: RUNS_KEPT.default,
  maxBytes: RUN_SIZE_MB.default * MB,
};

function scrub(e: OutputEntry): OutputEntry {
  return {
    ...e,
    source: redactPaths(e.source),
    text: redactPaths(e.text),
    ...(e.detail !== undefined ? { detail: redactPaths(e.detail) } : {}),
  };
}

/**
 * `dir` is the diagnostics folder; files go in its `output/` folder. `limits` (from
 * `outputLimits`) are read once, here: a change in Settings applies from the next run.
 */
export function startOutputRun(
  dir: string,
  now = new Date(),
  pid = process.pid,
  limits: Partial<OutputLimits> = {},
): OutputRun {
  const { keepRuns, maxBytes } = { ...DEFAULT_LIMITS, ...limits };
  const out = join(dir, "output");
  mkdirSync(out, { recursive: true });
  const path = join(out, `run-${fileStamp(now)}-${pid}.jsonl`);
  const latest = join(out, "latest.jsonl");
  writeFileSync(path, "");
  writeFileSync(latest, "");
  // Names start with a sortable time, so the oldest sort first.
  // The current run is never a candidate: a file dated later (a clock that was ahead, as
  // Windows' local-time hardware clock gives a dual-boot Linux) would otherwise outrank it.
  const runs = readdirSync(out)
    .filter((f) => f.startsWith("run-") && f.endsWith(".jsonl") && join(out, f) !== path)
    .sort();
  for (const old of runs.slice(0, Math.max(0, runs.length - (keepRuns - 1)))) {
    try {
      rmSync(join(out, old));
    } catch {
      // still open elsewhere; the next launch tries again
    }
  }
  let size = 0;
  let full = false;
  return {
    path,
    append(e) {
      if (full) return;
      let line = `${JSON.stringify(scrub(e))}\n`;
      if (size + Buffer.byteLength(line) > maxBytes) {
        full = true;
        line = `${JSON.stringify({ id: 0, time: Date.now(), level: "warn", source: "Output", text: "Output log truncated: this run's file is full" })}\n`;
      }
      size += Buffer.byteLength(line);
      appendFileSync(path, line);
      appendFileSync(latest, line);
    },
    tail(n) {
      const entries: OutputEntry[] = [];
      for (const l of readFileSync(path, "utf8").split("\n")) {
        if (!l) continue;
        try {
          entries.push(JSON.parse(l) as OutputEntry);
        } catch {
          // a half-written line
        }
      }
      return n > 0 ? entries.slice(-n) : [];
    },
  };
}
