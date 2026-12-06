/**
 * The Inspector's section registry (M3 Task 30, design §12): every section an extension adds
 * (through the extension API's `registerInspectorSection`) with its order. Registered only for
 * now; the Inspector that shows them, in one list with Kinetic's own, comes with Task 31.
 *
 * Each entry keeps the owner and the API object it was registered through (its component gets it)
 * and an `appliesTo` the host made safe: it takes the page's selection, hands the extension's
 * predicate frozen copies, and answers false for a throw or anything not true or false.
 *
 * Only host code lists the registry (`inspectorSections`, `subscribeInspectorSections`): the panel
 * that draws the Inspector. Extensions register through the API and can't list it, since an entry
 * holds another extension's component and API object (Task 30B ruling). Kinetic's own sections
 * (Clip, Transform, content, modifiers; Task 31) are meant to register here too, so one list
 * holds them all by `order`.
 */
import type { FC } from "react";
import type { ProjectSelection } from "../../shared/selection.js";
import type { ApiSelection, KineticApi } from "../extension-api/index.js";
import { notifyAll } from "../listeners.js";

export interface InspectorSectionEntry {
  readonly id: string;
  readonly owner: string;
  /** Shown text (the owner's `api.t`, or `api.words`). */
  readonly title: string;
  readonly order: number;
  /** Whether it shows for this selection; never throws. */
  appliesTo(selection: ProjectSelection): boolean;
  readonly component: FC<{ api: KineticApi; selection: ApiSelection }>;
  readonly api: KineticApi;
}

const sections = new Map<string, InspectorSectionEntry>();
const listeners = new Set<() => void>();
let cache: readonly InspectorSectionEntry[] | undefined;

function changed(): void {
  cache = undefined;
  notifyAll(listeners, "inspector sections");
}

/** Registers a frozen copy of a section; returns a function that removes it (a no-op once it is
    gone). */
export function registerInspectorSection(entry: InspectorSectionEntry): () => void {
  const s: InspectorSectionEntry = Object.freeze({ ...entry });
  if (sections.has(s.id)) throw new Error(`Inspector section "${s.id}" is already registered`);
  sections.set(s.id, s);
  changed();
  return () => {
    if (sections.get(s.id) !== s) return;
    sections.delete(s.id);
    changed();
  };
}

/** Every section, by `order`, then registration. The same array while nothing changed. */
export function inspectorSections(): readonly InspectorSectionEntry[] {
  // sort is stable, so equal orders keep registration (Map) order
  cache ??= Object.freeze([...sections.values()].sort((a, b) => a.order - b.order));
  return cache;
}

export function subscribeInspectorSections(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
