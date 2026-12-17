import { appendFile, appendFileSync, writeFileSync } from "node:fs";
import { sanitize, sanitizeRecord } from "./sanitize.js";

export type LogLevel = "debug" | "info" | "warn" | "error";
/** `app` is the window app's main process, `ui` its page, `cli` a command-line run. */
export type ProcName = "main" | "cli" | "app" | "host" | "worker" | "ui";

/** The processes that are the window app itself: the "closed unexpectedly" dialog shows only their reports. */
export const WINDOW_PROCS: ReadonlySet<ProcName> = new Set(["app", "ui"]);

export interface LogEvent {
  /** ISO time */
  t: string;
  level: LogLevel;
  proc: ProcName;
  msg: string;
  data?: Record<string, unknown>;
}

const TAIL_SIZE = 200;
const OPS_SIZE = 50;

/** One session log file (JSON lines) plus in-memory rings for crash context. */
export class SessionLogger {
  private buffer: string[] = [];
  private chain: Promise<void> = Promise.resolve();
  private tail: LogEvent[] = [];
  private ops: unknown[] = [];

  constructor(
    readonly file: string,
    private readonly proc: ProcName,
  ) {
    writeFileSync(file, "");
  }

  /** Never throws, whatever `data` holds. */
  log(level: LogLevel, msg: string, data?: Record<string, unknown>): void {
    this.ingest({
      t: new Date().toISOString(),
      level,
      proc: this.proc,
      msg,
      ...(data ? { data } : {}),
    });
  }

  /** Never throws. The sanitized event (never the raw one) goes to the tail and the file. */
  ingest(e: LogEvent): void {
    let safe: LogEvent;
    let line: string;
    try {
      const data = sanitizeRecord(e.data);
      safe = {
        t: String(e.t),
        level: e.level,
        proc: e.proc,
        msg: String(e.msg),
        ...(data ? { data } : {}),
      };
      line = `${JSON.stringify(safe)}\n`;
    } catch {
      safe = {
        t: new Date().toISOString(),
        level: "warn",
        proc: this.proc,
        msg: "[unserializable event]",
      };
      line = `${JSON.stringify(safe)}\n`;
    }
    this.tail.push(safe);
    if (this.tail.length > TAIL_SIZE) this.tail.shift();
    const first = this.buffer.length === 0;
    this.buffer.push(line);
    if (first) this.chain = this.chain.then(() => this.drain());
  }

  recordOperation(op: { op: string; [k: string]: unknown }): void {
    this.ops.push(sanitize(op));
    if (this.ops.length > OPS_SIZE) this.ops.shift();
  }

  recentOperations(): unknown[] {
    return [...this.ops];
  }

  logTail(): LogEvent[] {
    return [...this.tail];
  }

  private drain(): Promise<void> {
    const text = this.buffer.splice(0).join("");
    if (!text) return Promise.resolve();
    return new Promise((resolve) => appendFile(this.file, text, () => resolve()));
  }

  /** Waits for buffered lines to reach disk. */
  async flush(): Promise<void> {
    await this.chain;
    await this.drain();
  }

  /** Synchronous drain for crash paths, where the process may exit right after. */
  flushSync(): void {
    const text = this.buffer.splice(0).join("");
    if (!text) return;
    try {
      appendFileSync(this.file, text);
    } catch {
      // nothing more we can do while crashing
    }
  }
}
