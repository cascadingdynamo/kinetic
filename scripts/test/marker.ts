/**
 * Markers: small files a helper process writes to tell a test something (its pid, what it saw).
 * A plain writeFileSync creates the file before it writes it, so a test that polls for the file
 * can read it empty or half written (#158, #164). A marker is written to a temp file and renamed
 * into place, so one that exists is complete; it is read strictly, so anything else is refused,
 * never taken for a value; and a test waits for it rather than reading it after a fixed time.
 */
import { readFileSync } from "node:fs";
import { onTestFinished } from "vitest";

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

/**
 * Waits until `check` stops throwing and gives what it returned, polling every `interval` ms.
 * It has no time bound of its own: how long a helper process takes to start, write its marker or
 * reach a state depends on the machine's load, so a fixed number here fails on a busy one and
 * says nothing about the code. The test's own timeout is the one hang bound. What can end the
 * wait early is a cause that makes the event impossible: `giveUp` (called after each failed
 * check) returns why, and the wait then fails by name, with the check's last error. When the test
 * ends first (its timeout), the polling stops there and the test's failure says what the check
 * last threw, rather than a bare timeout and a loop left polling into the next test. `onEnd`
 * registers that stop (vitest's `onTestFinished`; a test of this passes its own).
 */
export async function waitUntil<T>(
  check: () => T,
  {
    interval = 20,
    giveUp,
    onEnd = onTestFinished,
  }: {
    interval?: number;
    giveUp?: (() => string | undefined) | undefined;
    onEnd?: (stop: () => void) => void;
  } = {},
): Promise<T> {
  let waiting = true;
  let last: unknown;
  let ended = false;
  try {
    onEnd(() => {
      ended = true;
      if (waiting)
        throw new Error(`waitUntil: the test ended while waiting (last check: ${String(last)})`);
    });
  } catch {
    // outside a test (a helper process): nothing ends it but the check or giveUp
  }
  try {
    for (;;) {
      try {
        return check();
      } catch (e) {
        last = e;
        const why = giveUp?.();
        if (why) throw new Error(`${why} (last check: ${String(e)})`);
      }
      if (ended)
        throw new Error(`waitUntil: the test ended while waiting (last check: ${String(last)})`);
      await new Promise<void>((r) => setTimeout(r, interval));
    }
  } finally {
    waiting = false;
  }
}

/**
 * Waits until `marker` reads as a value (`read` stops throwing), and returns that value; see
 * `waitUntil` for what bounds it. `giveUp` as there (a writer that has already exited).
 */
export function waitForMarker<T = number>(
  marker: string,
  read: (marker: string) => T = markerPid as (marker: string) => T,
  giveUp?: () => string | undefined,
): Promise<T> {
  return waitUntil(() => read(marker), { giveUp });
}
