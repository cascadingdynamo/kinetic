import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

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
