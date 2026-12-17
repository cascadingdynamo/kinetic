/**
 * Crash reports of the MCP calls that an error inside Kinetic stopped. The server runs for hours, and an
 * agent may repeat a failing call: each distinct error (the tool, the error's code and its first
 * stack line) is reported once per server run. Its count goes to the log, as the render host's does:
 * in the report it would have to be written again at every failure.
 *
 * An error without a stack line, as a failure in the render window's page is, goes by its message.
 */
import { basename } from "node:path";
import type { Diagnostics } from "../diagnostics/index.js";
import { firstFrame } from "./host-diagnostics.js";

/** Distinct errors remembered at once. One more forgets the error not seen for longest, which is
    then reported again if it comes back: no first occurrence goes without a report. */
export const MAX_REMEMBERED = 100;

/** `message` without what may differ each time one thing fails: numbers, paths, temporary names. */
const sameWords = (message: string) =>
  message.replace(/\S+/g, (word) => (/[\d/\\]/.test(word) ? "#" : word)).slice(0, 2000);

export class FailedCalls {
  private readonly seen = new Map<string, { tool: string; count: number; report?: string }>();

  constructor(private readonly diagnostics: Pick<Diagnostics, "log" | "reportCrash">) {}

  report(tool: string, e: unknown): void {
    const error = e instanceof Error ? e : new Error(String(e));
    const { code = error.name } = error as NodeJS.ErrnoException;
    // not its message, which may differ at every call, unless nothing else says where it was
    const where = firstFrame(error.stack) || sameWords(error.message);
    const key = JSON.stringify([tool, code, where]);
    const known = this.seen.get(key);
    const entry = known ?? { tool, count: 0 };
    entry.count++;
    // last: the one seen most recently
    this.seen.delete(key);
    this.seen.set(key, entry);
    if (known) return;
    const [oldest] = this.seen.keys();
    if (this.seen.size > MAX_REMEMBERED && oldest !== undefined) this.forget(oldest);
    this.diagnostics
      .reportCrash({
        kind: "exception",
        proc: "cli",
        message: error.message,
        ...(error.stack ? { stack: error.stack } : {}),
        details: { command: "mcp", tool },
      })
      .then((dir) => {
        entry.report = basename(dir);
      })
      .catch(() => {
        // not written: the next one is the first again
        if (this.seen.get(key) === entry) this.seen.delete(key);
      });
  }

  /** Logs how often each error came that came more than once. */
  end(): void {
    for (const key of [...this.seen.keys()]) this.forget(key);
  }

  private forget(key: string): void {
    const { tool, count, report } = this.seen.get(key) ?? { count: 0 };
    this.seen.delete(key);
    if (count > 1)
      this.diagnostics.log("warn", "mcp call failed repeatedly", {
        tool,
        occurrences: count,
        report,
      });
  }
}
