import { homedir } from "node:os";
import type { CrashReport } from "./crash-report.js";

/** An extra destination for crash reports. The local folder is built in and is not a sink. */
export interface DiagnosticsSink {
  name: string;
  onCrash(r: CrashReport, dir: string): Promise<void>;
}

/** Replaces the user's home directory with `~`. Any sink that sends data off-machine must use this. */
export function redactPaths(text: string): string {
  const home = process.env.HOME || process.env.USERPROFILE || homedir();
  if (!home || home === "/") return text;
  let out = text.split(home).join("~");
  const slashed = home.replace(/\\/g, "/");
  if (slashed !== home) out = out.split(slashed).join("~");
  return out;
}

/** Hands a report to every sink. A failing sink is reported via `onError`, never thrown. */
export async function dispatchToSinks(
  sinks: readonly DiagnosticsSink[],
  report: CrashReport,
  dir: string,
  onError: (sink: DiagnosticsSink, err: unknown) => void,
): Promise<void> {
  for (const sink of sinks) {
    try {
      await sink.onCrash(report, dir);
    } catch (err) {
      onError(sink, err);
    }
  }
}
