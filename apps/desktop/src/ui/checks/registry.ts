/**
 * The check-source registry: everything the Live Checks panel and the status count show comes from
 * a source registered here (through the extension API's `registerCheckSource`). Sources are read
 * lazily: one reporting a change only bumps the version; `get()` runs on the next read.
 */
import { sendDiag } from "../diagnostics.js";
import type { ApiCheck, ApiCheckCounts, ApiCheckSource } from "../extension-api/index.js";
import { notifyAll } from "../listeners.js";

export type CheckEntry = ApiCheck & { readonly sourceId: string };

const sources = new Map<string, ApiCheckSource>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  notifyAll(listeners, "checks");
}

/** Registers a source; returns a function that removes it (a no-op once it is gone). */
export function registerCheckSource(s: ApiCheckSource): () => void {
  if (sources.has(s.id)) throw new Error(`Check source "${s.id}" is already registered`);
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

const isCheck = (p: unknown): p is ApiCheck => {
  const o = p as { severity?: unknown; message?: unknown } | null;
  return (
    typeof o === "object" &&
    o !== null &&
    (o.severity === "error" || o.severity === "warning") &&
    typeof o.message === "string"
  );
};

/** A source's checks; one that throws or returns junk counts as none (logged once per version,
    since the list is cached per version). */
function read(s: ApiCheckSource): readonly ApiCheck[] {
  try {
    const list: unknown = s.get();
    if (Array.isArray(list) && list.every(isCheck)) return list;
  } catch {
    // reported below, like junk
  }
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg: "check source failed",
      data: { source: s.id },
    },
  });
  return [];
}

let cache: { version: number; list: readonly CheckEntry[]; counts: ApiCheckCounts } | undefined;

function current() {
  if (cache?.version === version) return cache;
  const list = [...sources.values()].flatMap((s) =>
    read(s).map((p): CheckEntry => ({ ...p, sourceId: s.id })),
  );
  const errors = list.filter((p) => p.severity === "error").length;
  cache = { version, list, counts: { errors, warnings: list.length - errors } };
  return cache;
}

/** Every source's checks, in registration order. The same array while nothing changed. */
/** The ids of the registered sources. */
export function checkSourceIds(): string[] {
  return [...sources.keys()];
}

export function listChecks(): readonly CheckEntry[] {
  return current().list;
}

/** The same object while nothing changed. */
export function checkCounts(): ApiCheckCounts {
  return current().counts;
}

/** Subscribes to registrations and source changes (for useSyncExternalStore). */
export function subscribeChecks(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getChecksVersion(): number {
  return version;
}
