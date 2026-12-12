/**
 * The Inspector's section registry (M3 Task 30, design §12): every section an extension adds
 * (through the extension API's `registerInspectorSection`) with its order; the Inspector panel
 * (`panels/inspector/InspectorPanel.tsx`) shows them in one list with Kinetic's own.
 *
 * Each entry keeps the owner and the API object it was registered through (its component gets it)
 * and an `appliesTo` the host made safe: it takes the page's selection, hands the extension's
 * predicate frozen copies, and answers false for a throw or anything not true or false.
 *
 * Kinetic's own sections (Clip, Transform, content; `panels/inspector/builtin-sections.tsx`)
 * register here too, through host code, with `host` hooks the API doesn't offer.
 *
 * Only host code lists the registry (`inspectorSections`, `subscribeInspectorSections`): the panel
 * that draws the Inspector. Extensions register through the API and can't list it, since an entry
 * holds another extension's component and API object (Task 30B ruling). One list holds them all
 * by `order`.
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
  /** Kinetic's own sections only (never through the API): a title that follows the selection
      (the content section is titled by its component) and the counts its header's badges show. */
  readonly host?: {
    titleOf?(selection: ProjectSelection): string;
    badgesOf?(selection: ProjectSelection): SectionBadges;
    /** A control of the section's own in its header (the Clip section's on/off, design §7). */
    Extra?: FC<{ selection: ProjectSelection }>;
  };
}

/** What a section's header badges count: findings at its values (the worst one's severity), and
    its animated values. */
export interface SectionBadges {
  findings: number;
  worst?: "error" | "warning";
  animated: number;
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
