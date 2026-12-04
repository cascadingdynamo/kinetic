/**
 * How the app ends, in the page: ordered phases every ending path shares (Restart Now today;
 * see docs/guide/app-shell.md, Ending the app).
 * 1. `stop`: work that changes the project stops (an agent run registers here), so no such edit
 *    lands during or after the save. Every stop step runs at once and must finish within
 *    `STOP_WAIT_MS`; one that doesn't is reported and the save goes on with agents refused
 *    (`agentsRefused()` stays true while the app ends).
 * 2. `save`: the page writes what it holds (the layout's pending autosave). Every save step runs
 *    at once; one that fails stops the ending (nothing is lost, the app keeps running).
 * 3. The end itself (`end`, given by the caller): main saves the rest and exits or relaunches.
 * If saving or the end fails, the app keeps running and agents may work again.
 */
import { sendDiag } from "../diagnostics.js";

export type EndingPhase = "stop" | "save";

/** How long the stop phase may take before the save goes on without it. */
export const STOP_WAIT_MS = 5000;

const steps: Record<EndingPhase, Set<() => Promise<void>>> = { stop: new Set(), save: new Set() };

/** Adds a step to a phase; returns its removal. */
export function onEnding(phase: EndingPhase, step: () => Promise<void>): () => void {
  steps[phase].add(step);
  return () => {
    steps[phase].delete(step);
  };
}

let refused = false;
const listeners = new Set<() => void>();

/** True from the start of an ending until it fails: agent work must not start or write. */
export function agentsRefused(): boolean {
  return refused;
}

/** Calls `fn` when `agentsRefused` changes; returns the unsubscribe function. */
export function subscribeEnding(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setRefused(on: boolean): void {
  if (refused === on) return;
  refused = on;
  for (const l of listeners) l();
}

/** Runs the stop phase within `boundMs`; reports a stop that hangs, never rejects. */
async function stopAll(boundMs: number): Promise<void> {
  const all = Promise.allSettled([...steps.stop].map((step) => step()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), boundMs);
  });
  const r = await Promise.race([all, late]);
  clearTimeout(timer);
  if (r === "late") report(`Ending: work still running after ${boundMs} ms; saving without it`);
  else
    for (const s of r) if (s.status === "rejected") report("Ending: a stop step failed", s.reason);
}

function report(msg: string, error?: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      ...(error !== undefined ? { data: { error: String(error) } } : {}),
    },
  });
}

let ending: Promise<void> | undefined;

/**
 * Ends the app: stop, save, then `end`. Asked again while it runs, it is the same ending.
 * Rejects (the app keeps running) if a save step or `end` fails.
 */
export function endApp(end: () => Promise<void>, o: { stopBoundMs?: number } = {}): Promise<void> {
  ending ??= (async () => {
    try {
      setRefused(true);
      await stopAll(o.stopBoundMs ?? STOP_WAIT_MS);
      await Promise.all([...steps.save].map((step) => step()));
      await end();
    } catch (e) {
      setRefused(false);
      throw e;
    } finally {
      ending = undefined;
    }
  })();
  return ending;
}
