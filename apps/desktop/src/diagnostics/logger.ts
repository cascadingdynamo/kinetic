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
/** The most the tail's lines take (characters as written), so a report stays small (#78). */
const TAIL_CHARS = 256 * 1024;
const OPS_SIZE = 50;
/** The longest line written (characters); a longer event keeps its message, cut, and loses its
    data (#78: a worker can post anything). */
export const MAX_LINE = 128 * 1024;
/** The most one session's log file takes (characters); later lines stay in memory only. */
export const MAX_LOG_FILE = 32 * 1024 * 1024;

/** One session log file (JSON lines) plus in-memory rings for crash context. */
export class SessionLogger {
  private buffer: string[] = [];
  private chain: Promise<void> = Promise.resolve();
  private tail: { e: LogEvent; chars: number }[] = [];
  private tailChars = 0;
  private ops: unknown[] = [];
  /** Characters given to the file so far (`MAX_LOG_FILE`). */
  private written = 0;
  /** Why the file can't be written (a full disk, a read-only folder): then lines stay in memory
      only. Undefined while it can. */
  readonly problem: unknown;

  constructor(
    readonly file: string,
    private readonly proc: ProcName,
  ) {
    try {
      writeFileSync(file, "");
    } catch (e) {
      this.problem = e;
    }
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
      if (line.length > MAX_LINE) {
        safe = { ...safe, msg: safe.msg.slice(0, 2000), data: { value: "[Too large]" } };
        line = `${JSON.stringify(safe)}\n`;
      }
    } catch {
      safe = {
        t: new Date().toISOString(),
        level: "warn",
        proc: this.proc,
        msg: "[unserializable event]",
      };
      line = `${JSON.stringify(safe)}\n`;
    }
    this.tail.push({ e: safe, chars: line.length });
    this.tailChars += line.length;
    // a line is at most MAX_LINE, under TAIL_CHARS: the newest always stays
    while (this.tail.length > TAIL_SIZE || this.tailChars > TAIL_CHARS)
      this.tailChars -= (this.tail.shift() as { chars: number }).chars;
    if (this.problem !== undefined || this.written >= MAX_LOG_FILE) return;
    this.written += line.length;
    if (this.written >= MAX_LOG_FILE) {
      const t = new Date().toISOString();
      const end = { t, level: "warn", proc: this.proc, msg: "Log file full: later lines dropped" };
      line += `${JSON.stringify(end)}\n`;
    }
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
    return this.tail.map((t) => t.e);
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
