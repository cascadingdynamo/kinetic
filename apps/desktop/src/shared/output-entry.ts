/**
 * One line of the Output log, and the check main applies to a line sent by the page. The page is
 * untrusted: anything that is not exactly this shape is dropped, and long text is cut.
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

export const OUTPUT_TEXT_MAX = 4096;
export const OUTPUT_DETAIL_MAX = 16384;
const OUTPUT_SOURCE_MAX = 200;

const LEVELS: readonly string[] = ["info", "warn", "error"];

/** A clean copy of a valid entry (long fields cut, unknown fields dropped), else null. */
export function parseOutputEntry(v: unknown): OutputEntry | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "number" || !Number.isFinite(o.id)) return null;
  if (typeof o.time !== "number" || !Number.isFinite(o.time)) return null;
  if (typeof o.level !== "string" || !LEVELS.includes(o.level)) return null;
  if (typeof o.source !== "string" || typeof o.text !== "string") return null;
  if (o.detail !== undefined && typeof o.detail !== "string") return null;
  return {
    id: o.id,
    time: o.time,
    level: o.level as OutputLevel,
    source: o.source.slice(0, OUTPUT_SOURCE_MAX),
    text: o.text.slice(0, OUTPUT_TEXT_MAX),
    ...(o.detail !== undefined ? { detail: o.detail.slice(0, OUTPUT_DETAIL_MAX) } : {}),
  };
}
