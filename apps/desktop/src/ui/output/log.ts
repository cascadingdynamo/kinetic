/**
 * The Output log: events over time (a command that failed, later a render that finished), as
 * plain structured entries. Problems describes the project's state; Output records what
 * happened. The panel, the status item and (later) agents all read this one list.
 */
export type OutputLevel = "info" | "warn" | "error";

export interface OutputEntry {
  id: number;
  /** Epoch milliseconds. */
  time: number;
  level: OutputLevel;
  /** Where it came from, e.g. a command's title. */
  source: string;
  /** One line for people. */
  text: string;
  /** The long form (full message, stack); shown on demand. */
  detail?: string;
}

/** The log keeps this many of the newest entries. */
export const OUTPUT_MAX = 1000;

let entries: readonly OutputEntry[] = [];
let nextId = 1;
let unseen = 0;
const listeners = new Set<() => void>();

function changed() {
  for (const l of listeners) l();
}

export function appendOutput(e: Omit<OutputEntry, "id" | "time">): OutputEntry {
  const entry: OutputEntry = { ...e, id: nextId++, time: Date.now() };
  const next = [...entries, entry];
  entries = next.length > OUTPUT_MAX ? next.slice(next.length - OUTPUT_MAX) : next;
  if (entry.level === "error") unseen++;
  changed();
  return entry;
}

/** The same array until the log changes (a stable snapshot for useSyncExternalStore). */
export function listOutput(): readonly OutputEntry[] {
  return entries;
}

export function clearOutput(): void {
  entries = [];
  unseen = 0;
  changed();
}

export function subscribeOutput(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Errors added since the log was last looked at. */
export function unseenErrors(): number {
  return unseen;
}

export function markOutputSeen(): void {
  if (unseen === 0) return;
  unseen = 0;
  changed();
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `HH:MM:SS` in local time. */
export function formatTime(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** The entries as plain text, one per line, detail indented under its line. */
export function formatOutput(list: readonly OutputEntry[]): string {
  return list
    .map((e) => {
      const head = `${formatTime(e.time)} ${e.level} ${e.source} ${e.text}`;
      if (!e.detail) return head;
      return `${head}\n${e.detail
        .split("\n")
        .map((l) => `  ${l}`)
        .join("\n")}`;
    })
    .join("\n");
}
