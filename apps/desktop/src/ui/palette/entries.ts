/**
 * The palette's entries (Ctrl+K): every row is a `PaletteEntry`, and every entry comes from a
 * provider. A provider is registered like the other registries (an id, its entries now, a
 * subscribe, an unregister); adding a kind of entry or a later tool (templates, an extension's
 * entries, modes) adds a provider or a field, never a branch in the palette. Commands stay the
 * action extension point: the commands provider (`commands-provider.ts`) lists them, and a
 * provider that draws a family of commands its own way claims their ids so the plain list skips
 * them. Spec: docs/superpowers/specs/2026-12-04-palette-asks-design.md, "Extending the palette".
 */

import type { UiText } from "../../shared/strings/index.js";
import { fuzzyScore } from "../commands/registry.js";
import type { Text } from "../look/kit/text.js";

/** What an entry is: filters and modes later pick by it. (`"template"` comes with #146.) */
export type EntryKind = "command" | "setting" | "panel" | "layout" | "project";

/** The kind icon in a row's gutter. */
export type EntryIcon = "setting" | "panel" | "layout" | "folder";

export interface PaletteEntry {
  /** Stable across rebuilds: quick keys and the highlight follow it. */
  id: string;
  kind: EntryKind;
  title: UiText<"menu">;
  /** The area: a header when the list is unfiltered, the tooltip when filtered. */
  section: UiText<"menu"> | UiText<"title">;
  /** Where the section sorts in the unfiltered list (lower first). */
  sectionOrder: number;
  /**
   * `{ check }` only for an entry Enter toggles or chooses (`{ check: false }` draws nothing but
   * keeps `aria-checked="false"`); `{ icon }` the kind's icon; null nothing.
   */
  gutter: { check: boolean } | { icon: EntryIcon } | null;
  /** A setting's current value, dim after the title. */
  value?: string;
  /** Who added it (an extension's name), dim after the title. */
  source?: string;
  /** Enter opens something elsewhere (a dialog, a panel, the file picker). */
  opens: boolean;
  /** Enter asks for a value here, in the palette. */
  asks: boolean;
  shortcut?: string;
  /** More keys that run it: in the tooltip only. */
  altShortcuts?: readonly string[];
  /** What Enter does, for the action line. Read when shown. */
  does(): Text<"description">;
  /** Set: shown dimmed with this reason, and Enter does nothing. */
  unavailable?: Text<"description">;
  /** More words for the tooltip. */
  tip?: Text<"tooltip">;
  /** The command it runs, when it runs one (claims and tests find it by this). */
  commandId?: string;
  run(via: "palette"): void;
}

export interface PaletteProvider {
  id: string;
  /** Its entries now. Read whenever the palette needs them; cheap, and fresh each time. */
  entries(): readonly PaletteEntry[];
  /** Calls `cb` when its entries or its claims change; returns an unsubscribe. */
  subscribe(cb: () => void): () => void;
  /** Whether it draws this command itself: the commands provider then leaves it out. */
  claims?(commandId: string): boolean;
}

const providers = new Map<string, PaletteProvider>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  for (const l of listeners) l();
}

/** Registers a provider; returns a function that removes it again. A duplicate id throws. */
export function registerPaletteProvider(p: PaletteProvider): () => void {
  if (providers.has(p.id)) throw new Error(`Palette provider "${p.id}" is already registered`);
  providers.set(p.id, p);
  const unsubscribe = p.subscribe(changed);
  changed();
  return () => {
    if (providers.get(p.id) !== p) return;
    unsubscribe();
    providers.delete(p.id);
    changed();
  };
}

/** Whether a provider other than `except` claims the command (draws it its own way). */
export function claimedElsewhere(commandId: string, except: string): boolean {
  for (const p of providers.values()) if (p.id !== except && p.claims?.(commandId)) return true;
  return false;
}

/** Every provider's entries, in registration order. */
export function listEntries(): PaletteEntry[] {
  return [...providers.values()].flatMap((p) => p.entries());
}

/**
 * Entries whose title matches `query` (`fuzzyScore`), best first. No query lists them by section
 * order, then title.
 */
export function searchEntries(query: string): PaletteEntry[] {
  const empty = query.trim() === "";
  const scored: { e: PaletteEntry; s: number }[] = [];
  for (const e of listEntries()) {
    const s = fuzzyScore(query, e.title);
    if (s !== null) scored.push({ e, s });
  }
  scored.sort((a, b) =>
    empty
      ? a.e.sectionOrder - b.e.sectionOrder || a.e.title.localeCompare(b.e.title)
      : b.s - a.s || a.e.title.localeCompare(b.e.title),
  );
  return scored.map((x) => x.e);
}

/** Subscribes to entry changes (any provider's); for React's useSyncExternalStore. */
export function subscribeEntries(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getEntriesVersion(): number {
  return version;
}
