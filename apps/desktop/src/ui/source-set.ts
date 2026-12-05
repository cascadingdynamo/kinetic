/**
 * A guarded set of sources: the registration rules registries that gather from many sources share
 * (check sources, palette providers). A source has an id and a subscribe; reading it is the
 * registry's own business. The rules:
 * - a duplicate id throws;
 * - subscribe first, so a source whose subscribe throws is never half-registered;
 * - a source's callback after it was removed changes nothing;
 * - unregister unsubscribes, and a stale unregister (the id since taken again) is a no-op;
 * - listeners are called through `notifyAll` (one that throws never stops the others).
 */
import { sendDiag } from "./diagnostics.js";
import { notifyAll } from "./listeners.js";

export interface Source {
  readonly id: string;
  subscribe(onChange: () => void): () => void;
}

export interface SourceSet<S extends Source> {
  /** Adds a source; returns a function that removes it (a no-op once it is gone). */
  register(s: S): () => void;
  /** The sources now, in registration order. */
  list(): S[];
  /** Subscribes to registrations and source changes (for useSyncExternalStore). */
  subscribe(l: () => void): () => void;
  /** Bumped on every change: the snapshot for useSyncExternalStore and a cache key. */
  version(): number;
}

/** `what` names a source in errors ("Check source"); `where` names the listeners in reports. */
export function sourceSet<S extends Source>(what: string, where: string): SourceSet<S> {
  const sources = new Map<string, S>();
  const listeners = new Set<() => void>();
  let version = 0;
  const changed = () => {
    version++;
    notifyAll(listeners, where);
  };
  return {
    register(s) {
      if (sources.has(s.id)) throw new Error(`${what} "${s.id}" is already registered`);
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
    },
    list: () => [...sources.values()],
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    version: () => version,
  };
}

/** Reports a source that failed (threw, returned junk) to the diagnostics log; it counts as none. */
export function reportSourceFailed(msg: string, data: Record<string, string>): void {
  sendDiag({
    type: "log",
    payload: { t: new Date().toISOString(), level: "warn", proc: "ui", msg, data },
  });
}
