/**
 * The check-source registry: everything the Live Checks panel and the status count show comes from
 * a source registered here (through the extension API's `registerCheckSource`). Sources are read
 * lazily: one reporting a change only bumps the version; `get()` runs on the next read.
 *
 * Muted checks (#15) are the one rule `mutedReason` (`@kinetic/project`) applied to the open
 * document's `checks.muted`: a muted entry carries its reason and is left out of the counts.
 */
import { mutedReason } from "@kinetic/project";
import type {
  ApiCheck,
  ApiCheckCounts,
  ApiCheckKind,
  ApiCheckSource,
} from "../extension-api/index.js";
import { reportSourceFailed, sourceSet } from "../source-set.js";
import { useStore } from "../store.js";

export type CheckEntry = ApiCheck & {
  readonly sourceId: string;
  /** The user's reason when it is muted for its clip (project.json `checks.muted`). */
  readonly muted?: string;
};

const KINDS: readonly ApiCheckKind[] = ["project", "code", "design"];

/** The open document's `checks` member: what muting reads (its identity changes with it). */
const mutesOf = (): unknown => {
  const doc = useStore.getState().project?.load.project as { checks?: unknown } | undefined;
  return doc?.checks;
};

const sources = sourceSet<ApiCheckSource>("Check source", "checks");

/** Registers a source; returns a function that removes it (a no-op once it is gone). A source
    whose subscribe throws is never half-registered (`sourceSet`). */
export function registerCheckSource(s: ApiCheckSource): () => void {
  return sources.register(s);
}

/**
 * One check as a copy: each field read once and typed (a getter can't pass the check and then
 * hand over something else), or null when it isn't a check.
 */
function checkOf(p: unknown): ApiCheck | null {
  if (typeof p !== "object" || p === null) return null;
  const { severity, message, code, where, group, open, clip, kind } = p as Record<string, unknown>;
  if (severity !== "error" && severity !== "warning" && severity !== "suggestion") return null;
  if (typeof message !== "string") return null;
  if (code !== undefined && typeof code !== "string") return null;
  if (where !== undefined && typeof where !== "string") return null;
  if (open !== undefined && typeof open !== "function") return null;
  if (clip !== undefined && typeof clip !== "string") return null;
  if (kind !== undefined && !KINDS.includes(kind as ApiCheckKind)) return null;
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
    ...(clip !== undefined ? { clip } : {}),
    ...(kind !== undefined ? { kind: kind as ApiCheckKind } : {}),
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
  reportSourceFailed("check source failed", { source: s.id });
  return [];
}

let cache:
  | { version: number; mutes: unknown; list: readonly CheckEntry[]; counts: ApiCheckCounts }
  | undefined;

function current() {
  const version = sources.version();
  const mutes = mutesOf();
  if (cache?.version === version && cache.mutes === mutes) return cache;
  const doc = { checks: mutes };
  const list = sources.list().flatMap((s) =>
    read(s).map((p): CheckEntry => {
      const muted = mutedReason(doc, p);
      return { ...p, sourceId: s.id, ...(muted !== undefined ? { muted } : {}) };
    }),
  );
  const n: Record<ApiCheck["severity"], number> = { error: 0, warning: 0, suggestion: 0 };
  for (const p of list) if (p.muted === undefined) n[p.severity]++;
  const counts = { errors: n.error, warnings: n.warning, suggestions: n.suggestion };
  cache = { version, mutes, list, counts };
  return cache;
}

/** The ids of the registered sources. */
export function checkSourceIds(): string[] {
  return sources.list().map((s) => s.id);
}

/** Every source's checks, in registration order. The same array while nothing changed. */
export function listChecks(): readonly CheckEntry[] {
  return current().list;
}

/** The same object while nothing changed. */
export function checkCounts(): ApiCheckCounts {
  return current().counts;
}

/** Subscribes to registrations, source changes and the open document's muted checks (for
    useSyncExternalStore). */
export function subscribeChecks(l: () => void): () => void {
  const offSources = sources.subscribe(l);
  let last = mutesOf();
  const offMutes = useStore.subscribe(() => {
    const now = mutesOf();
    if (now === last) return;
    last = now;
    l();
  });
  return () => {
    offSources();
    offMutes();
  };
}
export function getChecksVersion(): number {
  return sources.version();
}
