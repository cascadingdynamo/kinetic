/**
 * The status-item registry: everything in the status bar is an item registered here (through the
 * extension API's `registerStatusItem`) with its side and order. Each item keeps the API object
 * it was registered through, which the status bar passes to its component.
 */
import type { ApiStatusItem, KineticApi } from "../extension-api/index.js";

export type StatusItemEntry = ApiStatusItem & { api: KineticApi };

const items = new Map<string, StatusItemEntry>();
const listeners = new Set<() => void>();
let version = 0;
let cache: { version: number; left: StatusItemEntry[]; right: StatusItemEntry[] } | undefined;

function changed() {
  version++;
  for (const l of listeners) l();
}

/** Registers an item; returns a function that removes it (a no-op once it is gone). */
export function registerStatusItem(i: StatusItemEntry): () => void {
  if (items.has(i.id)) throw new Error(`Status item "${i.id}" is already registered`);
  items.set(i.id, i);
  changed();
  return () => {
    if (items.get(i.id) !== i) return;
    items.delete(i.id);
    changed();
  };
}

/** One side's items, by `order`, then registration. The same array while nothing changed. */
export function statusItems(side: "left" | "right"): readonly StatusItemEntry[] {
  if (cache?.version !== version) {
    // sort is stable, so equal orders keep registration (Map) order
    const all = [...items.values()].sort((a, b) => a.order - b.order);
    cache = {
      version,
      left: all.filter((i) => i.side === "left"),
      right: all.filter((i) => i.side === "right"),
    };
  }
  return cache[side];
}

export function subscribeStatusItems(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getStatusItemsVersion(): number {
  return version;
}
