/**
 * Live Checks' filters (#15): which rows the panel lists. View state in the store
 * (`checksFilter`), never project data, and not kept across launches on purpose: a filter
 * forgotten from last time would hide an error without anyone noticing. The counts (summary,
 * status bar) never follow the filters, so they stay correct while rows are hidden; the agents'
 * list knows nothing of them.
 */
import type { ApiCheckKind, ApiSeverity } from "../extension-api/index.js";

/** What the filters read of a check (a registry `CheckEntry`; the store holds the filter, so
    this file names no registry type and the store stays free of the registry). */
export interface FilteredCheck {
  readonly severity: ApiSeverity;
  readonly kind?: ApiCheckKind | undefined;
  readonly clip?: string | undefined;
  /** The reason it is muted, when it is. */
  readonly muted?: string | undefined;
  /** A muted entry no check reports: it has no severity to filter by, and a kind only when known. */
  readonly idle?: true | undefined;
}

export interface ChecksFilter {
  /** The severities listed. */
  readonly severities: readonly ApiSeverity[];
  /** The kinds listed (a check that names none is "project"). */
  readonly kinds: readonly ApiCheckKind[];
  /** Only checks about a selected clip. */
  readonly selectedOnly: boolean;
  /** Muted checks are listed too (marked, with their reason). */
  readonly muted: boolean;
}

export const ALL_CHECKS: ChecksFilter = Object.freeze({
  severities: Object.freeze(["error", "warning", "suggestion"] as const),
  kinds: Object.freeze(["project", "code", "design"] as const),
  selectedOnly: false,
  muted: false,
});

export const kindOf = (e: FilteredCheck): ApiCheckKind => e.kind ?? "project";

/** Whether the filter lists fewer checks than the default (listing muted ones lists more). */
export function narrows(f: ChecksFilter): boolean {
  return (
    f.selectedOnly ||
    f.severities.length < ALL_CHECKS.severities.length ||
    f.kinds.length < ALL_CHECKS.kinds.length
  );
}

/** `list` with `v` taken out, or put back in its place in `all`. */
export function toggled<V extends string>(list: readonly V[], v: V, all: readonly V[]): V[] {
  return list.includes(v)
    ? list.filter((x) => x !== v)
    : all.filter((x) => x === v || list.includes(x));
}

/** The rows to list, in order: the filter, the selection's clips, and what the grace holds back.
    An idle muted entry (listed with Muted Checks) passes any severity, and any kind unless it
    knows its own. */
export function shownChecks<E extends FilteredCheck>(
  list: readonly E[],
  f: ChecksFilter,
  selectedClips: readonly string[],
  held: (e: E) => boolean,
): E[] {
  return list.filter(
    (e) =>
      (f.muted || e.muted === undefined) &&
      (e.idle === true || f.severities.includes(e.severity)) &&
      ((e.idle === true && e.kind === undefined) || f.kinds.includes(kindOf(e))) &&
      (!f.selectedOnly || (e.clip !== undefined && selectedClips.includes(e.clip))) &&
      !held(e),
  );
}
