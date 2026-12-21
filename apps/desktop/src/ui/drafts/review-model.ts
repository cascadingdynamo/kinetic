/** What the draft review dialog shows and sends (#401), apart from React so it can be tested. */
import type { DraftChoice, DraftReview } from "../../shared/bridge.js";

export type RowKind = "take" | "both" | "blocked" | "unchanged";
export interface Row {
  index: number;
  kind: RowKind;
  /** "take": goes in; "both": the agent's value is taken (else yours stays). */
  on: boolean;
  reason?: string;
  /** Blocked only because of the creator's choice: the row turned off before it that it needs. */
  needs?: number;
  current?: unknown;
  proposed?: unknown;
}

/** One row per proposed call, in order. `baseline`: each change's status in the review with no
    choices, so a change blocked only by a choice names the change before it that it needs. */
export function rowsOf(review: DraftReview, baseline?: readonly string[]): Row[] {
  const rows = review.steps.map(({ change }, index): Row => {
    if (change.status === "conflict")
      return {
        index,
        kind: "both",
        on: false,
        current: change.field.current,
        proposed: change.field.proposed,
      };
    if (change.status === "selected" && change.field)
      return {
        index,
        kind: "both",
        on: true,
        current: change.field.current,
        proposed: change.field.proposed,
      };
    if (change.status === "selected") return { index, kind: "take", on: true };
    if (change.status === "skipped") return { index, kind: "take", on: false };
    if (change.status === "blocked")
      return { index, kind: "blocked", on: false, reason: change.reason };
    return { index, kind: "unchanged", on: false };
  });
  for (const row of rows) {
    if (row.kind !== "blocked" || !baseline || baseline[row.index] === "blocked") continue;
    const off = rows
      .slice(0, row.index)
      .findLast((r) => (r.kind === "take" || r.kind === "both") && !r.on);
    if (off) row.needs = off.index;
  }
  return rows;
}

/** The choices after the creator turned row `index` on or off. */
export function choose(
  review: DraftReview,
  choices: readonly DraftChoice[],
  index: number,
  on: boolean,
) {
  const next = review.steps.map((_, i) => choices[i] ?? null);
  const change = review.steps[index]?.change;
  if (!change) return next;
  if (change.status === "conflict" || (change.status === "selected" && change.field))
    next[index] = on ? (change.field ?? null) : null;
  else next[index] = on ? null : "skip";
  return next;
}

/** Accept writes `review` only while it is the review of the `choices` on screen (a choice made
    since is still being reviewed) and it has something to write. */
export function acceptable(
  review: DraftReview | null,
  reviewedFor: readonly DraftChoice[] | null,
  choices: readonly DraftChoice[],
): review is DraftReview {
  return !!review && reviewedFor === choices && review.calls.length > 0;
}

/** After a review was refused or failed: list the drafts again when the draft changed or went,
    else go back to the choices of the last review shown (none if there was none), so Accept is
    never left waiting for a review that won't come. */
export function failedReview(
  code: string,
  reviewedFor: DraftChoice[] | null,
): "relist" | DraftChoice[] {
  if (code === "draft.changed" || code === "draft.missing") return "relist";
  return reviewedFor ?? [];
}

/** How many changes go in, how many are dropped, and how many meet the creator's own edits. */
export function countsOf(rows: readonly Row[]) {
  const kept = rows.filter((r) => (r.kind === "take" || r.kind === "both") && r.on).length;
  const offered = rows.filter((r) => r.kind !== "unchanged").length;
  const both = rows.filter((r) => r.kind === "both").length;
  return { kept, dropped: offered - kept, both };
}
