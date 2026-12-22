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
import { reportSourceFailed, sourceSet } from "../source-set.js";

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
  /** Other words it is found by (`Command.keywords`). */
  keywords?: readonly string[];
  /** Set: shown dimmed with this reason, and Enter does nothing. */
  unavailable?: Text<"description">;
  /**
   * Where it lives, for the tooltip, when the area alone doesn't say it ("In Settings at
   * Appearance"); shown filtered or not. Without it the filtered list's tooltip names the area
   * ("In the Playback group"), which the unfiltered list shows as a header.
   */
  where?: Text<"tooltip">;
  /** More words for the tooltip. */
  tip?: Text<"tooltip">;
  /** The command it runs, when it runs one (claims and tests find it by this). */
  commandId?: string;
  run(via: "palette"): void;
}

export interface PaletteProvider {
  id: string;
  /**
   * Its entries now. Read whenever the palette needs them; cheap, and fresh each time. Each entry
   * is a plain object: `listEntries` spreads it to stamp the provider, so a prototype method or a
   * getter would be lost (a getter's value frozen at that read). Words that change go in a
   * function (`does`) or are built fresh on each read.
   */
  entries(): readonly PaletteEntry[];
  /** Calls `cb` when its entries or its claims change; returns an unsubscribe. */
  subscribe(cb: () => void): () => void;
  /** Whether it draws this command itself: the commands provider then leaves it out. */
  claims?(commandId: string): boolean;
}

/** A listed entry: what its provider gave, stamped with the provider's id (modes filter by it). */
export type ListedEntry = PaletteEntry & { readonly provider: string };

const providers = sourceSet<PaletteProvider>("Palette provider", "palette entries");

/**
 * Registers a provider; returns a function that removes it again (a no-op once it is gone). A
 * duplicate id throws; one whose subscribe throws is never half-registered (`sourceSet`).
 */
export function registerPaletteProvider(p: PaletteProvider): () => void {
  return providers.register(p);
}

/** What was reported since the entries last changed: the palette reads them on every keystroke,
    so a broken provider is reported once per change, not once per key. */
let reported = { version: -1, keys: new Set<string>() };
function report(msg: string, data: Record<string, string>): void {
  if (reported.version !== providers.version())
    reported = { version: providers.version(), keys: new Set() };
  const key = JSON.stringify([msg, data]);
  if (reported.keys.has(key)) return;
  reported.keys.add(key);
  reportSourceFailed(msg, data);
}

/** A provider's call, or `fallback` when it throws (reported to the diagnostics log). */
function guardedCall<T>(p: PaletteProvider, what: string, call: () => T, fallback: T): T {
  try {
    return call();
  } catch {
    report("palette provider failed", { provider: p.id, call: what });
    return fallback;
  }
}

/** Whether a provider other than `except` claims the command (draws it its own way). A claims
    that throws claims nothing. */
export function claimedElsewhere(commandId: string, except: string): boolean {
  return providers
    .list()
    .some(
      (p) =>
        p.id !== except &&
        p.claims !== undefined &&
        guardedCall(p, "claims", () => p.claims?.(commandId) === true, false),
    );
}

/**
 * Every provider's entries, in registration order, each stamped with its provider. A provider
 * whose `entries()` throws lists nothing; an id another provider listed first is dropped (both
 * reported).
 */
export function listEntries(): ListedEntry[] {
  const seen = new Set<string>();
  const out: ListedEntry[] = [];
  for (const p of providers.list()) {
    for (const e of guardedCall(p, "entries", () => [...p.entries()], [] as PaletteEntry[])) {
      if (seen.has(e.id)) {
        report("palette entry id taken", { provider: p.id, entry: e.id });
        continue;
      }
      seen.add(e.id);
      out.push({ ...e, provider: p.id });
    }
  }
  return out;
}

/** An entry's score by its name, else by the best of its other words, a little lower. */
function entryScore(query: string, e: PaletteEntry): number | null {
  const byName = fuzzyScore(query, e.title);
  if (byName !== null) return byName;
  const others = (e.keywords ?? []).flatMap((w) => fuzzyScore(query, w) ?? []);
  return others.length > 0 ? Math.max(...others) - 100 : null;
}

/**
 * Entries whose title or other words match `query` (`entryScore`), best first. No query lists them by section
 * order, then title.
 */
export function searchEntries(query: string): ListedEntry[] {
  const empty = query.trim() === "";
  const scored: { e: ListedEntry; s: number }[] = [];
  for (const e of listEntries()) {
    const s = entryScore(query, e);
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
  return providers.subscribe(l);
}
export function getEntriesVersion(): number {
  return providers.version();
}
