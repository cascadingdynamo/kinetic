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

/**
 * One check as a copy: each field read once and typed (a getter can't pass the check and then
 * hand over something else), or null when it isn't a check.
 */
function checkOf(p: unknown): ApiCheck | null {
  if (typeof p !== "object" || p === null) return null;
  const { severity, message, code, where, group, open } = p as Record<string, unknown>;
  if (severity !== "error" && severity !== "warning") return null;
  if (typeof message !== "string") return null;
  if (code !== undefined && typeof code !== "string") return null;
  if (where !== undefined && typeof where !== "string") return null;
  if (open !== undefined && typeof open !== "function") return null;
  let g: { id: string; title: string } | undefined;
  if (group !== undefined) {
    if (typeof group !== "object" || group === null) return null;
    const { id, title } = group as Record<string, unknown>;
    if (typeof id !== "string" || typeof title !== "string") return null;
    g = { id, title };
  }
  return {
    severity,
    message,
    ...(code !== undefined ? { code } : {}),
    ...(where !== undefined ? { where } : {}),
    ...(g ? { group: g } : {}),
    ...(open !== undefined ? { open: open as () => void } : {}),
  };
}

/** A source's checks; one that throws or returns junk counts as none (logged once per version,
    since the list is cached per version). */
function read(s: ApiCheckSource): readonly ApiCheck[] {
  try {
    const list: unknown = s.get();
    if (Array.isArray(list)) {
      const checks = list.map(checkOf);
      if (checks.every((c) => c !== null)) return checks as ApiCheck[];
    }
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

/** The ids of the registered sources. */
export function checkSourceIds(): string[] {
  return [...sources.keys()];
}

/** Every source's checks, in registration order. The same array while nothing changed. */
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
