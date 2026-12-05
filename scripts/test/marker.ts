/**
 * Markers: small files a helper process writes to tell a test something (its pid, what it saw).
 * A plain writeFileSync creates the file before it writes it, so a test that polls for the file
 * can read it empty or half written (#158, #164). A marker is written to a temp file and renamed
 * into place, so one that exists is complete; it is read strictly, so anything else is refused,
 * never taken for a value; and a test waits for it rather than reading it after a fixed time.
 */
import { readFileSync } from "node:fs";
import { vi } from "vitest";

/**
 * Code for a helper process that writes `value` (a JS expression, evaluated there; its pid by
 * default) to `marker` in one step: a temp file, then a rename. `between` runs after the temp
 * file is written and before the rename (a test stops the writer there).
 */
export function markerCode(marker: string, value = "String(process.pid)", between = "") {
  const tmp = JSON.stringify(`${marker}.tmp`);
  return `{ const fs = require("node:fs"); fs.writeFileSync(${tmp}, ${value}); ${between} fs.renameSync(${tmp}, ${JSON.stringify(marker)}); }`;
}

/** Code for a helper process that writes its pid to `marker` (markerCode). */
export const writeMarker = (marker: string) => markerCode(marker);

/** The pid a helper wrote to `marker` (writeMarker); throws unless it is a real pid. */
export function markerPid(marker: string): number {
  const text = readFileSync(marker, "utf8");
  const pid = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(pid) || pid <= 0)
    throw new Error(`no pid in ${marker}`);
  return pid;
}

/** The JSON object a helper wrote to `marker`; throws unless it is one, whole. */
export function jsonMarker<T = Record<string, unknown>>(marker: string): T {
  const value: unknown = JSON.parse(readFileSync(marker, "utf8"));
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error(`no JSON object in ${marker}`);
  return value as T;
}

/** How long a test waits for a helper's marker: a helper process starting on a loaded machine. */
export const MARKER_WAIT_MS = 15_000;

/** Waits until `marker` reads as a value (`read` stops throwing), and returns that value. */
export function waitForMarker<T = number>(
  marker: string,
  read: (marker: string) => T = markerPid as (marker: string) => T,
  timeout = MARKER_WAIT_MS,
): Promise<T> {
  return vi.waitFor(() => read(marker), { timeout, interval: 20 });
}
