import { homedir } from "node:os";
import type { CrashReport } from "./crash-report.js";

/** An extra destination for crash reports. The local folder is built in and is not a sink. */
export interface DiagnosticsSink {
  name: string;
  onCrash(r: CrashReport, dir: string): Promise<void>;
}

/** Replaces the user's home directory with `~`. Any sink that sends data off-machine must use this. */
export function redactPaths(text: string): string {
  const raw = process.env.HOME || process.env.USERPROFILE || homedir();
  const home = raw.replace(/[\\/]+$/, "");
  if (!home) return text;
  const variants = new Set([home, home.replace(/\\/g, "/")]);
  let out = text;
  for (const v of variants) {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // not followed by a name character, so /home/deck2 stays intact but "/home/deck", ':' , ',' and newlines redact
    out = out.replace(new RegExp(`${escaped}(?![\\w.-])`, "g"), "~");
  }
  return out;
}

export const SINK_TIMEOUT_MS = 2500;

/** Hands a report to every sink. A failing or hanging sink is reported via `onError`, never thrown. */
export async function dispatchToSinks(
  sinks: readonly DiagnosticsSink[],
  report: CrashReport,
  dir: string,
  onError: (sink: DiagnosticsSink, err: unknown) => void,
  timeoutMs = SINK_TIMEOUT_MS,
): Promise<void> {
  for (const sink of sinks) {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
        // deliberately ref'd: it keeps a crashing process alive until the sink answers or times out
      });
      await Promise.race([Promise.resolve().then(() => sink.onCrash(report, dir)), timeout]);
    } catch (err) {
      onError(sink, err);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
