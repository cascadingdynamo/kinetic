/**
 * The problem-source registry: everything the Problems panel and the status count show comes from
 * a source registered here (through the extension API's `registerProblemSource`). Sources are read
 * lazily: one reporting a change only bumps the version; `get()` runs on the next read.
 */
import { sendDiag } from "../diagnostics.js";
import type { ApiProblem, ApiProblemCounts, ApiProblemSource } from "../extension-api/index.js";

export type ProblemEntry = ApiProblem & { readonly sourceId: string };

const sources = new Map<string, ApiProblemSource>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}

/** Registers a source; returns a function that removes it (a no-op once it is gone). */
export function registerProblemSource(s: ApiProblemSource): () => void {
  if (sources.has(s.id)) throw new Error(`Problem source "${s.id}" is already registered`);
  // Subscribe first: a source whose subscribe throws is never half-registered.
  const stop = s.subscribe(() => {
    if (sources.get(s.id) === s) changed();
  });
  sources.set(s.id, s);
  changed();
  return () => {
    if (sources.get(s.id) !== s) return;
    sources.delete(s.id);
    stop();
    changed();
  };
}

const isProblem = (p: unknown): p is ApiProblem => {
  const o = p as { severity?: unknown; message?: unknown } | null;
  return (
    typeof o === "object" &&
    o !== null &&
    (o.severity === "error" || o.severity === "warning") &&
    typeof o.message === "string"
  );
};

/** A source's problems; one that throws or returns junk counts as none (logged once per version,
    since the list is cached per version). */
function read(s: ApiProblemSource): readonly ApiProblem[] {
  try {
    const list: unknown = s.get();
    if (Array.isArray(list) && list.every(isProblem)) return list;
  } catch {
    // reported below, like junk
  }
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg: "problem source failed",
      data: { source: s.id },
    },
  });
  return [];
}

let cache: { version: number; list: readonly ProblemEntry[]; counts: ApiProblemCounts } | undefined;

function current() {
  if (cache?.version === version) return cache;
  const list = [...sources.values()].flatMap((s) =>
    read(s).map((p): ProblemEntry => ({ ...p, sourceId: s.id })),
  );
  const errors = list.filter((p) => p.severity === "error").length;
  cache = { version, list, counts: { errors, warnings: list.length - errors } };
  return cache;
}

/** Every source's problems, in registration order. The same array while nothing changed. */
export function listProblems(): readonly ProblemEntry[] {
  return current().list;
}

/** The same object while nothing changed. */
export function problemCounts(): ApiProblemCounts {
  return current().counts;
}

/** Subscribes to registrations and source changes (for useSyncExternalStore). */
export function subscribeProblems(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getProblemsVersion(): number {
  return version;
}
